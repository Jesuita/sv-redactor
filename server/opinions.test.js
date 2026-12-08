/**
 * Opiniones de los lectores (etapa 6): ♥, "¿Te sirvió?" y comentarios que salen recién cuando la redacción los publica.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { cleanComment, visitorHash } from "./opinions.js";
import { opinionsHtml } from "../public/article-view.js";

test("comments: name and text required, at most one link, the robot trap", () => {
  assert.deepEqual(cleanComment({ name: "  Ana  ", text: " Muy buena.\n\n\n\nGracias " }), { name: "Ana", text: "Muy buena.\n\nGracias" });
  assert.equal(cleanComment({ name: "", text: "Hola" }).error, "Poné tu nombre.");
  assert.equal(cleanComment({ name: "A", text: "x" }).error, "Escribí tu comentario.");
  assert.match(cleanComment({ name: "A", text: "https://a.com https://b.com" }).error, /un link/);
  assert.equal(cleanComment({ name: "A", text: "Hola", website: "http://spam" }).error, "spam");
});

test("readers are anonymized: same browser, same code; never the IP itself", () => {
  const req = (ip, ua = "Firefox", extra = {}) => ({ headers: { "x-forwarded-for": `${ip}, 10.0.0.1`, "user-agent": ua, ...extra }, socket: {} });
  const one = visitorHash(req("200.1.2.3"), "s");
  assert.equal(one, visitorHash(req("200.1.2.3"), "s"));
  assert.notEqual(one, visitorHash(req("200.1.2.4"), "s"));
  assert.notEqual(one, visitorHash(req("200.1.2.3"), "otro secreto"));
  assert.ok(!one.includes("200"));
  assert.notEqual(visitorHash(req("1.1.1.1", "x", { "x-reader-id": "a" }), "s", { fromSite: true }), visitorHash(req("1.1.1.1", "x", { "x-reader-id": "b" }), "s", { fromSite: true }), "desde la web cuenta el código de lector");
});

test("the opinions block is escaped and shows the counts", () => {
  const html = opinionsHtml({ id: "a1" }, { likes: 4, useful: { yes: 3, no: 1 }, comments: [{ name: "<Ana>", text: "Hola\nchau", createdAt: "2026-12-08T10:00:00Z" }] });
  assert.match(html, /data-article="a1"/);
  assert.match(html, /<span data-count="like">4<\/span>/);
  assert.match(html, /Comentarios \(1\)/);
  assert.match(html, /<b>&lt;Ana&gt;<\/b>/);
  assert.match(html, /Hola<br>chau/);
  assert.match(opinionsHtml({ id: "a1" }, { likes: 0, useful: { yes: 0, no: 0 }, comments: [] }), /Dejá el primero/);
});

const URL_OK = /@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL || "");

test("opinions by the API: react, comment, review, and what the page and the sites see", { skip: !URL_OK && "DATABASE_URL no es local" }, async (t) => {
  process.env.DATABASE_SCHEMA = "redactia_test_opinions";
  process.env.AI_TEST_CLIENT = "1";
  process.env.AI_TEST_DELAY_MS = "0";
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.VERCEL;
  const db = await import("./db.js");
  const { handleRequest } = await import("./app.js");
  const { hashPassword } = await import("./auth.js");
  await db.getPool().query("drop schema if exists redactia_test_opinions cascade");
  await db.ensureSchema();
  const hash = await hashPassword("clave-larga-123");
  const pub = await db.createPublication({ slug: "diario", name: "Diario", domain: "", language: "es-AR", voice: "", audience: "", zone: "", styleRules: "", sections: [{ name: "Locales", color: "#d23a2f" }] });
  const editor = await db.createUser({ email: "ed@t.test", name: "Edi", passwordHash: hash });
  const writer = await db.createUser({ email: "re@t.test", name: "Rita", passwordHash: hash });
  await db.setMembership(pub.id, editor.id, "admin");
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
  const material = (await asEditor("POST", `${P}/materials`, { text: "Abre la biblioteca." })).data.material;
  const article = (await asEditor("POST", `${P}/materials/${material.id}/write`, {})).data.article;

  const reader = (ip, ua = "Firefox") => async (path, body) => {
    const res = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip, "user-agent": ua }, body: JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };
  const ana = reader("200.0.0.1");
  const beto = reader("200.0.0.2");
  const R = `/api/public/articles/${article.id}`;
  assert.equal((await ana(`${R}/react`, { kind: "like" })).status, 404, "un borrador no recibe opiniones");
  await asEditor("POST", `${P}/articles/${article.id}/status`, { status: "published" });

  // ♥ va y viene; "¿Te sirvió?" se puede cambiar; cada lector cuenta una vez.
  assert.deepEqual((await ana(`${R}/react`, { kind: "like" })).data, { likes: 1, useful: { yes: 0, no: 0 }, mine: "like" });
  assert.equal((await beto(`${R}/react`, { kind: "like" })).data.likes, 2);
  assert.deepEqual((await ana(`${R}/react`, { kind: "like" })).data, { likes: 1, useful: { yes: 0, no: 0 }, mine: null }, "el segundo toque lo saca");
  await ana(`${R}/react`, { kind: "no" });
  assert.deepEqual((await ana(`${R}/react`, { kind: "yes" })).data.useful, { yes: 1, no: 0 }, "cambiar el voto no suma otro");
  await beto(`${R}/react`, { kind: "yes" });
  assert.equal((await ana(`${R}/react`, { kind: "odio" })).status, 400);

  // Comentarios: esperan; la trampa engaña al robot; de a muchos, frena.
  const sent = await ana(`${R}/comments`, { name: "Ana", text: "¿A qué hora abre?" });
  assert.deepEqual(sent.data, { ok: true, status: "pending" });
  assert.deepEqual((await beto(`${R}/comments`, { name: "Bot", text: "Compre ya", website: "http://spam" })).data, { ok: true, status: "pending" });
  assert.equal((await beto(`${R}/comments`, { name: "", text: "Hola" })).status, 400);
  await ana(`${R}/comments`, { name: "Ana", text: "Otro" });
  await ana(`${R}/comments`, { name: "Ana", text: "Y otro" });
  assert.equal((await ana(`${R}/comments`, { name: "Ana", text: "Uno más" })).status, 429);

  const page = async () => (await fetch(`${base}/s/diario/${article.id}`)).text();
  assert.doesNotMatch(await page(), /A qué hora abre/, "sin revisar, no sale");
  assert.match(await page(), /<span data-count="like">1<\/span>/);
  assert.match(await page(), /<script src="\/opinions\.js" defer><\/script>/);

  // La redacción revisa (un redactor no).
  assert.equal((await asWriter("GET", `${P}/opinions`)).status, 403);
  const opinions = (await asEditor("GET", `${P}/opinions`)).data;
  assert.equal(opinions.pending.length, 3, "el del robot no llega");
  assert.equal(opinions.stats[0].likes, 1);
  assert.deepEqual(opinions.stats[0].useful, { yes: 2, no: 0 });
  const first = opinions.pending.find((comment) => comment.text === "¿A qué hora abre?");
  assert.equal(first.articleTitle, article.title);
  assert.equal((await asWriter("POST", `${P}/comments/${first.id}`, { status: "approved" })).status, 403);
  assert.equal((await asEditor("POST", `${P}/comments/${first.id}`, { status: "approved" })).status, 200);
  const other = opinions.pending.find((comment) => comment.text === "Otro");
  await asEditor("POST", `${P}/comments/${other.id}`, { status: "hidden" });
  const html = await page();
  assert.match(html, /<b>Ana<\/b>.*¿A qué hora abre\?/s);
  assert.doesNotMatch(html, /<p>Otro<\/p>/);
  const after = (await asEditor("GET", `${P}/opinions`)).data;
  assert.equal(after.pending.length, 1);
  assert.deepEqual(after.reviewed.map((comment) => [comment.status, comment.reviewer]).sort(), [["approved", "Edi"], ["hidden", "Edi"]]);
  assert.equal((await asEditor("GET", `${P}/articles/${article.id}`)).data.opinions.comments.length, 1, "el editor ve las opiniones de la nota");

  // Desde la web, con su clave: las opiniones vienen con la nota y cada lector cuenta con su código.
  const key = (await asEditor("POST", `${P}/api-keys`, { name: "Web" })).data.key;
  const site = async (method, path, body, reader = "") => {
    const res = await fetch(base + path, { method, headers: { authorization: `Bearer ${key}`, ...(reader ? { "x-reader-id": reader } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: await res.json(), cors: res.headers.get("access-control-allow-origin") };
  };
  const one = await site("GET", `/api/v1/articles/${article.id}`);
  assert.deepEqual(one.data.article.opinions.useful, { yes: 2, no: 0 });
  assert.equal(one.data.article.opinions.comments.length, 1);
  await site("POST", `/api/v1/articles/${article.id}/react`, { kind: "like" }, "lector-1");
  const liked = await site("POST", `/api/v1/articles/${article.id}/react`, { kind: "like" }, "lector-2");
  assert.equal(liked.data.likes, 3);
  assert.equal(liked.cors, "*");
  assert.equal((await site("POST", `/api/v1/articles/${article.id}/comments`, { name: "Desde la web", text: "Muy útil" }, "lector-1")).data.status, "pending");
});
