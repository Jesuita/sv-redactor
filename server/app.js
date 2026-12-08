/**
 * La API del panel de RedactIA (REDACTIA_WORK_PLAN.md, etapa 0): entrar, publicaciones, equipo e invitaciones.
 * `handleRequest(req, res)` sirve igual en local (server/dev.js) y en Vercel (api/index.js).
 */
import * as db from "./db.js";
import {
  INVITATION_DAYS,
  SESSION_COOKIE,
  SESSION_DAYS,
  clearSessionCookie,
  createLoginLimiter,
  hashPassword,
  hashToken,
  newToken,
  passwordProblem,
  readCookie,
  sessionCookie,
  verifyPassword,
} from "./auth.js";
import { LANGUAGES, ROLES, ROLE_LABELS, can, cleanEmail, cleanName, cleanPublication } from "./publications.js";

const MAX_BODY = 1_000_000;
const limiter = createLoginLimiter();
let dummyHash = null;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const fail = (status, message) => {
  throw new HttpError(status, message);
};

function send(res, status, data, headers = {}) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers });
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  // Solo JSON: un formulario de otro sitio no puede mandar JSON sin permiso del navegador (además de SameSite=Lax).
  if (!/^application\/json\b/i.test(String(req.headers["content-type"] || ""))) fail(415, "Se espera JSON.");
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) fail(413, "El pedido es demasiado grande.");
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    return value && typeof value === "object" ? value : {};
  } catch {
    fail(400, "El JSON no es válido.");
  }
}

const isSecure = (req) => String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim() === "https";

export function publicOrigin(req, env = process.env) {
  if (env.PUBLIC_ORIGIN) return env.PUBLIC_ORIGIN.replace(/\/+$/, "");
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "localhost").split(",")[0].trim();
  return `${isSecure(req) ? "https" : "http"}://${host}`;
}

async function currentUser(req) {
  const token = readCookie(req.headers.cookie, SESSION_COOKIE);
  return token ? db.userForSession(hashToken(token)) : null;
}

async function requireUser(req) {
  const user = await currentUser(req);
  if (!user) fail(401, "Tu sesión terminó. Entrá de nuevo.");
  return user;
}

/** La persona tiene que poder hacer `action` en la publicación; devuelve su rol. */
async function requireRole(user, publicationId, action) {
  const role = await db.roleIn(user, publicationId);
  if (!role) fail(404, "No encontré esa publicación.");
  if (!can(role, action)) fail(403, "Tu rol no permite hacer esto.");
  return role;
}

const publicUser = (user) => ({ id: user.id, email: user.email, name: user.name, isSuperadmin: user.isSuperadmin });

async function startSession(res, req, user) {
  const { token, hash } = newToken();
  await db.createSession(user.id, hash, SESSION_DAYS);
  await db.touchLogin(user.id);
  res.setHeader("set-cookie", sessionCookie(token, { secure: isSecure(req) }));
}

// ---------- Rutas ----------

const routes = [];
const route = (method, pattern, handler) => routes.push({ method, pattern: new RegExp(`^${pattern}$`), handler });
const ID = "([0-9a-f-]{36})";

route("GET", "/api/health", async () => ({ ok: true }));

route("GET", "/api/me", async ({ req }) => {
  const user = await currentUser(req);
  if (!user) return { user: null };
  return { user: publicUser(user), publications: await db.publicationsForUser(user), roles: ROLES.map((id) => ({ id, label: ROLE_LABELS[id] })), languages: LANGUAGES };
});

route("POST", "/api/login", async ({ req, res, body }) => {
  const email = cleanEmail(body.email);
  const key = email || String(body.email || "").slice(0, 200);
  if (limiter.blocked(key)) fail(429, "Demasiados intentos. Probá de nuevo en 15 minutos.");
  const user = email ? await db.findUserByEmail(email) : null;
  // Sin cuenta, se compara igual contra una contraseña inventada: tarda lo mismo y no deja saber qué emails existen.
  const ok = user ? await verifyPassword(body.password, user.passwordHash) : await verifyPassword(body.password, await (dummyHash ||= hashPassword("sin-cuenta"))).then(() => false);
  if (!ok) {
    limiter.fail(key);
    fail(401, "El email o la contraseña no coinciden.");
  }
  limiter.reset(key);
  await startSession(res, req, user);
  return { ok: true };
});

route("POST", "/api/logout", async ({ req, res }) => {
  const token = readCookie(req.headers.cookie, SESSION_COOKIE);
  if (token) await db.deleteSession(hashToken(token));
  res.setHeader("set-cookie", clearSessionCookie({ secure: isSecure(req) }));
  return { ok: true };
});

route("POST", "/api/publications", async ({ req, body }) => {
  const user = await requireUser(req);
  if (!user.isSuperadmin) fail(403, "Solo el superadmin de RedactIA crea publicaciones.");
  const { publication, error } = cleanPublication(body);
  if (error) fail(400, error);
  if (await db.slugTaken(publication.slug)) fail(409, "Ya hay una publicación con esa dirección corta.");
  return { publication: await db.createPublication(publication) };
});

route("GET", `/api/publications/${ID}`, async ({ req, params }) => {
  const user = await requireUser(req);
  const role = await requireRole(user, params[0], "write");
  return { publication: await db.findPublication(params[0]), role };
});

route("PUT", `/api/publications/${ID}`, async ({ req, params, body }) => {
  const user = await requireUser(req);
  await requireRole(user, params[0], "configure");
  const current = await db.findPublication(params[0]);
  const { publication, error } = cleanPublication(body, current);
  if (error) fail(400, error);
  if (await db.slugTaken(publication.slug, current.id)) fail(409, "Ya hay una publicación con esa dirección corta.");
  return { publication: await db.updatePublication(current.id, publication) };
});

