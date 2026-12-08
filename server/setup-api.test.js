/**
 * El primer usuario desde la página (con SETUP_CODE) y "Mi cuenta": nombre y contraseña.
 * Contra la base local en su propio esquema; se salta si DATABASE_URL no es local.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";

const URL_OK = /@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL || "");
process.env.DATABASE_SCHEMA = "redactia_test_setup";
process.env.SETUP_CODE = "codigo de prueba";

test("setup: first user with the code, then my account", { skip: !URL_OK && "DATABASE_URL no es local" }, async (t) => {
  const db = await import("./db.js");
  const { handleRequest } = await import("./app.js");
  await db.getPool().query("drop schema if exists redactia_test_setup cascade");
  await db.ensureSchema();
  const server = createServer(handleRequest);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    server.close();
    await db.closePool();
  });
  const client = () => {
    let cookie = "";
    return async (method, path, body) => {
      const response = await fetch(base + path, { method, headers: { ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) });
      const set = response.headers.get("set-cookie");
      if (set) cookie = set.split(";")[0];
      return { status: response.status, data: await response.json() };
    };
  };
  const me = client();
  assert.deepEqual((await me("GET", "/api/setup")).data, { needed: true, enabled: true });
  const good = { code: "codigo de prueba", name: "Gustavo", email: "gus@t.test", password: "nube faro queso tigre" };
  assert.equal((await me("POST", "/api/setup", { ...good, code: "otro" })).status, 403);
  assert.match((await me("POST", "/api/setup", { ...good, password: "gustavo2026!!" })).data.error, /muy débil/);
  assert.equal((await me("POST", "/api/setup", good)).status, 200);
  const session = await me("GET", "/api/me");
  assert.equal(session.data.user.isSuperadmin, true);
  assert.equal(session.data.user.name, "Gustavo");
  assert.equal((await client()("POST", "/api/setup", { ...good, email: "otro@t.test" })).status, 409, "solo funciona sin usuarios");
  assert.equal((await me("GET", "/api/setup")).data.needed, false);

  // Mi cuenta: nombre y contraseña; cambiarla cierra las otras sesiones.
  assert.equal((await me("PUT", "/api/me", { name: "Gustavo B." })).status, 200);
  assert.equal((await me("GET", "/api/me")).data.user.name, "Gustavo B.");
  const phone = client();
  await phone("POST", "/api/login", { email: "gus@t.test", password: "nube faro queso tigre" });
  assert.ok((await phone("GET", "/api/me")).data.user);
  assert.equal((await me("POST", "/api/me/password", { current: "mala", password: "rio verde piano tren" })).status, 403);
  assert.equal((await me("POST", "/api/me/password", { current: "nube faro queso tigre", password: "123456789012" })).status, 400);
  assert.equal((await me("POST", "/api/me/password", { current: "nube faro queso tigre", password: "nube faro queso tigre" })).status, 400);
  assert.equal((await me("POST", "/api/me/password", { current: "nube faro queso tigre", password: "rio verde piano tren" })).status, 200);
  assert.ok((await me("GET", "/api/me")).data.user, "esta sesión sigue");
  assert.equal((await phone("GET", "/api/me")).data.user, null, "la otra sesión se cerró");
  assert.equal((await client()("POST", "/api/login", { email: "gus@t.test", password: "rio verde piano tren" })).status, 200);
});
