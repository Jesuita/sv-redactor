/**
 * La nota como diario y la API para los sitios (etapa 3b), contra la base local en su propio esquema: claves por
 * publicación, lo que devuelve la API, "Leé también" y relacionadas, la página pública con sus etiquetas para
 * compartir y la imagen de 1200 × 630.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";

const URL_OK = /@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL || "");
process.env.DATABASE_SCHEMA = "redactia_test_api";
process.env.AI_TEST_CLIENT = "1";
process.env.AI_TEST_DELAY_MS = "0";
delete process.env.ANTHROPIC_API_KEY;
delete process.env.PIXABAY_API_KEY;
delete process.env.VERCEL;
delete process.env.PUBLIC_ORIGIN;

test("public API, newspaper extras, share tags and share image", { skip: !URL_OK && "DATABASE_URL no es local" }, async (t) => {
  const db = await import("./db.js");
  const { handleRequest } = await import("./app.js");
  const { hashPassword } = await import("./auth.js");
  const { testPng } = await import("./photos.js");
  const sharp = (await import("sharp")).default;
  await db.getPool().query("drop schema if exists redactia_test_api cascade");
  await db.ensureSchema();
  const hash = await hashPassword("clave-larga-123");
  const sections = [{ name: "Locales", color: "#d23a2f" }, { name: "Deportes", color: "#1f6feb" }];
  const pub = await db.createPublication({ slug: "diario", name: "Diario", domain: "", language: "es-AR", voice: "", audience: "", zone: "", styleRules: "", sections });
  const other = await db.createPublication({ slug: "otro", name: "Otro", domain: "", language: "es-AR", voice: "", audience: "", zone: "", styleRules: "", sections });
  const ana = await db.createUser({ email: "ana@t.test", name: "Ana", passwordHash: hash });
  const beto = await db.createUser({ email: "beto@t.test", name: "Beto", passwordHash: hash });
  await db.setMembership(pub.id, ana.id, "admin");
  await db.setMembership(pub.id, beto.id, "editor");
  await db.setMembership(other.id, ana.id, "admin");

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
      return { status: res.status, data: await res.json() };
    };
  };
  const as = await login("ana@t.test");
  const asBeto = await login("beto@t.test");
  const P = `/api/publications/${pub.id}`;

  // Tres notas publicadas: la de hoy tiene portada y frase destacada; las otras, una de Locales y una de Deportes.
  const write = async (text, section) => {
    const material = (await as("POST", `${P}/materials`, { text })).data.material;
    const article = (await as("POST", `${P}/materials/${material.id}/write`, {})).data.article;
    await as("PUT", `${P}/articles/${article.id}`, { section });
    return article;
  };
  const older = await write("Inauguran la plaza del barrio Sur.", "Locales");
  await as("POST", `${P}/articles/${older.id}/status`, { status: "published" });
  const sport = await write("Gana el club local.", "Deportes");
  await as("POST", `${P}/articles/${sport.id}/status`, { status: "published" });
  const main = await write("Reasfaltan la avenida principal.", "Locales");
  assert.equal(main.highlight, "Solo lo que dice el material: la IA no agrega datos", "la IA propone la frase destacada");
  const cover = (await as("POST", `${P}/photos`, { mime: "image/png", data: testPng(1600, 1000, [30, 90, 160]).toString("base64"), name: "avenida.png", width: 1600, height: 1000 })).data.photo;
  const saved = await as("PUT", `${P}/articles/${main.id}`, { highlight: "«La obra dura un mes»", photos: [{ fileId: cover.id, caption: "La avenida" }] });
  assert.equal(saved.data.article.highlight, "La obra dura un mes");
  await as("POST", `${P}/articles/${main.id}/status`, { status: "published" });

  // El editor ve lo que la acompaña, para la vista previa.
  const opened = (await as("GET", `${P}/articles/${main.id}`)).data;
  assert.equal(opened.extras.readAlso.id, older.id, "'Leé también': la última de su sección");
  assert.deepEqual(opened.extras.related.map((item) => item.id), [older.id, sport.id]);
  assert.equal(opened.extras.relatedTitle, "Seguí leyendo");

  // "Actualizada el": cambiar el texto anota la fecha; cambiar el estado no.
  await db.query("update articles set published_at = now() - interval '3 days', edited_at = null where id = $1", [main.id]);
  await db.query("update articles set published_at = now() - interval '4 days' where id = $1", [sport.id]);
  await db.query("update articles set published_at = now() - interval '5 days' where id = $1", [older.id]);
  await as("PUT", `${P}/articles/${main.id}`, { title: "Reasfaltan la avenida principal desde el lunes" });
  const edited = await db.findArticle(pub.id, main.id);
  assert.ok(edited.editedAt && new Date(edited.editedAt) > new Date(edited.publishedAt));
  await as("PUT", `${P}/articles/${main.id}`, {});
  assert.equal(String((await db.findArticle(pub.id, main.id)).editedAt), String(edited.editedAt), "guardar sin cambios no la marca como actualizada");

  // Claves: solo el administrador; la clave entera se ve una vez.
  assert.equal((await asBeto("GET", `${P}/api-keys`)).status, 403);
  assert.equal((await as("POST", `${P}/api-keys`, { name: "" })).status, 400);
  const created = await as("POST", `${P}/api-keys`, { name: "La web nueva" });
  assert.equal(created.status, 200);
  const key = created.data.key;
  const listed = (await as("GET", `${P}/api-keys`)).data;
  assert.equal(listed.keys.length, 1);
  assert.equal(listed.keys[0].name, "La web nueva");
  assert.ok(key.startsWith(listed.keys[0].prefix));
  assert.ok(!JSON.stringify(listed).includes(key), "la lista no trae la clave entera");
  assert.equal(listed.origin, base);
  const otherKey = (await as("POST", `/api/publications/${other.id}/api-keys`, { name: "Otro sitio" })).data.key;

  // La API.
  const api = async (path, headers = { authorization: `Bearer ${key}` }) => {
    const res = await fetch(base + path, { headers });
    return { status: res.status, data: await res.json(), headers: res.headers };
  };
  const noKey = await api("/api/v1/articles", {});
  assert.equal(noKey.status, 401);
  assert.equal(noKey.headers.get("access-control-allow-origin"), "*", "los errores también se pueden leer desde otro sitio");
  assert.equal((await api("/api/v1/articles", { authorization: "Bearer rx_inventada_inventada_inventada_1234" })).status, 401);
  const preflight = await fetch(`${base}/api/v1/articles`, { method: "OPTIONS" });
  assert.equal(preflight.status, 204);
  assert.match(preflight.headers.get("access-control-allow-headers"), /authorization/);
  const about = await api("/api/v1/publication", { "x-api-key": key });
  assert.equal(about.data.publication.name, "Diario");
  assert.deepEqual(about.data.publication.sections.map((item) => item.slug), ["locales", "deportes"]);
  const list = await api("/api/v1/articles");
  assert.equal(list.status, 200);
  assert.equal(list.data.total, 3);
  assert.equal(list.data.items[0].title, "Reasfaltan la avenida principal desde el lunes");
  assert.equal(list.data.items[0].cover.url, `${base}/api/public/files/${cover.id}`);
  assert.equal((await api("/api/v1/articles?section=deportes")).data.items[0].id, sport.id, "la sección por slug");
  assert.equal((await api("/api/v1/articles?section=Nada")).status, 400);
  assert.equal((await api("/api/v1/articles?q=plaza")).data.total, 1);
  assert.deepEqual([(await api("/api/v1/articles?per_page=1&page=2")).data.items.length, (await api("/api/v1/articles?per_page=1")).data.pages], [1, 3]);
  const one = (await api(`/api/v1/articles/${main.id}`)).data.article;
  assert.equal(one.highlight, "La obra dura un mes");
  assert.match(one.html, /rx-highlight/);
  assert.ok(one.updatedAt, "dice cuándo se actualizó");
  assert.equal(one.readAlso.id, older.id);
  assert.deepEqual(one.related.items.map((item) => item.id), [older.id, sport.id]);
  assert.match(one.shareImage, new RegExp(`/api/public/articles/${main.id}/compartir\\.jpg\\?v=`));
  assert.equal((await api(`/api/v1/articles/${main.id}`, { authorization: `Bearer ${otherKey}` })).status, 404, "la clave de otra publicación no ve estas notas");
  const draft = await write("Un borrador.", "Locales");
  assert.equal((await api(`/api/v1/articles/${draft.id}`)).status, 404, "solo lo publicado");
  assert.ok((await db.listApiKeys(pub.id))[0].lastUsedAt, "anota cuándo se usó");

  // La imagen para compartir: la portada en 1200 × 630.
  const image = await fetch(one.shareImage);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get("content-type"), "image/jpeg");
  const meta = await sharp(Buffer.from(await image.arrayBuffer())).metadata();
  assert.deepEqual([meta.width, meta.height, meta.format], [1200, 630, "jpeg"]);
  assert.equal((await fetch(`${base}/api/public/articles/${sport.id}/compartir.jpg`)).status, 404, "sin portada no hay imagen");
  assert.equal((await fetch(`${base}/api/public/articles/${draft.id}/compartir.jpg`)).status, 404);

  // La página pública: etiquetas para compartir, destacada, "Leé también", botones y relacionadas.
  const page = await (await fetch(one.url)).text();
  assert.match(page, new RegExp(`<meta property="og:image" content="${base.replace(/[.]/g, "\\.")}/api/public/articles/${main.id}/compartir\\.jpg\\?v=`));
  assert.match(page, /<meta property="og:type" content="article">/);
  assert.match(page, /<meta name="twitter:card" content="summary_large_image">/);
  assert.match(page, /<meta property="article:modified_time"/);
  assert.match(page, /class="rx-highlight"/);
  assert.match(page, /Actualizada el/);
  assert.match(page, /class="rx-share" data-url="http:\/\/127\.0\.0\.1:\d+\/s\/diario\//);
  assert.match(page, /<script src="\/share\.js" defer><\/script>/);
  assert.match(page, /<section class="rx-related"><h2>Seguí leyendo<\/h2>/);

  // Borrar la clave corta el acceso al momento.
  assert.equal((await as("DELETE", `${P}/api-keys/${listed.keys[0].id}`)).status, 200);
  assert.equal((await api("/api/v1/articles")).status, 401);
  assert.equal((await as("GET", `${P}/api-keys`)).data.keys.length, 0);
});
