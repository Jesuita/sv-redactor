/**
 * La redacción por la API (etapa 1), contra la base local en su propio esquema y con la IA simulada.
 * Material → noticia → revisión → publicación, con los permisos de cada rol.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";

const URL_OK = /@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL || "");
process.env.DATABASE_SCHEMA = "redactia_test_desk";
process.env.AI_TEST_CLIENT = "1";
process.env.AI_TEST_DELAY_MS = "0";
delete process.env.ANTHROPIC_API_KEY;
delete process.env.VERCEL;

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]).toString("base64");

test("desk: material, writing, review, publishing and permissions", { skip: !URL_OK && "DATABASE_URL no es local" }, async (t) => {
  const db = await import("./db.js");
  const { handleRequest } = await import("./app.js");
  const { hashPassword } = await import("./auth.js");
  await db.getPool().query("drop schema if exists redactia_test_desk cascade");
  await db.ensureSchema();
  const hash = await hashPassword("clave-larga-123");
  const pub = await db.createPublication({ slug: "diario", name: "Diario", domain: "", language: "es-AR", voice: "", audience: "", zone: "Alta Gracia", styleRules: "", sections: [{ name: "Locales", color: "#d23a2f" }, { name: "Deportes", color: "#1f6feb" }] });
  const other = await db.createPublication({ slug: "otro", name: "Otro", domain: "", language: "es-AR", voice: "", audience: "", zone: "", styleRules: "", sections: [{ name: "General", color: "#000000" }] });
  const users = {};
  for (const [name, role, publication] of [["redactora", "redactor", pub], ["editor", "editor", pub], ["ajeno", "admin", other]]) {
    users[name] = await db.createUser({ email: `${name}@t.test`, name, passwordHash: hash });
    await db.setMembership(publication.id, users[name].id, role);
  }

  const server = createServer(handleRequest);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    server.close();
    await db.closePool();
  });
  const login = async (email) => {
    const response = await fetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: "clave-larga-123" }) });
    const cookie = response.headers.get("set-cookie").split(";")[0];
    return async (method, path, body) => {
      const res = await fetch(base + path, { method, headers: { cookie, ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) });
      const type = res.headers.get("content-type") || "";
      return { status: res.status, data: type.includes("json") ? await res.json() : Buffer.from(await res.arrayBuffer()), type };
    };
  };
  const carla = await login("redactora@t.test");
  const ed = await login("editor@t.test");
  const ajeno = await login("ajeno@t.test");
  const P = `/api/publications/${pub.id}`;

  // La redactora carga material: texto y una foto.
  assert.equal((await carla("POST", `${P}/materials`, {})).status, 400);
  const created = await carla("POST", `${P}/materials`, { text: "Corte de luz el martes en barrio Sur.\nLo informó la cooperativa." });
  assert.equal(created.status, 200);
  const material = created.data.material;
  assert.equal(material.author, "redactora");
  const upload = await carla("POST", `${P}/materials/${material.id}/files`, { mime: "image/jpeg", data: JPEG, name: "corte.jpg", width: 1600, height: 900 });
  assert.equal(upload.status, 200);
  const fileId = upload.data.file.id;
  assert.equal((await carla("POST", `${P}/materials/${material.id}/files`, { mime: "image/jpeg", data: Buffer.from("%PDF").toString("base64") })).status, 400);

  // El archivo solo lo ve la gente de la publicación.
  const file = await carla("GET", `/api/files/${fileId}`);
  assert.equal(file.status, 200);
  assert.equal(file.type, "image/jpeg");
  assert.equal(file.data.toString("base64"), JPEG);
  assert.equal((await ajeno("GET", `/api/files/${fileId}`)).status, 404);
  assert.equal((await ajeno("GET", `${P}/desk`)).status, 404);

  // La IA escribe la noticia.
  const desk = await carla("GET", `${P}/desk`);
  assert.equal(desk.data.materials.length, 1);
  assert.equal(desk.data.usage, null, "una redactora no ve los costos");
  const written = await carla("POST", `${P}/materials/${material.id}/write`, { format: "noticia", request: "Que diga el horario" });
  assert.equal(written.status, 200);
  const article = written.data.article;
  assert.equal(article.status, "draft");
  assert.equal(article.author, "redactora");
  assert.match(article.title, /Corte de luz el martes en barrio Sur/);
  assert.equal(article.section, "Locales");
  assert.deepEqual(article.photos, [{ fileId, caption: "La foto que llegó con el material (prueba).", after: null }]);
  assert.equal(article.toConfirm.length, 2);
  assert.equal((await carla("GET", `${P}/desk`)).data.materials.length, 0, "el material usado sale de la bandeja");

  // La redactora corrige, marca lo confirmado y la manda a revisión; no puede publicarla.
  const edited = await carla("PUT", `${P}/articles/${article.id}`, { title: "Corte de luz el martes en barrio Sur", toConfirm: article.toConfirm.map((item, index) => ({ ...item, done: index === 0 })) });
  assert.equal(edited.data.article.toConfirm.filter((item) => item.done).length, 1);
  assert.equal((await carla("PUT", `${P}/articles/${article.id}`, { photos: [{ fileId: "00000000-0000-0000-0000-000000000000", caption: "x" }] })).data.article.photos.length, 0, "no acepta fotos ajenas");
  await carla("PUT", `${P}/articles/${article.id}`, { photos: [{ fileId, caption: "La cuadrilla trabajando." }] });
  assert.equal((await carla("POST", `${P}/articles/${article.id}/status`, { status: "published" })).status, 403);
  assert.equal((await carla("POST", `${P}/articles/${article.id}/status`, { status: "review" })).data.article.status, "review");
  const view = await carla("GET", `${P}/articles/${article.id}`);
  assert.deepEqual(view.data.statuses, ["draft", "discarded"], "la autora puede volverla a borrador o descartarla");
  assert.equal(view.data.material.files[0].id, fileId);

  // El editor pide otros títulos a la IA y la publica.
  const revised = await ed("POST", `${P}/articles/${article.id}/revise`, { quick: "titulos" });
  assert.equal(revised.status, 200);
  assert.match(revised.data.article.titleOptions[0], /^Otro título/);
  assert.ok(revised.data.article.titleOptions.includes("Corte de luz el martes en barrio Sur"));
  assert.equal(revised.data.article.toConfirm.find((item) => item.text === "Confirmar la fecha exacta del anuncio.").done, true, "lo confirmado sigue confirmado");
  assert.equal(revised.data.article.ai.revisions, 1);
  assert.equal((await ed("POST", `${P}/articles/${article.id}/revise`, {})).status, 400);
  const published = await ed("POST", `${P}/articles/${article.id}/status`, { status: "published" });
  assert.equal(published.data.article.status, "published");
  assert.equal(published.data.article.reviewer, "editor");
  assert.ok(published.data.article.publishedAt);

  // Publicada: la redactora ya no la cambia; el editor sí.
  assert.equal((await carla("PUT", `${P}/articles/${article.id}`, { title: "Otro" })).status, 403);
  assert.equal((await ed("PUT", `${P}/articles/${article.id}`, { title: "Título final" })).data.article.title, "Título final");

  // Costos: dos pedidos a la IA, visibles para el administrador.
  const usage = await db.aiUsage(pub.id);
  assert.equal(usage.requests, 2);
  assert.ok(usage.costUsd > 0);
  assert.equal((await ajeno("GET", `/api/publications/${other.id}/desk`)).data.usage.requests, 0);

  // Descartar material.
  const spare = (await carla("POST", `${P}/materials`, { text: "Otro dato" })).data.material;
  assert.equal((await carla("DELETE", `${P}/materials/${spare.id}`)).status, 200);
  assert.equal((await carla("POST", `${P}/materials/${spare.id}/write`, {})).status, 409);
  const empty = (await carla("POST", `${P}/materials`, { withFiles: true })).data.material;
  assert.equal((await carla("POST", `${P}/materials/${empty.id}/write`, {})).status, 400, "material vacío");
});
