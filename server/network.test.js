/**
 * La red (etapa 7): el material que arma una nota de otra publicación, la portada que pasa con su crédito y, contra la
 * base local, ver las notas de la red y escribir una versión por la API.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { coverForVersion, networkMaterialText, versionSources } from "./network.js";
import { writeFromMaterial } from "./ai.js";
import { createTestClient } from "./ai-test-client.js";

process.env.AI_TEST_DELAY_MS = "0";

test("network: the original note becomes material, first in the sources, with its cover and credit", () => {
  const article = { title: "Corte de luz en barrio Sur", kicker: "Servicios", summary: "El martes de 8 a 12.", body: "La cooperativa avisó.", publishedAt: "2026-12-08T12:00:00Z", sources: [{ title: "Cooperativa", url: "https://coop.invalid" }], photos: [{ fileId: "f1", caption: "La cuadrilla" }] };
  const text = networkMaterialText(article, { name: "Diario del Valle", zone: "Alta Gracia" }, "https://rx.app/s/valle/1");
  assert.match(text, /^Corte de luz en barrio Sur\n\nNota publicada por Diario del Valle \(cubre Alta Gracia\) el 8 de diciembre de 2026: https:\/\/rx\.app\/s\/valle\/1\./);
  assert.match(text, /Cuerpo:\nLa cooperativa avisó\./);
  assert.match(text, /Sus fuentes:\n- Cooperativa: https:\/\/coop\.invalid/);
  const original = { title: "Diario del Valle: Corte", url: "https://rx.app/s/valle/1" };
  assert.deepEqual(versionSources([{ title: "x", url: "https://rx.app/s/valle/1" }, { title: "C", url: "https://coop.invalid" }], original), [original, { title: "C", url: "https://coop.invalid" }]);
  const file = { id: "f1", source: "material", name: "a.jpg", mime: "image/jpeg", data: Buffer.from("x"), credit: "", creditUrl: "" };
  const cover = coverForVersion(article, file, { name: "Diario del Valle" });
  assert.equal(cover.credit, "Diario del Valle", "una foto propia de la original lleva el nombre de esa publicación");
  assert.equal(cover.sourceRef, "red:f1");
  assert.equal(cover.caption, "La cuadrilla");
  assert.equal(coverForVersion(article, { ...file, source: "pixabay", credit: "Ana en Pixabay" }, { name: "D" }).source, "pixabay", "una ilustrativa sigue siendo ilustrativa");
  assert.equal(coverForVersion({ ...article, photos: [] }, file, { name: "D" }), null);
});

test("network: the version mode asks for new words and attribution, and does not search unless asked", async () => {
  const calls = [];
  const createClient = (options) => {
    const client = createTestClient(options);
    const create = client.beta.messages.create;
    client.beta.messages.create = (params) => (calls.push(params), create(params));
    return client;
  };
  const publication = { name: "La Voz del Sur", zone: "Anisacate", language: "es-AR", sections: [{ name: "Locales" }] };
  await writeFromMaterial({ apiKey: "test", createClient, publication, material: { text: "Corte de luz", links: [] }, mode: "version" });
  assert.ok(!calls[0].tools.some((tool) => tool.type === "web_search_20260209"));
  assert.match(calls[0].messages[0].content[0].text, /sin copiar frases/);
  assert.match(calls[0].messages[0].content[0].text, /no lo presentes como cobertura propia/);
});

const URL_OK = /@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL || "");

test("network by the API: publications in the network see each other's notes and write their version once", { skip: !URL_OK && "DATABASE_URL no es local" }, async (t) => {
  process.env.DATABASE_SCHEMA = "redactia_test_network";
  process.env.AI_TEST_CLIENT = "1";
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.VERCEL;
  const db = await import("./db.js");
  const { handleRequest } = await import("./app.js");
  const { hashPassword } = await import("./auth.js");
  await db.getPool().query("drop schema if exists redactia_test_network cascade");
  await db.ensureSchema();
  const hash = await hashPassword("clave-larga-123");
  const sections = [{ name: "Locales", color: "#d23a2f" }];
  const base0 = { domain: "", language: "es-AR", voice: "", audience: "", styleRules: "", sections };
  const valle = await db.createPublication({ ...base0, slug: "valle", name: "Diario del Valle", zone: "Alta Gracia", inNetwork: true });
  const sur = await db.createPublication({ ...base0, slug: "sur", name: "La Voz del Sur", zone: "Anisacate" });
  const outside = await db.createPublication({ ...base0, slug: "afuera", name: "Afuera", zone: "" });
  const editor = await db.createUser({ email: "ed@t.test", name: "Edi", passwordHash: hash });
  const admin = await db.createUser({ email: "ad@t.test", name: "Ada", passwordHash: hash });
  await db.setMembership(valle.id, editor.id, "editor");
  await db.setMembership(sur.id, admin.id, "admin");

  // Una nota publicada en Diario del Valle, con su portada; y una en una publicación fuera de la red.
  const photo = await db.addLibraryPhoto({ publicationId: valle.id, source: "upload", name: "corte.jpg", mime: "image/jpeg", data: Buffer.from("foto"), caption: "" });
  const note = await db.createArticle(valle.id, { format: "noticia", section: "Locales", kicker: "Servicios", title: "Corte de luz el martes en barrio Sur", summary: "De 8 a 12.", body: "La cooperativa avisó el corte.", photos: [{ fileId: photo.id, caption: "La cuadrilla en la esquina", after: null }], authorId: editor.id });
  await db.setArticleStatus(valle.id, note.id, "published", editor.id);
  const hidden = await db.createArticle(outside.id, { format: "noticia", section: "Locales", kicker: "", title: "Nota de afuera", summary: "", body: "x" });
  await db.setArticleStatus(outside.id, hidden.id, "published", null);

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
  const asAdmin = await login("ad@t.test");
  const asEditor = await login("ed@t.test");
  const S = `/api/publications/${sur.id}`;

  assert.equal((await asAdmin("GET", `${S}/desk`)).data.network, null, "fuera de la red no hay tarjeta");
  assert.equal((await asAdmin("POST", `${S}/network/${note.id}/write`, {})).status, 403);
  const joined = await asAdmin("PUT", S, { inNetwork: true });
  assert.equal(joined.status, 200);
  assert.equal(joined.data.publication.inNetwork, true);

  const desk = (await asAdmin("GET", `${S}/desk`)).data;
  assert.deepEqual(desk.network.map((item) => item.title), ["Corte de luz el martes en barrio Sur"], "solo las de la red, no las propias ni las de afuera");
  assert.equal(desk.network[0].publication.name, "Diario del Valle");
  assert.equal(desk.network[0].cover, photo.id);
  assert.equal(desk.network[0].versionId, null);
  assert.equal((await asAdmin("POST", `${S}/network/${hidden.id}/write`, {})).status, 404, "una nota de afuera no se toma");

  const written = await asAdmin("POST", `${S}/network/${note.id}/write`, {});
  assert.equal(written.status, 200);
  const version = written.data.article;
  assert.equal(version.status, "draft");
  assert.equal(version.ai.fromArticleId, note.id);
  assert.equal(version.sources[0].title, "Diario del Valle: Corte de luz el martes en barrio Sur");
  assert.match(version.sources[0].url, /\/s\/valle\/.+-corte-de-luz/);
  assert.equal(version.photos.length, 1);
  assert.notEqual(version.photos[0].fileId, photo.id, "la portada se copia a la biblioteca de La Voz del Sur");
  assert.equal(version.photos[0].credit, "Diario del Valle");
  assert.equal(version.photos[0].caption, "La cuadrilla en la esquina");
  assert.equal((await db.findFile(version.photos[0].fileId)).publication_id, sur.id);
  const material = await db.findMaterial(sur.id, version.materialId);
  assert.match(material.text, /^Corte de luz el martes en barrio Sur\n\nNota publicada por Diario del Valle/);
  assert.equal((await db.aiUsage(sur.id)).requests, 1, "la versión se cuenta en el gasto de quien la escribe");

  assert.equal((await asAdmin("POST", `${S}/network/${note.id}/write`, {})).status, 409, "una versión por nota");
  assert.equal((await asAdmin("GET", `${S}/desk`)).data.network[0].versionId, version.id);
  // Descartada la versión, se puede escribir otra.
  await asAdmin("POST", `${S}/articles/${version.id}/status`, { status: "discarded" });
  assert.equal((await asAdmin("GET", `${S}/desk`)).data.network[0].versionId, null);

  // Diario del Valle no ve sus propias notas en la red; ve las de La Voz del Sur cuando publica.
  assert.deepEqual((await asEditor("GET", `/api/publications/${valle.id}/desk`)).data.network, []);
});
