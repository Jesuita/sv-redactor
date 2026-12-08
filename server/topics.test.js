/**
 * Temas y agenda (etapa 5) y los modos de escritura (tema propuesto, texto propio): lo que se le pide a la IA y lo que
 * se guarda; y, contra la base local, proponer, escribir y descartar temas por la API.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { cleanTopics, proposeSystem, proposeTool, proposeTopics, topicMaterialText } from "./topics.js";
import { writeFromMaterial } from "./ai.js";
import { createTestClient } from "./ai-test-client.js";

process.env.AI_TEST_DELAY_MS = "0";
const sections = [{ name: "Locales" }, { name: "Deportes" }];

test("topics: kinds, agenda dates, sections and sources are checked", () => {
  const topics = cleanTopics(
    {
      temas: [
        { titulo: "  Feria  ", por_que: "Viene", tipo: "agenda", fecha: "2026-12-20", seccion: "Deportes", fuentes: [{ titulo: "M", url: "https://m.gob.ar" }, { titulo: "X", url: "ftp://x" }] },
        { titulo: "Otro", por_que: "", tipo: "inventado", fecha: "mañana", seccion: "Nada", fuentes: [] },
        { titulo: "", por_que: "sin título" },
      ],
    },
    sections
  );
  assert.deepEqual(topics, [
    { title: "Feria", why: "Viene", kind: "agenda", date: "2026-12-20", section: "Deportes", sources: [{ title: "M", url: "https://m.gob.ar" }] },
    { title: "Otro", why: "", kind: "actualidad", date: null, section: "Locales", sources: [] },
  ]);
  assert.deepEqual(proposeTool(sections).input_schema.properties.temas.items.properties.seccion.enum, ["Locales", "Deportes"]);
  assert.match(proposeSystem({ name: "Diario", zone: "Alta Gracia", language: "es-AR" }), /qué va a pasar en Alta Gracia/);
  assert.match(topicMaterialText({ title: "Feria", why: "Viene", kind: "agenda", date: "2026-12-20" }), /Tema propuesto: Feria\nPor qué ahora: Viene\nFecha: 2026-12-20\nTipo: Agenda/);
});

test("proposing topics searches the web in the publication's zone", async () => {
  const calls = [];
  const createClient = (options) => {
    const client = createTestClient(options);
    const create = client.beta.messages.create;
    client.beta.messages.create = (params) => (calls.push(params), create(params));
    return client;
  };
  const result = await proposeTopics({ apiKey: "test", createClient, publication: { name: "Diario", zone: "Alta Gracia, Córdoba", language: "es-AR", sections } });
  assert.equal(result.topics.length, 3);
  assert.deepEqual(result.topics.map((topic) => topic.kind), ["actualidad", "agenda", "servicio"]);
  assert.equal(calls[0].tools[0].type, "web_search_20260209");
  assert.equal(calls[0].tools[0].user_location.city, "Alta Gracia");
  assert.match(calls[0].messages[0].content[0].text, /no los repitas/);
});

test("writing modes: a topic always searches; our own text is corrected and titled, never searched", async () => {
  const calls = [];
  const createClient = (options) => {
    const client = createTestClient(options);
    const create = client.beta.messages.create;
    client.beta.messages.create = (params) => (calls.push(params), create(params));
    return client;
  };
  const publication = { name: "Diario", zone: "Alta Gracia", language: "es-AR", sections };
  const material = { text: "Tema propuesto: Feria", links: [] };
  await writeFromMaterial({ apiKey: "test", createClient, publication, material, mode: "topic" });
  assert.equal(calls[0].tools[0].type, "web_search_20260209");
  assert.equal(calls[0].tools[0].max_uses, 6);
  assert.match(calls[0].messages[0].content[0].text, /tema propuesto para producción propia/);
  await writeFromMaterial({ apiKey: "test", createClient, publication, material, mode: "own", search: true });
  assert.ok(!calls[1].tools.some((tool) => tool.type === "web_search_20260209"), "un texto propio no se completa con la web");
  assert.match(calls[1].messages[0].content[0].text, /No lo reescribas/);
  await writeFromMaterial({ apiKey: "test", createClient, publication, material });
  assert.match(calls[2].messages[0].content[0].text, /No busques en la web/);
});

const URL_OK = /@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL || "");

test("topics by the API: an editor proposes, anyone writes one, the agenda comes first", { skip: !URL_OK && "DATABASE_URL no es local" }, async (t) => {
  process.env.DATABASE_SCHEMA = "redactia_test_topics";
  process.env.AI_TEST_CLIENT = "1";
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.VERCEL;
  const db = await import("./db.js");
  const { handleRequest } = await import("./app.js");
  const { hashPassword } = await import("./auth.js");
  await db.getPool().query("drop schema if exists redactia_test_topics cascade");
  await db.ensureSchema();
  const hash = await hashPassword("clave-larga-123");
  const pub = await db.createPublication({ slug: "diario", name: "Diario", domain: "", language: "es-AR", voice: "", audience: "", zone: "Alta Gracia", styleRules: "", sections: [{ name: "Locales", color: "#d23a2f" }, { name: "Deportes", color: "#1f6feb" }] });
  const editor = await db.createUser({ email: "ed@t.test", name: "Edi", passwordHash: hash });
  const writer = await db.createUser({ email: "re@t.test", name: "Rita", passwordHash: hash });
  await db.setMembership(pub.id, editor.id, "editor");
  await db.setMembership(pub.id, writer.id, "redactor");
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
  const asEditor = await login("ed@t.test");
  const asWriter = await login("re@t.test");
  const P = `/api/publications/${pub.id}`;

  assert.equal((await asWriter("POST", `${P}/topics/propose`, {})).status, 403, "un redactor no gasta en buscar temas");
  const proposed = await asEditor("POST", `${P}/topics/propose`, {});
  assert.equal(proposed.status, 200);
  assert.equal(proposed.data.added, 3);
  assert.equal(proposed.data.topics[0].kind, "agenda", "la agenda va primero, por fecha");
  const desk = (await asWriter("GET", `${P}/desk`)).data;
  assert.equal(desk.topics.length, 3);
  assert.equal(desk.topicKinds.agenda, "Agenda");
  const usage = await db.aiUsage(pub.id);
  assert.equal(usage.requests, 1, "proponer temas se cuenta en el gasto de la IA");

  const topic = desk.topics.find((item) => item.kind === "actualidad");
  const written = await asWriter("POST", `${P}/topics/${topic.id}/write`, {});
  assert.equal(written.status, 200);
  assert.equal(written.data.article.section, "Locales");
  assert.equal(written.data.article.ai.topicId, topic.id);
  const material = await db.findMaterial(pub.id, written.data.article.materialId);
  assert.match(material.text, /Tema propuesto: Qué cambia con el nuevo recorrido/);
  assert.equal(material.links[0].url, "https://municipio.invalid/colectivo", "las fuentes del tema van como links del material");
  assert.equal(material.status, "used");
  assert.equal((await asWriter("POST", `${P}/topics/${topic.id}/write`, {})).status, 409, "un tema se escribe una vez");
  assert.equal((await asWriter("GET", `${P}/desk`)).data.topics.length, 2, "el tema usado sale de la lista");

  const other = desk.topics.find((item) => item.kind === "servicio");
  assert.equal((await asWriter("DELETE", `${P}/topics/${other.id}`)).status, 200);
  assert.deepEqual((await asWriter("GET", `${P}/desk`)).data.topics.map((item) => item.kind), ["agenda"]);
  assert.ok((await db.recentTitles(pub.id)).some((title) => title.includes("licencia")), "lo descartado tampoco se vuelve a proponer");

  // Un texto propio: la IA lo corrige y lo titula.
  const own = (await asWriter("POST", `${P}/materials`, { text: "Mi crónica del partido." })).data.material;
  assert.equal((await asWriter("POST", `${P}/materials/${own.id}/write`, { own: true })).status, 200);
});
