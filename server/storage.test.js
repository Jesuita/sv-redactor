/**
 * Las fotos en Cloudinary (server/storage.js): la firma, qué se sube y qué no, y, contra la base local con un Cloudinary
 * simulado, subir, servir (redirige), leer para la IA, borrar y pasar las viejas de a tandas.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { cloudinaryConfig, fileBytes, placeFile, signParams, storable } from "./storage.js";

const env = { CLOUDINARY_URL: "cloudinary://key123:secreto@nube" };
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 9)]);

/** Un Cloudinary de mentira: guarda lo que se sube y lo devuelve por su dirección. */
function fakeCloudinary() {
  const stored = new Map();
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const href = String(url);
    if (href.startsWith("https://api.cloudinary.com/")) {
      const form = Object.fromEntries(options.body.entries());
      calls.push({ url: href, form });
      if (href.endsWith("/image/destroy")) {
        stored.delete(form.public_id);
        return new Response(JSON.stringify({ result: "ok" }), { status: 200 });
      }
      const publicId = `${form.folder}/${form.public_id}`;
      const secureUrl = `https://res.cloudinary.com/nube/image/upload/v1/${publicId}.jpg`;
      stored.set(publicId, Buffer.from(form.file.split(",")[1], "base64"));
      stored.set(secureUrl, stored.get(publicId));
      return new Response(JSON.stringify({ secure_url: secureUrl, public_id: publicId }), { status: 200 });
    }
    if (href.startsWith("https://res.cloudinary.com/")) {
      const data = stored.get(href);
      return data ? new Response(data, { status: 200 }) : new Response("no", { status: 404 });
    }
    return null;
  };
  return { stored, calls, fetchImpl };
}

test("storage: config from CLOUDINARY_URL, Cloudinary's signature, only photos go up", async () => {
  assert.deepEqual(cloudinaryConfig(env), { apiKey: "key123", apiSecret: "secreto", cloudName: "nube" });
  assert.equal(cloudinaryConfig({}), null);
  assert.equal(signParams({ timestamp: 10, folder: "a", public_id: "b", empty: "" }, "s"), createHash("sha1").update("folder=a&public_id=b&timestamp=10s").digest("hex"));
  assert.ok(storable("image/jpeg") && !storable("application/pdf"));

  const cloud = fakeCloudinary();
  const placed = await placeFile("pub-1", { mime: "image/jpeg", data: JPEG, name: "a.jpg" }, { env, fetchImpl: cloud.fetchImpl, now: 10_000 });
  assert.equal(placed.data, null, "los bytes no quedan en la base");
  assert.equal(placed.size, JPEG.length);
  assert.match(placed.storageId, /^redactia\/pub-1\/[0-9a-f]{24}$/, "una carpeta por publicación y un nombre al azar");
  const form = cloud.calls[0].form;
  assert.equal(form.api_key, "key123");
  assert.equal(form.timestamp, "10");
  assert.equal(form.signature, signParams({ folder: form.folder, public_id: form.public_id, timestamp: 10 }, "secreto"), "el archivo no entra en la firma");
  assert.deepEqual(await fileBytes(placed, { fetchImpl: cloud.fetchImpl }), JPEG, "se puede volver a leer (para la IA)");

  const pdf = { mime: "application/pdf", data: Buffer.from("%PDF-1") };
  assert.equal(await placeFile("pub-1", pdf, { env, fetchImpl: cloud.fetchImpl }), pdf, "los PDF quedan en la base");
  assert.equal(cloud.calls.length, 1);
  const already = { mime: "image/jpeg", data: null, storageUrl: placed.storageUrl, storageId: placed.storageId };
  assert.equal(await placeFile("pub-2", already, { env, fetchImpl: cloud.fetchImpl }), already, "una foto que ya está allá no se sube de nuevo");
  const local = { mime: "image/jpeg", data: JPEG };
  assert.equal(await placeFile("pub-1", local, { env: {} }), local, "sin Cloudinary, todo sigue en la base");
});

const URL_OK = /@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL || "");

