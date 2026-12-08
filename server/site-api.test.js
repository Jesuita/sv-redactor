/**
 * El archivo de la redacción (buscador y filtros) y la página pública /s/{publicación}, contra la base local en su
 * propio esquema.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";

const URL_OK = /@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL || "");
process.env.DATABASE_SCHEMA = "redactia_test_site";
delete process.env.ANTHROPIC_API_KEY;
delete process.env.VERCEL;

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]);

test("archive search and public site", { skip: !URL_OK && "DATABASE_URL no es local" }, async (t) => {
  const db = await import("./db.js");
  const { handleRequest } = await import("./app.js");
  const { hashPassword } = await import("./auth.js");
  await db.getPool().query("drop schema if exists redactia_test_site cascade");
  await db.ensureSchema();
  const hash = await hashPassword("clave-larga-123");
  const sections = [{ name: "Locales", color: "#d23a2f" }, { name: "Deportes", color: "#1f6feb" }];
  const pub = await db.createPublication({ slug: "diario", name: "Diario Sur", domain: "", language: "es-AR", voice: "", audience: "Vecinos", zone: "Alta Gracia", styleRules: "", sections });
  const other = await db.createPublication({ slug: "otro", name: "Otro", domain: "", language: "es-AR", voice: "", audience: "", zone: "", styleRules: "", sections });
  const ana = await db.createUser({ email: "ana@t.test", name: "Ana", passwordHash: hash });
  const beto = await db.createUser({ email: "beto@t.test", name: "Beto", passwordHash: hash });
  const ajeno = await db.createUser({ email: "ajeno@t.test", name: "Ajeno", passwordHash: hash });
  await db.setMembership(pub.id, ana.id, "editor");
  await db.setMembership(pub.id, beto.id, "redactor");
  await db.setMembership(other.id, ajeno.id, "admin");

  const material = await db.createMaterial({ publicationId: pub.id, text: "material", links: [], createdBy: ana.id });
  const photo = await db.addMaterialFile({ materialId: material.id, publicationId: pub.id, name: "a.jpg", mime: "image/jpeg", data: JPEG });
  const unused = await db.addMaterialFile({ materialId: material.id, publicationId: pub.id, name: "b.jpg", mime: "image/jpeg", data: JPEG });
  const note = (fields) => ({ format: "noticia", section: "Locales", kicker: "", title: "", titleOptions: [], summary: "", body: "", photos: [], toConfirm: [], sources: [], ai: null, ...fields });
  const corte = await db.createArticle(pub.id, note({ materialId: material.id, title: "Corte de energía en barrio Sur", summary: "La cooperativa avisó.", body: "Será el martes.\n\n## Horario\n\nDe 8 a 12.", photos: [{ fileId: photo.id, caption: "La cooperativa" }], authorId: ana.id }));
  const futbol = await db.createArticle(pub.id, note({ section: "Deportes", title: "Ganó el club Atlético", summary: "Tres a uno.", body: "Fue el domingo.", authorId: beto.id }));
  const borrador = await db.createArticle(pub.id, note({ title: "Corte de calle por obras", summary: "Borrador.", body: "Todavía no.", authorId: beto.id }));
  const descartada = await db.createArticle(pub.id, note({ title: "Corte descartado", body: "No va.", authorId: beto.id }));
  await db.setArticleStatus(pub.id, corte.id, "published", ana.id);
  await db.setArticleStatus(pub.id, futbol.id, "published", ana.id);
  await db.setArticleStatus(pub.id, descartada.id, "discarded", ana.id);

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
    return async (path) => {
      const res = await fetch(base + path, { headers: { cookie } });
      return { status: res.status, data: await res.json() };
    };
  };
  const asBeto = await login("beto@t.test");
  const asAjeno = await login("ajeno@t.test");
  const A = `/api/publications/${pub.id}/articles`;
  const titles = (data) => data.items.map((item) => item.title).sort();

  // El archivo: sin filtros, todo menos las descartadas; los autores para el filtro.
  const all = await asBeto(A);
  assert.equal(all.status, 200);
  assert.equal(all.data.total, 3);
  assert.deepEqual(all.data.authors.map((author) => author.name), ["Ana", "Beto"]);
  assert.match(all.data.items.find((item) => item.id === corte.id).publicUrl, new RegExp(`^/s/diario/${corte.id}-corte-de-energia`));
  assert.equal(all.data.items.find((item) => item.id === borrador.id).publicUrl, null);
  assert.equal((await asBeto(`${A}?status=any`)).data.total, 4);
  assert.deepEqual(titles((await asBeto(`${A}?status=discarded`)).data), ["Corte descartado"]);

  // Buscador: sin importar tildes ni mayúsculas, todas las palabras; los comodines se buscan como texto.
  assert.deepEqual(titles((await asBeto(`${A}?q=${encodeURIComponent("ENERGIA")}`)).data), ["Corte de energía en barrio Sur"]);
  assert.deepEqual(titles((await asBeto(`${A}?q=corte`)).data), ["Corte de calle por obras", "Corte de energía en barrio Sur"]);
  assert.deepEqual(titles((await asBeto(`${A}?q=${encodeURIComponent("corte horario")}`)).data), ["Corte de energía en barrio Sur"]);
  assert.equal((await asBeto(`${A}?q=${encodeURIComponent("%%")}`)).data.total, 0);

  // Filtros: estado, sección, autor y fechas.
  assert.deepEqual(titles((await asBeto(`${A}?status=published&section=Deportes`)).data), ["Ganó el club Atlético"]);
  assert.deepEqual(titles((await asBeto(`${A}?author=${ana.id}`)).data), ["Corte de energía en barrio Sur"]);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
  assert.equal((await asBeto(`${A}?from=${today}&to=${today}`)).data.total, 3);
  assert.equal((await asBeto(`${A}?to=2000-01-01`)).data.total, 0);
  const paged = await asBeto(`${A}?offset=2`);
  assert.equal(paged.data.items.length, 1);
  assert.equal(paged.data.authors, null);

  // Solo la gente de la publicación.
  assert.equal((await asAjeno(A)).status, 404);
  assert.equal((await fetch(base + A)).status, 401);

  // La página pública: las publicadas, con noindex.
  const home = await fetch(`${base}/s/diario`);
  assert.equal(home.status, 200);
  assert.equal(home.headers.get("x-robots-tag"), "noindex, nofollow");
  const html = await home.text();
  assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
  assert.match(html, /Corte de energía en barrio Sur/);
  assert.match(html, /Ganó el club Atlético/);
  assert.doesNotMatch(html, /Corte de calle por obras|Corte descartado/);
  const deportes = await (await fetch(`${base}/s/diario?seccion=Deportes`)).text();
  assert.match(deportes, /Ganó el club Atlético/);
  assert.doesNotMatch(deportes, /Corte de energía/);
  const search = await (await fetch(`${base}/s/diario?q=energia`)).text();
  assert.match(search, /1 nota con «energia»/);
  assert.doesNotMatch(search, /Ganó el club/);
  assert.match(await (await fetch(`${base}/s/diario?q=${encodeURIComponent("<script>")}`)).text(), /«&lt;script&gt;»/);

  // La nota publicada; un borrador o una nota de otra publicación no existen.
  const page = await fetch(`${base}${all.data.items.find((item) => item.id === corte.id).publicUrl}`);
  assert.equal(page.status, 200);
  const article = await page.text();
  assert.match(article, /<h1 class="rx-title">Corte de energía en barrio Sur<\/h1>/);
  assert.match(article, /<h2>Horario<\/h2>/);
  assert.match(article, /Por <b>Ana<\/b>/);
  assert.match(article, new RegExp(`/api/public/files/${photo.id}`));
  assert.equal((await fetch(`${base}/s/diario/${borrador.id}-corte-de-calle`)).status, 404);
  assert.equal((await fetch(`${base}/s/otro/${corte.id}`)).status, 404);
  assert.equal((await fetch(`${base}/s/no-existe`)).status, 404);
  assert.equal((await fetch(`${base}/s/diario/cualquier-cosa`)).status, 404);

  // Las fotos: solo las de notas publicadas se ven sin sesión.
  const image = await fetch(`${base}/api/public/files/${photo.id}`);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get("content-type"), "image/jpeg");
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), JPEG);
  assert.equal((await fetch(`${base}/api/public/files/${unused.id}`)).status, 404);
  await db.setArticleStatus(pub.id, corte.id, "draft", ana.id);
  assert.equal((await fetch(`${base}/api/public/files/${photo.id}`)).status, 404);
  assert.doesNotMatch(await (await fetch(`${base}/s/diario`)).text(), /Corte de energía/);
});