route("DELETE", `/api/publications/${ID}`, async ({ req, params }) => {
  const user = await requireUser(req);
  if (!user.isSuperadmin) fail(403, "Solo el superadmin de RedactIA borra publicaciones.");
  await db.deletePublication(params[0]);
  return { ok: true };
});

route("GET", `/api/publications/${ID}/team`, async ({ req, params }) => {
  const user = await requireUser(req);
  await requireRole(user, params[0], "team");
  const [members, invitations] = await Promise.all([db.listTeam(params[0]), db.listPendingInvitations(params[0])]);
  return { members, invitations };
});

route("POST", `/api/publications/${ID}/invitations`, async ({ req, params, body }) => {
  const user = await requireUser(req);
  await requireRole(user, params[0], "team");
  const email = cleanEmail(body.email);
  if (!email) fail(400, "Escribí un email válido.");
  const role = ROLES.includes(body.role) ? body.role : fail(400, "Elegí un rol.");
  if ((await db.listTeam(params[0])).some((member) => member.email === email)) fail(409, "Esa persona ya es del equipo.");
  const { token, hash } = newToken();
  await db.createInvitation({ tokenHash: hash, publicationId: params[0], email, role, invitedBy: user.id, days: INVITATION_DAYS });
  return { link: `${publicOrigin(req)}/aceptar?token=${token}`, days: INVITATION_DAYS };
});

route("DELETE", `/api/publications/${ID}/invitations`, async ({ req, params, url }) => {
  const user = await requireUser(req);
  await requireRole(user, params[0], "team");
  await db.cancelInvitation(params[0], cleanEmail(url.searchParams.get("email")));
  return { ok: true };
});

/** No se puede dejar a una publicación sin administrador. */
async function keepOneAdmin(publicationId, userId) {
  const team = await db.listTeam(publicationId);
  const member = team.find((item) => item.id === userId);
  if (!member) fail(404, "Esa persona no es del equipo.");
  if (member.role === "admin" && team.filter((item) => item.role === "admin").length <= 1) fail(409, "La publicación tiene que tener al menos un administrador.");
}

route("PUT", `/api/publications/${ID}/team/${ID}`, async ({ req, params, body }) => {
  const user = await requireUser(req);
  await requireRole(user, params[0], "team");
  const role = ROLES.includes(body.role) ? body.role : fail(400, "Elegí un rol.");
  if (role !== "admin") await keepOneAdmin(params[0], params[1]);
  else if (!(await db.listTeam(params[0])).some((item) => item.id === params[1])) fail(404, "Esa persona no es del equipo.");
  await db.setMembership(params[0], params[1], role);
  return { ok: true };
});

route("DELETE", `/api/publications/${ID}/team/${ID}`, async ({ req, params }) => {
  const user = await requireUser(req);
  await requireRole(user, params[0], "team");
  await keepOneAdmin(params[0], params[1]);
  await db.removeMembership(params[0], params[1]);
  return { ok: true };
});

route("GET", "/api/invitations/([A-Za-z0-9_-]{20,100})", async ({ params }) => {
  const invitation = await db.findInvitation(hashToken(params[0]));
  if (!invitation) fail(404, "La invitación no existe, ya se usó o venció. Pedile otra a quien te invitó.");
  return { email: invitation.email, role: invitation.role, roleLabel: ROLE_LABELS[invitation.role], publication: invitation.publicationName, hasAccount: invitation.hasAccount };
});

/**
 * Aceptar: quien no tiene cuenta elige nombre y contraseña; quien ya tiene cuenta (en otra publicación) escribe la suya.
 * En los dos casos queda adentro.
 */
route("POST", "/api/invitations/([A-Za-z0-9_-]{20,100})/accept", async ({ req, res, params, body }) => {
  const invitation = await db.findInvitation(hashToken(params[0]));
  if (!invitation) fail(404, "La invitación no existe, ya se usó o venció. Pedile otra a quien te invitó.");
  let user = await db.findUserByEmail(invitation.email);
  if (user) {
    if (!(await verifyPassword(body.password, user.passwordHash))) fail(401, "La contraseña no coincide con tu cuenta.");
  } else {
    const name = cleanName(body.name);
    if (!name) fail(400, "Escribí tu nombre.");
    const problem = passwordProblem(body.password);
    if (problem) fail(400, problem);
    user = await db.createUser({ email: invitation.email, name, passwordHash: await hashPassword(body.password) });
  }
  await db.setMembership(invitation.publicationId, user.id, invitation.role);
  await db.markInvitationAccepted(invitation.tokenHash);
  await startSession(res, req, user);
  return { ok: true, publicationId: invitation.publicationId };
});

export async function handleRequest(req, res) {
  const url = new URL(req.url || "/", "http://localhost");
  const method = req.method || "GET";
  const matches = routes.filter((item) => item.pattern.test(url.pathname));
  if (!matches.length) return send(res, 404, { error: "No existe esa dirección." });
  const found = matches.find((item) => item.method === method);
  if (!found) return send(res, 405, { error: "Método no permitido." });
  try {
    await db.ensureSchema();
    const body = ["POST", "PUT", "PATCH"].includes(method) ? await readBody(req) : {};
    const params = url.pathname.match(found.pattern).slice(1);
    const result = await found.handler({ req, res, url, body, params });
    send(res, 200, result);
  } catch (error) {
    if (error instanceof HttpError) return send(res, error.status, { error: error.message });
    console.error(`[${method} ${url.pathname}]`, error);
    send(res, 500, { error: "Algo falló de nuestro lado. Probá de nuevo." });
  }
}
