/**
 * Posteos para redes (etapa 6): lo que se le pide a la IA, lo que se guarda, el link con su etiqueta y cómo se parte el
 * titular de la imagen; y, contra la base local, prepararlos y cambiarlos por la API.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { SOCIAL_CHANNELS, cleanSocial, socialSystem, socialTool, writeSocial } from "./social.js";
import { createTestClient } from "./ai-test-client.js";
import { fillLink, socialLink, wrapLines } from "../public/social-image.js";

process.env.AI_TEST_DELAY_MS = "0";

test("social texts: one per channel, cleaned; the image headline is short", () => {
  assert.deepEqual(Object.keys(SOCIAL_CHANNELS), ["instagram", "facebook", "x", "whatsapp"]);
  assert.deepEqual(socialTool.input_schema.required, ["titular", "bajada", "instagram", "facebook", "x", "whatsapp"]);
  const social = cleanSocial({ titular: "  Corte   de luz ", bajada: "", instagram: "Uno\n\n\n\nDos", facebook: "F {link}", x: "X", whatsapp: "*W*" });
  assert.deepEqual(social, { headline: "Corte de luz", subline: "", texts: { instagram: "Uno\n\nDos", facebook: "F {link}", x: "X", whatsapp: "*W*" } });
  assert.deepEqual(cleanSocial({ headline: "H", texts: { x: "solo x" } }).texts.x, "solo x", "lo que llega del editor");
  assert.match(socialSystem({ name: "Diario", domain: "diario.com", language: "es-AR" }), /Nota completa en diario\.com/);
});

test("writing the posts uses only the note, marked as data", async () => {
  const calls = [];
  const createClient = (options) => {
    const client = createTestClient(options);
    const create = client.beta.messages.create;
    client.beta.messages.create = (params) => (calls.push(params), create(params));
    return client;
  };
  const result = await writeSocial({ apiKey: "test", createClient, publication: { name: "Diario", language: "es-AR" }, article: { section: "Locales", title: "Corte de luz", summary: "El martes.", body: "Texto." } });
  assert.equal(result.social.headline, "Corte de luz");
  assert.match(result.social.texts.facebook, /\{link\}/);
  assert.ok(result.costUsd > 0);
  assert.equal(calls[0].tools.length, 1, "no busca en la web");
  assert.match(calls[0].messages[0].content[0].text, /<nota>\nSección: Locales[\s\S]*Título: Corte de luz[\s\S]*<\/nota>/);
});

test("links carry where people came from; the headline wraps and ends with an ellipsis", () => {
  assert.equal(socialLink("https://x.app/s/d/1-a", "facebook"), "https://x.app/s/d/1-a?utm_source=facebook&utm_medium=social");
  assert.equal(fillLink("Leé {link}", "https://x.app/n", "x"), "Leé https://x.app/n?utm_source=x&utm_medium=social");
  assert.match(fillLink("Leé {link}", "", "x"), /se completa al publicarla/);
  const ctx = { measureText: (text) => ({ width: text.length * 10 }) };
  assert.deepEqual(wrapLines(ctx, "uno dos tres cuatro", 80, 3), ["uno dos", "tres", "cuatro"]);
  assert.deepEqual(wrapLines(ctx, "uno dos tres cuatro cinco seis", 80, 2), ["uno dos", "tres…"]);
});

const URL_OK = /@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL || "");

test("social posts by the API: prepare, edit, and the note's edit date stays", { skip: !URL_OK && "DATABASE_URL no es local" }, async (t) => {
  process.env.DATABASE_SCHEMA = "redactia_test_social";
  process.env.AI_TEST_CLIENT = "1";
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.VERCEL;
  const db = await import("./db.js");
  const { handleRequest } = await import("./app.js");
  const { hashPassword } = await import("./auth.js");
  await db.getPool().query("drop schema if exists redactia_test_social cascade");
  await db.ensureSchema();
  const pub = await db.createPublication({ slug: "diario", name: "Diario", domain: "", language: "es-AR", voice: "", audience: "", zone: "", styleRules: "", sections: [{ name: "Locales", color: "#d23a2f" }] });
  const writer = await db.createUser({ email: "re@t.test", name: "Rita", passwordHash: await hashPassword("clave-larga-123") });
  await db.setMembership(pub.id, writer.id, "redactor");
  const server = createServer(handleRequest);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    server.close();
    await db.closePool();
  });
  const response = await fetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "re@t.test", password: "clave-larga-123" }) });
  const cookie = response.headers.get("set-cookie").split(";")[0];
  const as = async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { cookie, ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };
  const P = `/api/publications/${pub.id}`;
  const material = (await as("POST", `${P}/materials`, { text: "Corte de luz el martes." })).data.material;
  const article = (await as("POST", `${P}/materials/${material.id}/write`, {})).data.article;
  assert.equal(article.social, null);
  assert.deepEqual((await as("GET", `${P}/desk`)).data.socialChannels, SOCIAL_CHANNELS);

  const made = await as("POST", `${P}/articles/${article.id}/social`, {});
  assert.equal(made.status, 200);
  assert.equal(made.data.article.social.headline, article.title.slice(0, 70));
  assert.ok(made.data.article.social.texts.whatsapp.startsWith("*"));
  assert.ok(made.data.article.ai.costUsd > article.ai.costUsd, "suma lo que costó a la nota");
  assert.equal(String(made.data.article.editedAt), String(article.editedAt), "preparar los posteos no cambia la nota");

  const edited = await as("PUT", `${P}/articles/${article.id}/social`, { headline: "Otro titular", subline: "Bajada", texts: { ...made.data.article.social.texts, x: "Corto {link}" } });
  assert.equal(edited.data.article.social.headline, "Otro titular");
  assert.equal(edited.data.article.social.texts.x, "Corto {link}");
  assert.equal(edited.data.article.social.edited, true);

  await as("POST", `${P}/articles/${article.id}/status`, { status: "discarded" });
  assert.equal((await as("POST", `${P}/articles/${article.id}/social`, {})).status, 409);
  assert.equal((await as("PUT", `${P}/articles/${article.id}/social`, { headline: "x" })).status, 403);
});