test("storage by the API: photos go to Cloudinary, links redirect, the AI still sees them, old ones move", { skip: !URL_OK && "DATABASE_URL no es local" }, async (t) => {
  process.env.DATABASE_SCHEMA = "redactia_test_storage";
  process.env.AI_TEST_CLIENT = "1";
  process.env.AI_TEST_DELAY_MS = "0";
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.VERCEL;
  delete process.env.CLOUDINARY_URL;
  const db = await import("./db.js");
  const { handleRequest, movePhotosToStorage } = await import("./app.js");
  const { hashPassword } = await import("./auth.js");
  await db.getPool().query("drop schema if exists redactia_test_storage cascade");
  await db.ensureSchema();
  const pub = await db.createPublication({ slug: "diario", name: "Diario", domain: "", language: "es-AR", voice: "", audience: "", zone: "", styleRules: "", sections: [{ name: "Locales", color: "#d23a2f" }] });
  const editor = await db.createUser({ email: "ed@t.test", name: "Edi", passwordHash: await hashPassword("clave-larga-123") });
  await db.setMembership(pub.id, editor.id, "editor");
  // Una foto de antes de configurar Cloudinary.
  const old = await db.addLibraryPhoto({ publicationId: pub.id, source: "upload", mime: "image/jpeg", data: JPEG });

  const cloud = fakeCloudinary();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => (await cloud.fetchImpl(url, options)) || realFetch(url, options);
  process.env.CLOUDINARY_URL = env.CLOUDINARY_URL;
  const server = createServer(handleRequest);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    globalThis.fetch = realFetch;
    delete process.env.CLOUDINARY_URL;
    server.close();
    await db.closePool();
  });
  const login = await realFetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "ed@t.test", password: "clave-larga-123" }) });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const as = async (method, path, body) => {
    const res = await realFetch(base + path, { method, redirect: "manual", headers: { cookie, ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, headers: res.headers, data: res.headers.get("content-type")?.includes("json") ? await res.json() : null };
  };
  const P = `/api/publications/${pub.id}`;

  assert.equal((await as("GET", "/api/health")).data.storage, "Cloudinary");
  const material = (await as("POST", `${P}/materials`, { text: "Corte de luz en barrio Sur.", withFiles: true })).data.material;
  const sharp = (await import("sharp")).default;
  const photo = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#c33" } }).jpeg().toBuffer();
  const file = (await as("POST", `${P}/materials/${material.id}/files`, { mime: "image/jpeg", data: photo.toString("base64"), name: "corte.jpg" })).data.file;
  const pdf = (await as("POST", `${P}/materials/${material.id}/files`, { mime: "application/pdf", data: Buffer.from("%PDF-1 hola").toString("base64") })).data.file;
  const row = (await db.query("select data, storage_url, storage_id, size from material_files where id = $1", [file.id])).rows[0];
  assert.equal(row.data, null, "la foto no queda en la base");
  assert.match(row.storage_id, new RegExp(`^redactia/${pub.id}/`));
  assert.equal(row.size, photo.length);
  assert.ok((await db.query("select data from material_files where id = $1", [pdf.id])).rows[0].data, "el PDF sí");

  const served = await as("GET", `/api/files/${file.id}`);
  assert.equal(served.status, 302);
  assert.equal(served.headers.get("location"), row.storage_url);
  assert.equal((await as("GET", `/api/files/${pdf.id}`)).status, 200);

  const written = await as("POST", `${P}/materials/${material.id}/write`, {});
  assert.equal(written.status, 200, "la IA recibe la foto aunque esté en Cloudinary");
  assert.equal(written.data.article.photos[0].fileId, file.id);
  const article = written.data.article;
  await as("POST", `${P}/articles/${article.id}/status`, { status: "published" });
  const pub302 = await realFetch(`${base}/api/public/files/${file.id}`, { redirect: "manual" });
  assert.equal(pub302.status, 302, "la página pública también redirige");
  const share = await realFetch(`${base}/api/public/articles/${article.id}/compartir.jpg`);
  assert.equal(share.status, 200, "la imagen para compartir lee la portada desde Cloudinary");
  assert.equal(share.headers.get("content-type"), "image/jpeg");

  // Una foto que no está en ninguna nota se borra también en Cloudinary.
  const extra = (await as("POST", `${P}/materials/${material.id}/files`, { mime: "image/jpeg", data: JPEG.toString("base64") })).data.file;
  const extraId = (await db.query("select storage_id from material_files where id = $1", [extra.id])).rows[0].storage_id;
  assert.equal((await as("DELETE", `${P}/materials/${material.id}/files/${extra.id}`)).status, 200);
  assert.ok(cloud.calls.some((call) => call.url.endsWith("/image/destroy") && call.form.public_id === extraId));

  // Las de antes pasan de a tandas (tarea diaria).
  assert.equal(await db.countFilesToMove(), 1);
  assert.deepEqual(await movePhotosToStorage(), { moved: 1, left: 0, errors: [] });
  assert.equal((await as("GET", `/api/files/${old.id}`)).status, 302);
});

test("storage check: asks Cloudinary for usage once every 10 minutes", async () => {
  const { checkStorage } = await import("./storage.js");
  let calls = 0;
  const fetchImpl = async (url, options) => {
    calls += 1;
    assert.equal(url, "https://api.cloudinary.com/v1_1/nube/usage");
    assert.equal(options.headers.authorization, `Basic ${Buffer.from("key123:secreto").toString("base64")}`);
    return new Response(JSON.stringify({ credits: { usage: 0.4, limit: 25 } }), { status: 200 });
  };
  assert.deepEqual(await checkStorage({ env, fetchImpl, now: 1_000_000 }), { ok: true, credits: 0.4, limit: 25 });
  await checkStorage({ env, fetchImpl, now: 1_100_000 });
  assert.equal(calls, 1);
  assert.equal(await checkStorage({ env: {}, fetchImpl }), null);
});
