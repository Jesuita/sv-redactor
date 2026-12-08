/**
 * La API de punta a punta contra la base local, en un esquema propio (redactia_test) que se borra y se arma de nuevo en
 * cada corrida. Si DATABASE_URL no apunta a esta compu, la prueba se salta: nunca toca una base de afuera.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";

const URL_OK = /@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL || "");
process.env.DATABASE_SCHEMA = "redactia_test";
process.env.PUBLIC_ORIGIN = "http://redactia.test";

test("API: login, publications, team and invitations", { skip: !URL_OK && "DATABASE_URL no es local" }, async (t) => {
  const db = await import("./db.js");
  const { handleRequest } = await import("./app.js");
  const { hashPassword } = await import("./auth.js");
  await db.getPool().query("drop schema if exists redactia_test cascade");
  await db.ensureSchema();
  await db.createUser({ email: "super@redactia.test", name: "Súper", passwordHash: await hashPassword("clave-super-123"), isSuperadmin: true });

  const server = createServer(handleRequest);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    server.close();
    await db.closePool();
  });

  /** Un navegador mínimo: guarda su cookie de sesión. */
  const client = () => {
    let cookie = "";
    return async (method, path, body) => {
      const response = await fetch(base + path, {
        method,
        headers: { ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const set = response.headers.get("set-cookie");
      if (set) cookie = set.split(";")[0];
      return { status: response.status, data: await response.json() };
    };
  };

  const anon = client();
  const health = await anon("GET", "/api/health");
  assert.equal(health.data.ok, true);
  assert.equal(health.data.database, "ok");
  assert.equal((await anon("GET", "/api/me")).data.user, null);
  assert.equal((await anon("POST", "/api/publications", { name: "X" })).status, 401);
  assert.equal((await anon("POST", "/api/login", { email: "super@redactia.test", password: "mala" })).status, 401);
  assert.equal((await anon("POST", "/api/login", { email: "nadie@redactia.test", password: "mala" })).status, 401);

  const sup = client();
  assert.equal((await sup("POST", "/api/login", { email: "SUPER@redactia.test", password: "clave-super-123" })).status, 200);
  const me = await sup("GET", "/api/me");
  assert.equal(me.data.user.isSuperadmin, true);
  assert.deepEqual(me.data.publications, []);

  // Crear y configurar una publicación.
  const created = await sup("POST", "/api/publications", { name: "El Diario de Prueba", zone: "Alta Gracia" });
  assert.equal(created.status, 200);
  const pub = created.data.publication;
  assert.equal(pub.slug, "el-diario-de-prueba");
  assert.equal(pub.sections.length, 8);
  assert.equal((await sup("POST", "/api/publications", { name: "El Diario de Prueba" })).status, 409);
  const updated = await sup("PUT", `/api/publications/${pub.id}`, { voice: "Directa", sections: [{ name: "Locales", color: "#112233" }] });
  assert.equal(updated.data.publication.voice, "Directa");
  assert.equal(updated.data.publication.zone, "Alta Gracia");
  assert.deepEqual(updated.data.publication.sections, [{ name: "Locales", color: "#112233", stockPhotos: true }]);
  assert.equal((await sup("PUT", `/api/publications/${pub.id}`, { name: "" })).status, 400);

  // Invitar a una administradora nueva: crea su cuenta al aceptar.
  const invite = await sup("POST", `/api/publications/${pub.id}/invitations`, { email: "Ana@Redactia.test", role: "admin" });
  assert.equal(invite.status, 200);
  const token = new URL(invite.data.link).searchParams.get("token");
  assert.match(invite.data.link, /^http:\/\/redactia\.test\/aceptar\?token=/);
  const ana = client();
  const info = await ana("GET", `/api/invitations/${token}`);
  assert.equal(info.data.publication, "El Diario de Prueba");
  assert.equal(info.data.hasAccount, false);
  assert.equal((await ana("POST", `/api/invitations/${token}/accept`, { name: "Ana", password: "corta" })).status, 400);
  assert.equal((await ana("POST", `/api/invitations/${token}/accept`, { name: "Ana", password: "nube-faro-queso-ana" })).status, 200);
  assert.equal((await ana("GET", `/api/invitations/${token}`)).status, 404, "una invitación sirve una sola vez");
  const anaMe = await ana("GET", "/api/me");
  assert.equal(anaMe.data.publications[0].role, "admin");

  // Ana invita a un redactor.
  const inviteBeto = await ana("POST", `/api/publications/${pub.id}/invitations`, { email: "beto@redactia.test", role: "redactor" });
  const beto = client();
  await beto("POST", `/api/invitations/${new URL(inviteBeto.data.link).searchParams.get("token")}/accept`, { name: "Beto", password: "rio-verde-piano-tren" });
  assert.equal((await beto("GET", `/api/publications/${pub.id}`)).data.role, "redactor");
  assert.equal((await beto("GET", `/api/publications/${pub.id}/team`)).status, 403, "un redactor no ve el equipo");
  assert.equal((await beto("PUT", `/api/publications/${pub.id}`, { voice: "Otra" })).status, 403, "un redactor no configura");
  assert.equal((await beto("POST", "/api/publications", { name: "Mía" })).status, 403, "solo el superadmin crea publicaciones");

  // Equipo: cambiar roles, no quedarse sin administrador, sacar gente.
  const team = (await ana("GET", `/api/publications/${pub.id}/team`)).data;
  const anaId = team.members.find((m) => m.email === "ana@redactia.test").id;
  const betoId = team.members.find((m) => m.email === "beto@redactia.test").id;
  assert.equal((await ana("POST", `/api/publications/${pub.id}/invitations`, { email: "beto@redactia.test", role: "editor" })).status, 409);
  assert.equal((await ana("PUT", `/api/publications/${pub.id}/team/${anaId}`, { role: "editor" })).status, 409, "queda al menos un administrador");
  assert.equal((await ana("DELETE", `/api/publications/${pub.id}/team/${anaId}`)).status, 409);
  assert.equal((await ana("PUT", `/api/publications/${pub.id}/team/${betoId}`, { role: "editor" })).status, 200);
  assert.equal((await beto("GET", `/api/publications/${pub.id}`)).data.role, "editor");
  assert.equal((await ana("DELETE", `/api/publications/${pub.id}/team/${betoId}`)).status, 200);
  assert.equal((await beto("GET", `/api/publications/${pub.id}`)).status, 404, "fuera del equipo no ve la publicación");

  // Quien ya tiene cuenta acepta con su contraseña.
  const again = await ana("POST", `/api/publications/${pub.id}/invitations`, { email: "beto@redactia.test", role: "redactor" });
  const againToken = new URL(again.data.link).searchParams.get("token");
  assert.equal((await anon("GET", `/api/invitations/${againToken}`)).data.hasAccount, true);
  assert.equal((await anon("POST", `/api/invitations/${againToken}/accept`, { password: "mala" })).status, 401);
  assert.equal((await anon("POST", `/api/invitations/${againToken}/accept`, { password: "rio-verde-piano-tren" })).status, 200);

  // Pedidos que no son JSON se rechazan; salir cierra la sesión.
  const raw = await fetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "email=a" });
  assert.equal(raw.status, 415);
  await ana("POST", "/api/logout", {});
  assert.equal((await ana("GET", "/api/me")).data.user, null);
});
