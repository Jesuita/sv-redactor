/**
 * Importar notas de otro sistema (etapa 7, el blog de Brykko): el texto con sus marcas, la nota revisada y, contra la
 * base local, POST /api/v1/import (id y dirección conservados, fotos, actualizar sin duplicar, no pisar notas propias),
 * la lista completa (?full=1), la dirección fija al publicar y el formato de entrada.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { articleSlug, cleanImport, parseImportedBody } from "./import.js";
import { bodyHtml } from "../public/article-view.js";

const BODY = [
  "Arranque de la nota.",
  "## ¿Qué cambia?",
  "![La obra en marcha](https://img.test/obra.jpg \"Foto: Ana en Pixabay\")",
  "Segundo párrafo con **negrita**.",
  "> \"Lo que más pesa es el costo\"",
  "- Primer punto\n- Segundo punto",
  "Cierre.",
].join("\n\n");

test("import: Brykko's text marks become photos, highlight and lists", () => {
  const parsed = parseImportedBody(BODY);
  assert.equal(parsed.body, "Arranque de la nota.\n\n## ¿Qué cambia?\n\nSegundo párrafo con **negrita**.\n\n- Primer punto\n- Segundo punto\n\nCierre.");
  assert.deepEqual(parsed.photos, [{ url: "https://img.test/obra.jpg", caption: "La obra en marcha", credit: "Ana en Pixabay", after: 1 }]);
  assert.equal(parsed.highlight, "Lo que más pesa es el costo");
  const html = bodyHtml(parsed.body, { endMark: true });
  assert.match(html, /<ul><li>Primer punto<\/li><li>Segundo punto<\/li><\/ul>/);
  assert.match(html, /<strong>negrita<\/strong>/);
  assert.match(html, /<p>Cierre\.<span class="rx-end"/);

  const sections = [{ name: "Mercado y precios" }, { name: "Alquileres" }];
  const ok = cleanImport({ id: "6f1c1e9e-8c1a-4a57-9a0e-0d6c2b1f7a10", slug: "costo-de-la-obra", title: "El costo de la obra", section: "Alquileres", body: BODY, publishedAt: "2026-12-01T10:00:00Z", updatedAt: "2026-12-03T10:00:00Z", cover: { url: "https://img.test/portada.jpg", caption: "Portada", credit: "Foto: Brykko" }, illustrativeUrls: ["https://img.test/obra.jpg"], sources: [{ title: "Indec", url: "https://indec.gob.ar" }, { url: "javascript:x" }], source: "brykko" }, { sections });
  assert.equal(ok.article.section, "Alquileres");
  assert.equal(ok.article.format, "nota");
  assert.deepEqual(ok.article.photos.map((photo) => [photo.url, photo.illustrative, photo.after]), [["https://img.test/portada.jpg", false, null], ["https://img.test/obra.jpg", true, 1]]);
  assert.equal(ok.article.photos[0].credit, "Brykko");
  assert.equal(ok.article.sources.length, 1);
  assert.equal(ok.article.editedAt, "2026-12-03T10:00:00.000Z");
  assert.equal(cleanImport({ ...ok.article, id: "x" }).error, "Cada nota necesita su id (un UUID).");
  assert.match(cleanImport({ id: ok.article.id, slug: "Con Mayúsculas", title: "t", body: "b", publishedAt: "2026-12-01" }).error, /no es válida/);
  assert.equal(cleanImport({ id: ok.article.id, slug: "a", title: "t", body: "b", section: "Nada", publishedAt: "2026-12-01" }, { sections }).article.section, "Mercado y precios");
  assert.equal(articleSlug("Licitación ANSES: hipotecarios, ¿qué cambia para compradores y vendedores en 2027?"), "licitacion-anses-hipotecarios-que-cambia-para-compradores-y-vendedores-en");
});

const URL_OK = /@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL || "");

test("import by the API: ids and addresses kept, photos brought, updates in place, own notes untouched", { skip: !URL_OK && "DATABASE_URL no es local" }, async (t) => {
  process.env.DATABASE_SCHEMA = "redactia_test_import";
  process.env.AI_TEST_CLIENT = "1";
  process.env.AI_TEST_DELAY_MS = "0";
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.VERCEL;
  const db = await import("./db.js");
  const { handleRequest } = await import("./app.js");
  const { hashPassword } = await import("./auth.js");
  const { newApiKey } = await import("./public-api.js");
  await db.getPool().query("drop schema if exists redactia_test_import cascade");
  await db.ensureSchema();
  const sections = [{ name: "Mercado y precios", color: "#c2410c" }, { name: "Alquileres", color: "#047857" }];
  const pub = await db.createPublication({ slug: "brykko", name: "Brykko", domain: "", language: "es-AR", voice: "", audience: "", zone: "Argentina", styleRules: "", sections, defaultFormat: "nota" });
  const other = await db.createPublication({ slug: "otra", name: "Otra", domain: "", language: "es-AR", voice: "", audience: "", zone: "", styleRules: "", sections });
  const admin = await db.createUser({ email: "ad@t.test", name: "Ada", passwordHash: await hashPassword("clave-larga-123") });
  await db.setMembership(pub.id, admin.id, "admin");
  const { key, prefix, hash } = newApiKey();
  await db.createApiKey({ publicationId: pub.id, name: "brykko.com", prefix, keyHash: hash, createdBy: admin.id });
  const own = await db.createArticle(other.id, { format: "nota", section: "Alquileres", kicker: "", title: "Nota de otra", summary: "", body: "x" });

  // Las fotos de Brykko, servidas por un sitio de mentira.
  const realFetch = globalThis.fetch;
  const photoBytes = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]);
  let photoDownloads = 0;
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith("https://img.test/")) {
      photoDownloads += 1;
      return String(url).includes("rota") ? new Response("no", { status: 404 }) : new Response(photoBytes, { status: 200, headers: { "content-type": "image/jpeg" } });
    }
    return realFetch(url, options);
  };
  const server = createServer(handleRequest);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    globalThis.fetch = realFetch;
    server.close();
    await db.closePool();
  });
  const api = async (method, path, body) => {
    const res = await realFetch(base + path, { method, headers: { authorization: `Bearer ${key}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: await res.json() };
  };
  const note = { id: "6f1c1e9e-8c1a-4a57-9a0e-0d6c2b1f7a10", slug: "costo-de-la-construccion-2026", title: "Costo de la construcción 2026", summary: "Qué pasa con el pozo.", section: "Mercado y precios", body: BODY, publishedAt: "2026-12-01T10:00:00Z", cover: { url: "https://img.test/portada.jpg", caption: "Portada", credit: "Brykko" }, illustrativeUrls: ["https://img.test/obra.jpg"], source: "brykko" };

  assert.equal((await api("POST", "/api/v1/import", { articles: [] })).status, 400);
  const first = await api("POST", "/api/v1/import", { articles: [note, { ...note, id: own.id, slug: "pisar" }, { ...note, id: "7a2d2f0f-9d2b-4b68-8b1f-1e7d3c2a8b21", slug: "con-foto-rota", cover: { url: "https://img.test/rota.jpg" } }] });
  assert.equal(first.status, 200);
  assert.deepEqual(first.data.results.map((item) => item.status || item.error), ["created", "Ese id ya es de otra nota.", "created"]);
  assert.equal(first.data.results[0].photos, 2);
  assert.equal(first.data.results[2].photoErrors.length, 1, "una foto que no se pudo bajar se avisa y la nota igual entra");

  const saved = await db.findArticle(pub.id, note.id);
  assert.equal(saved.status, "published");
  assert.equal(saved.slug, "costo-de-la-construccion-2026");
  assert.equal(new Date(saved.publishedAt).toISOString(), "2026-12-01T10:00:00.000Z");
  assert.equal(saved.highlight, "Lo que más pesa es el costo");
  assert.equal(saved.photos[1].illustrative, true);
  assert.equal(saved.photos[1].after, 1);
  assert.equal((await db.findArticle(other.id, own.id)).title, "Nota de otra", "una nota ajena no se pisa");

  // Mandarla de nuevo la actualiza, sin volver a bajar las fotos.
  const downloads = photoDownloads;
  const again = await api("POST", "/api/v1/import", { articles: [{ ...note, title: "Costo de la construcción 2026 (actualizada)" }] });
  assert.equal(again.data.results[0].status, "updated");
  assert.equal(photoDownloads, downloads);
  assert.equal((await db.findArticle(pub.id, note.id)).title, "Costo de la construcción 2026 (actualizada)");

  // La lista completa, para el sitio que las copia.
  const full = await api("GET", "/api/v1/articles?full=1&per_page=50");
  const item = full.data.items.find((row) => row.id === note.id);
  assert.equal(item.slug, "costo-de-la-construccion-2026");
  assert.equal(item.highlight, "Lo que más pesa es el costo");
  assert.equal(item.photos.length, 2);
  assert.match(item.body, /- Primer punto/);
  assert.equal((await api("GET", "/api/v1/articles")).data.items[0].body, undefined, "sin full, solo las tarjetas");

  // Una nota escrita en RedactIA recibe su dirección fija al publicarse, y no la cambia después.
  const login = await realFetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "ad@t.test", password: "clave-larga-123" }) });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const as = async (method, path, body) => {
    const res = await realFetch(base + path, { method, headers: { cookie, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: await res.json() };
  };
  const material = (await as("POST", `/api/publications/${pub.id}/materials`, { text: "Suben los alquileres en Córdoba." })).data.material;
  const written = (await as("POST", `/api/publications/${pub.id}/materials/${material.id}/write`, {})).data.article;
  assert.equal(written.format, "noticia", "el formato lo pone la IA; el de entrada se le pide");
  const published = (await as("POST", `/api/publications/${pub.id}/articles/${written.id}/status`, { status: "published" })).data.article;
  assert.match(published.slug, /^suben-los-alquileres-en-cordoba/);
  await as("PUT", `/api/publications/${pub.id}/articles/${written.id}`, { title: "Otro título" });
  assert.equal((await db.findArticle(pub.id, written.id)).slug, published.slug);
  const me = await as("GET", "/api/me");
  assert.equal(me.data.publications.find((item) => item.id === pub.id).defaultFormat, "nota");
});
