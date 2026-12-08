/**
 * Las fotos por la API (etapa 3a), contra la base local en su propio esquema, con la IA y el banco de prueba:
 * biblioteca, subir, buscar y elegir en el banco, "Buscar fotos con la IA", secciones sin fotos ilustrativas y lo que
 * se ve en la página pública.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";

const URL_OK = /@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL || "");
process.env.DATABASE_SCHEMA = "redactia_test_photos";
process.env.AI_TEST_CLIENT = "1";
process.env.AI_TEST_DELAY_MS = "0";
delete process.env.ANTHROPIC_API_KEY;
delete process.env.PIXABAY_API_KEY;
delete process.env.VERCEL;

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 9)]).toString("base64");

test("photos: library, upload, bank, AI illustration and the public page", { skip: !URL_OK && "DATABASE_URL no es local" }, async (t) => {
  const db = await import("./db.js");
  const { handleRequest } = await import("./app.js");
  const { hashPassword } = await import("./auth.js");
  await db.getPool().query("drop schema if exists redactia_test_photos cascade");
  await db.ensureSchema();
  const hash = await hashPassword("clave-larga-123");
  const sections = [{ name: "Locales", color: "#d23a2f" }, { name: "Policiales", color: "#8250df" }];
  const pub = await db.createPublication({ slug: "diario", name: "Diario", domain: "", language: "es-AR", voice: "", audience: "", zone: "", styleRules: "", sections });
  const other = await db.createPublication({ slug: "otro", name: "Otro", domain: "", language: "es-AR", voice: "", audience: "", zone: "", styleRules: "", sections });
  const ana = await db.createUser({ email: "ana@t.test", name: "Ana", passwordHash: hash });
  const ajeno = await db.createUser({ email: "ajeno@t.test", name: "Ajeno", passwordHash: hash });
  await db.setMembership(pub.id, ana.id, "editor");
  await db.setMembership(other.id, ajeno.id, "admin");
  assert.deepEqual((await db.findPublication(pub.id)).sections.map((item) => item.stockPhotos), [true, false], "Policiales arranca sin fotos ilustrativas");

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
  const asAjeno = await login("ajeno@t.test");
  const P = `/api/publications/${pub.id}`;

  // El banco y la biblioteca.
  assert.equal((await as("GET", `${P}/desk`)).data.photoBank, true);
  const found = await as("GET", `${P}/photos/search?q=${encodeURIComponent("tendido eléctrico")}`);
  assert.equal(found.status, 200);
  assert.equal(found.data.photos.length, 8);
  assert.equal(found.data.photos[0].source, undefined, "no se manda la dirección grande");
  const picked = await as("POST", `${P}/photos/bank`, { id: found.data.photos[0].id });
  assert.equal(picked.status, 200);
  assert.equal(picked.data.photo.credit, "Fotógrafa 1 en Pixabay");
  assert.equal(picked.data.photo.illustrative, true);
  assert.equal((await as("POST", `${P}/photos/bank`, { id: found.data.photos[0].id })).data.photo.id, picked.data.photo.id, "elegir dos veces la misma no la baja de nuevo");
  assert.equal((await as("POST", `${P}/photos/bank`, { id: "999999" })).status, 404);
  const uploaded = await as("POST", `${P}/photos`, { mime: "image/jpeg", data: JPEG, name: "propia.jpg", width: 1600, height: 1000 });
  assert.equal(uploaded.status, 200);
  assert.equal(uploaded.data.photo.illustrative, false);
  assert.equal((await as("POST", `${P}/photos`, { mime: "application/pdf", data: Buffer.from("%PDF-1").toString("base64") })).status, 400);
  const library = await as("GET", `${P}/photos`);
  assert.deepEqual(library.data.items.map((photo) => photo.source), ["upload", "pixabay"]);
  assert.equal((await as("GET", `${P}/photos?source=pixabay`)).data.total, 1);
  assert.equal((await asAjeno("GET", `${P}/photos`)).status, 404);
  assert.equal((await asAjeno("GET", `/api/files/${uploaded.data.photo.id}`)).status, 404);

  // Una noticia escrita sin fotos: "Buscar fotos con la IA" suma la portada y una de adentro.
  const material = (await as("POST", `${P}/materials`, { text: "Corte de luz el martes en barrio Sur." })).data.material;
  const written = (await as("POST", `${P}/materials/${material.id}/write`, { format: "noticia" })).data.article;
  assert.equal(written.photos.length, 0);
  const illustrated = await as("POST", `${P}/articles/${written.id}/illustrate`, {});
  assert.equal(illustrated.status, 200);
  assert.equal(illustrated.data.added, 2);
  const photos = illustrated.data.article.photos;
  assert.deepEqual(photos.map((photo) => [photo.after, photo.illustrative]), [[null, true], [2, true]]);
  assert.match(photos[0].credit, /en Pixabay$/);
  assert.ok(!photos.some((photo) => photo.fileId === picked.data.photo.id), "no repite una foto de banco que la publicación ya tiene");
  assert.ok(illustrated.data.article.ai.costUsd > written.ai.costUsd, "suma lo que costó a la nota");
  assert.equal((await as("POST", `${P}/articles/${written.id}/illustrate`, {})).status, 400, "ya tiene sus fotos");

  // El editor cambia el orden, el lugar y suma la propia; el crédito y la marca los pone el servidor.
  const saved = await as("PUT", `${P}/articles/${written.id}`, {
    photos: [
      { fileId: uploaded.data.photo.id, caption: "Nuestra foto" },
      { fileId: photos[0].fileId, caption: "Un tendido", after: 1, illustrative: false, credit: "" },
      { fileId: "00000000-0000-0000-0000-000000000000", caption: "ajena" },
    ],
  });
  assert.deepEqual(saved.data.article.photos.map((photo) => [photo.caption, photo.after, photo.illustrative, Boolean(photo.credit)]), [["Nuestra foto", null, false, false], ["Un tendido", 1, true, true]]);

  // Policiales no usa fotos ilustrativas.
  const police = (await as("PUT", `${P}/articles/${written.id}`, { section: "Policiales", photos: [] })).data.article;
  const refused = await as("POST", `${P}/articles/${police.id}/illustrate`, {});
  assert.equal(refused.status, 400);
  assert.match(refused.data.error, /Policiales no usa fotos ilustrativas/);
  await as("PUT", `${P}/articles/${written.id}`, { section: "Locales", photos: saved.data.article.photos });

  // Publicada: la página muestra las fotos con su crédito; solo las de la nota se ven sin sesión.
  await as("POST", `${P}/articles/${written.id}/status`, { status: "published" });
  const list = await as("GET", `${P}/articles`);
  const page = await (await fetch(base + list.data.items[0].publicUrl)).text();
  assert.match(page, /Un tendido <span class="rx-credit">Imagen ilustrativa · Foto: <a href="https:\/\/pixabay\.com\/users\//);
  assert.equal((await fetch(`${base}/api/public/files/${photos[0].fileId}`)).status, 200);
  assert.equal((await fetch(`${base}/api/public/files/${photos[1].fileId}`)).status, 404, "la que se sacó de la nota no es pública");
  assert.equal((await fetch(`${base}/api/public/files/${picked.data.photo.id}`)).status, 404);

  // Una foto del material que está en una nota no se puede borrar.
  const withPhoto = (await as("POST", `${P}/materials`, { text: "Otra cosa.", withFiles: true })).data.material;
  const file = (await as("POST", `${P}/materials/${withPhoto.id}/files`, { mime: "image/jpeg", data: JPEG })).data.file;
  const second = (await as("POST", `${P}/materials/${withPhoto.id}/write`, {})).data.article;
  assert.equal(second.photos[0].fileId, file.id);
  assert.equal((await as("DELETE", `${P}/materials/${withPhoto.id}/files/${file.id}`)).status, 409);
});
