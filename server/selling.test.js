/**
 * Lo que hace falta para venderle RedactIA a otra empresa: "me olvidé la contraseña", los sitios que pueden abrir el
 * panel adentro (Content-Security-Policy del panel) y el tope mensual de IA por publicación.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { cleanOrigin, cleanOrigins, frameAncestors } from "./embed.js";
import { buildResetEmail } from "./newsletter.js";

test("embed: site addresses are cleaned to origins; frame-ancestors lists them (localhost only off Vercel)", () => {
  assert.equal(cleanOrigin("www.brykko.com"), "https://www.brykko.com");
  assert.equal(cleanOrigin("https://www.brykko.com/plataforma?x=1"), "https://www.brykko.com");
  assert.equal(cleanOrigin("http://localhost:3000/panel"), "http://localhost:3000");
  assert.equal(cleanOrigin("http://brykko.com"), "");
  assert.equal(cleanOrigin("javascript:alert(1)"), "");
  assert.equal(cleanOrigin("intranet"), "");
  assert.deepEqual(cleanOrigins("https://www.brykko.com\nbrykko.com, https://www.brykko.com/x"), { origins: ["https://www.brykko.com", "https://brykko.com"] });
  assert.match(cleanOrigins("https://ok.com\nhttp://mal.com").error, /http:\/\/mal\.com/);
  assert.match(cleanOrigins(Array.from({ length: 11 }, (_, i) => `https://s${i}.com`)).error, /Hasta 10/);
  assert.equal(frameAncestors(["https://www.brykko.com"], { VERCEL: "1" }), "frame-ancestors 'self' https://www.brykko.com");
  assert.match(frameAncestors([], {}), /localhost/);

  const email = buildResetEmail({ name: "Ana", resetUrl: "https://rx.test/recuperar?token=abc" });
  assert.match(email.subject, /contraseña/);
  assert.match(email.html, /recuperar\?token=abc/);
  assert.match(email.text, /una hora/);
});

const URL_OK = /@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL || "");

test("selling RedactIA by the API: password reset, sites that open the panel, AI monthly limit", { skip: !URL_OK && "DATABASE_URL no es local" }, async (t) => {
  process.env.DATABASE_SCHEMA = "redactia_test_selling";
  process.env.AI_TEST_CLIENT = "1";
  process.env.AI_TEST_DELAY_MS = "0";
  const outbox = await mkdtemp(path.join(os.tmpdir(), "rx-outbox-"));
  process.env.EMAIL_TEST_OUTBOX = outbox;
  delete process.env.RESEND_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.VERCEL;
  const db = await import("./db.js");
  const { handleRequest } = await import("./app.js");
  const { hashPassword } = await import("./auth.js");
  const { newApiKey } = await import("./public-api.js");
  await db.getPool().query("drop schema if exists redactia_test_selling cascade");
  await db.ensureSchema();
  const pub = await db.createPublication({ slug: "cliente", name: "Cliente", domain: "", language: "es-AR", voice: "", audience: "", zone: "", styleRules: "", sections: [{ name: "Mercado", color: "#c2410c" }] });
  const boss = await db.createUser({ email: "super@t.test", name: "Super", passwordHash: await hashPassword("clave-larga-123"), isSuperadmin: true });
  const admin = await db.createUser({ email: "ad@t.test", name: "Ada", passwordHash: await hashPassword("clave-larga-123") });
  await db.setMembership(pub.id, admin.id, "admin");
  const { key, prefix, hash } = newApiKey();
  await db.createApiKey({ publicationId: pub.id, name: "web", prefix, keyHash: hash, createdBy: admin.id });

  const server = createServer(handleRequest);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    server.close();
    await db.closePool();
  });
  const call = async (method, url, body, headers = {}) => {
    const res = await fetch(base + url, { method, headers: { ...headers, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    let data = {};
    try {
      data = JSON.parse(text);
    } catch {
      data = { text };
    }
    return { status: res.status, data, headers: res.headers };
  };
  const login = async (email, password) => (await call("POST", "/api/login", { email, password })).headers.get("set-cookie")?.split(";")[0];
  const adminCookie = await login("ad@t.test", "clave-larga-123");
  const bossCookie = await login("super@t.test", "clave-larga-123");

  // --- Me olvidé la contraseña ---
  const mails = async () => Promise.all((await readdir(outbox)).sort().map(async (name) => JSON.parse(await readFile(path.join(outbox, name), "utf8"))));
  assert.equal((await call("POST", "/api/password/forgot", { email: "nadie@t.test" })).status, 200, "un email sin cuenta responde igual");
  const noAccount = (await mails()).find((item) => item.to[0] === "nadie@t.test");
  assert.match(noAccount.subject, /No hay una cuenta/, "y le llega un email que lo explica, sin link");
  assert.doesNotMatch(noAccount.text, /recuperar/);
  assert.equal((await call("POST", "/api/password/forgot", { email: "AD@t.test" })).status, 200);
  const mail = (await mails()).find((item) => item.to[0] === "ad@t.test");
  assert.deepEqual(mail.to, ["ad@t.test"]);
  const token = mail.text.match(/recuperar\?token=([A-Za-z0-9_-]+)/)[1];
  assert.equal((await call("GET", `/api/password/reset/${token}`)).data.email, "ad@t.test");
  assert.equal((await call("POST", `/api/password/reset/${token}`, { password: "corta" })).status, 400, "una contraseña floja no se acepta");
  const reset = await call("POST", `/api/password/reset/${token}`, { password: "una frase nueva bastante larga" });
  assert.equal(reset.status, 200);
  assert.ok(reset.headers.get("set-cookie"), "queda adentro");
  assert.equal((await call("GET", "/api/me", null, { cookie: adminCookie })).data.user, null, "las sesiones viejas se cierran");
  assert.equal((await call("POST", `/api/password/reset/${token}`, { password: "otra frase nueva bastante larga" })).status, 404, "el link sirve una sola vez");
  assert.equal((await call("POST", "/api/login", { email: "ad@t.test", password: "una frase nueva bastante larga" })).status, 200);
  assert.equal((await call("GET", "/api/password/reset/inventado-inventado-inventado")).status, 404);
  for (let i = 0; i < 2; i += 1) await call("POST", "/api/password/forgot", { email: "nadie@t.test" });
  assert.equal((await call("POST", "/api/password/forgot", { email: "nadie@t.test" })).status, 429, "pocos emails por dirección");
  const cookie = await login("ad@t.test", "una frase nueva bastante larga");

  // --- Probar los emails (solo el superadmin) ---
  assert.equal((await call("POST", "/api/me/email-check", {}, { cookie })).status, 403);
  assert.equal((await call("GET", "/api/me/email-check", null, { cookie: bossCookie })).data.ready, true);
  assert.equal((await call("POST", "/api/me/email-check", {}, { cookie: bossCookie })).data.to, "super@t.test");
  assert.ok((await mails()).some((item) => item.to[0] === "super@t.test" && /Prueba/.test(item.subject)));

  // --- Sitios que abren el panel adentro ---
  const panel = await call("GET", "/__panel");
  assert.match(panel.data.text, /<div id="app"/);
  assert.equal(panel.headers.get("content-security-policy").includes("https://www.cliente.com"), false);
  assert.equal((await call("PUT", `/api/publications/${pub.id}/embed`, { origins: "http://mal.com" }, { cookie })).status, 400);
  const saved = await call("PUT", `/api/publications/${pub.id}/embed`, { origins: "www.cliente.com\nhttps://panel.cliente.com/admin" }, { cookie });
  assert.deepEqual(saved.data.publication.embedOrigins, ["https://www.cliente.com", "https://panel.cliente.com"]);
  const csp = (await call("GET", "/__panel")).headers.get("content-security-policy");
  assert.match(csp, /^frame-ancestors 'self' .*https:\/\/www\.cliente\.com .*https:\/\/panel\.cliente\.com/);
  // El sitio que se conecta con su clave (registra su aviso) también puede.
  await call("POST", "/api/v1/webhook", { url: "https://otro.cliente.net/aviso" }, { authorization: `Bearer ${key}` });
  assert.match((await call("GET", "/__panel")).headers.get("content-security-policy"), /https:\/\/otro\.cliente\.net/);
  assert.equal((await call("GET", "/api/me", null, { cookie })).data.publications[0].connectedOrigin, "https://otro.cliente.net");

  // --- Tope de IA ---
  assert.equal((await call("PUT", `/api/publications/${pub.id}/ai-limit`, { usd: 5 }, { cookie })).status, 403, "el admin del cliente no se sube el tope");
  assert.equal((await call("PUT", `/api/publications/${pub.id}/ai-limit`, { usd: "abc" }, { cookie: bossCookie })).status, 400);
  assert.equal((await call("PUT", `/api/publications/${pub.id}/ai-limit`, { usd: "0,50" }, { cookie: bossCookie })).data.publication.aiLimitUsd, 0.5);
  const write = async () => {
    const material = await call("POST", `/api/publications/${pub.id}/materials`, { text: "Hubo una feria en la plaza con más de cien puestos." }, { cookie });
    return call("POST", `/api/publications/${pub.id}/materials/${material.data.material.id}/write`, {}, { cookie });
  };
  assert.equal((await write()).status, 200, "debajo del tope, escribe");
  await db.addAiUsage(pub.id, 0.6);
  const blocked = await write();
  assert.equal(blocked.status, 402);
  assert.match(blocked.data.error, /tope de IA de este mes \(USD 0\.50\)/);
  const desk = await call("GET", `/api/publications/${pub.id}/desk`, null, { cookie });
  assert.equal(desk.data.usage.limitUsd, 0.5);
  await call("PUT", `/api/publications/${pub.id}/ai-limit`, { usd: 0 }, { cookie: bossCookie });
  assert.equal((await write()).status, 200, "sin tope, vuelve a escribir");
});
