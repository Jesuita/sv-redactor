/**
 * El aviso al sitio (server/webhook.js): la dirección, la firma, que nunca falle, y contra la base local el registro
 * (POST /api/v1/webhook) y los avisos al publicar, editar y despublicar. También la cookie del panel dentro de otro sitio.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHmac } from "node:crypto";
import { cleanWebhookUrl, sendWebhook, signWebhook } from "./webhook.js";
import { clearSessionCookie, sessionCookie } from "./auth.js";

test("webhook: https addresses only (http just on localhost), signed body, never throws", async () => {
  assert.equal(cleanWebhookUrl("https://www.brykko.com/api/blog/redactia-aviso#x"), "https://www.brykko.com/api/blog/redactia-aviso");
  assert.equal(cleanWebhookUrl("http://localhost:3000/aviso"), "http://localhost:3000/aviso");
  assert.equal(cleanWebhookUrl("http://brykko.com/aviso"), "");
  assert.equal(cleanWebhookUrl("https://user:pw@brykko.com/aviso"), "");
  assert.equal(cleanWebhookUrl("javascript:alert(1)"), "");
  assert.equal(cleanWebhookUrl(""), "");
  assert.equal(signWebhook("s", "{}"), `sha256=${createHmac("sha256", "s").update("{}").digest("hex")}`);

  let seen;
  const ok = await sendWebhook({ url: "https://site.test/aviso", secret: "s", payload: { event: "article.published" }, fetchImpl: async (url, options) => ((seen = options), new Response("{}", { status: 200 })) });
  assert.deepEqual(ok, { ok: true, status: 200 });
  assert.equal(seen.headers["x-redactia-signature"], signWebhook("s", seen.body));
  assert.equal(JSON.parse(seen.body).event, "article.published");
  assert.ok(JSON.parse(seen.body).at);
  const down = await sendWebhook({ url: "https://site.test/aviso", secret: "s", payload: {}, fetchImpl: async () => { throw new Error("ECONNREFUSED"); } });
  assert.deepEqual(down, { ok: false, error: "ECONNREFUSED" });
  assert.equal((await sendWebhook({ url: "", secret: "s", payload: {} })).ok, false);
});

test("session cookie inside another site: SameSite=None + Partitioned on https only; logout clears both", () => {
  const embedded = sessionCookie("abc", { secure: true, embedded: true });
  assert.match(embedded, /SameSite=None/);
  assert.match(embedded, /Partitioned/);
  assert.match(embedded, /Secure/);
  assert.match(sessionCookie("abc", { secure: false, embedded: true }), /SameSite=Lax/);
  assert.doesNotMatch(sessionCookie("abc", { secure: true }), /Partitioned/);
  const cleared = clearSessionCookie({ secure: true });
  assert.equal(cleared.length, 2);
  assert.ok(cleared.every((cookie) => /Max-Age=0/.test(cookie)));
  assert.match(cleared[1], /Partitioned/);
});

const URL_OK = /@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL || "");

test("webhook by the API: the site registers, and publishing, editing and unpublishing tell it", { skip: !URL_OK && "DATABASE_URL no es local" }, async (t) => {
  process.env.DATABASE_SCHEMA = "redactia_test_webhook";
  process.env.AI_TEST_CLIENT = "1";
  process.env.AI_TEST_DELAY_MS = "0";
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.VERCEL;
  const db = await import("./db.js");
  const { handleRequest } = await import("./app.js");
  const { hashPassword } = await import("./auth.js");
  const { newApiKey } = await import("./public-api.js");
  await db.getPool().query("drop schema if exists redactia_test_webhook cascade");
  await db.ensureSchema();
  const sections = [{ name: "Mercado", color: "#c2410c" }];
  const pub = await db.createPublication({ slug: "brykko", name: "Brykko", domain: "", language: "es-AR", voice: "", audience: "", zone: "", styleRules: "", sections });
  const admin = await db.createUser({ email: "ad@t.test", name: "Ada", passwordHash: await hashPassword("clave-larga-123") });
  await db.setMembership(pub.id, admin.id, "admin");
  const { key, prefix, hash } = newApiKey();
  await db.createApiKey({ publicationId: pub.id, name: "brykko.com", prefix, keyHash: hash, createdBy: admin.id });

  // El sitio que recibe los avisos.
  const received = [];
  const site = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    received.push({ body: Buffer.concat(chunks).toString("utf8"), signature: req.headers["x-redactia-signature"] });
    res.writeHead(200, { "content-type": "application/json" }).end("{}");
  });
  await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
  const server = createServer(handleRequest);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    server.close();
    site.close();
    await db.closePool();
  });
  const api = async (method, path, body, headers = { authorization: `Bearer ${key}` }) => {
    const res = await fetch(base + path, { method, headers: { ...headers, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: await res.json(), headers: res.headers };
  };

  const hookUrl = `http://127.0.0.1:${site.address().port}/aviso`;
  assert.equal((await api("POST", "/api/v1/webhook", { url: hookUrl }, {})).status, 401);
  assert.equal((await api("POST", "/api/v1/webhook", { url: "http://brykko.com/aviso" })).status, 400);
  const registered = await api("POST", "/api/v1/webhook", { url: hookUrl });
  assert.equal(registered.status, 200);
  assert.match(registered.data.secret, /^whs_/);
  assert.equal(registered.data.publicationId, pub.id);
  assert.ok(registered.data.panelUrl.endsWith(`/p/${pub.id}`));
  const secret = registered.data.secret;
  assert.equal((await api("POST", "/api/v1/webhook", { url: hookUrl })).data.secret, secret, "registrarse de nuevo no cambia el secreto");
  assert.equal(JSON.stringify(await api("GET", "/api/v1/publication")).includes(secret), false, "el secreto no sale en la API");

  // Entrar desde adentro de otro sitio (https): cookie particionada.
  const embeddedLogin = await api("POST", "/api/login", { email: "ad@t.test", password: "clave-larga-123", embedded: true }, { "x-forwarded-proto": "https" });
  assert.match(embeddedLogin.headers.get("set-cookie"), /SameSite=None; .*Partitioned/);
  const login = await api("POST", "/api/login", { email: "ad@t.test", password: "clave-larga-123" }, {});
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const as = (method, path, body) => api(method, path, body, { cookie });

  const draft = await db.createArticle(pub.id, { format: "nota", section: "Mercado", kicker: "", title: "Una nota", summary: "Bajada", body: "Texto." });
  const P = `/api/publications/${pub.id}/articles/${draft.id}`;
  const current = (await as("GET", P)).data.article;
  assert.equal((await as("PUT", P, { ...current, title: "Una nota (borrador)" })).status, 200);
  assert.equal(received.length, 0, "un borrador no avisa");

  assert.equal((await as("POST", `${P}/status`, { status: "published" })).status, 200);
  assert.equal(received.length, 1);
  const first = JSON.parse(received[0].body);
  assert.deepEqual([first.event, first.publicationId, first.articleId], ["article.published", pub.id, draft.id]);
  assert.equal(received[0].signature, signWebhook(secret, received[0].body));

  const published = (await as("GET", P)).data.article;
  await as("PUT", P, { ...published, title: "Una nota corregida" });
  assert.equal(JSON.parse(received[1].body).event, "article.updated");
  await as("POST", `${P}/status`, { status: "draft" });
  assert.equal(JSON.parse(received[2].body).event, "article.unpublished");
  assert.equal(received.length, 3);

  // Si el sitio no responde, la nota igual se publica.
  site.close();
  assert.equal((await as("POST", `${P}/status`, { status: "published" })).data.article.status, "published");
});
