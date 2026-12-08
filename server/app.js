/**
 * La API del panel de RedactIA (REDACTIA_WORK_PLAN.md, etapa 0): entrar, publicaciones, equipo e invitaciones.
 * `handleRequest(req, res)` sirve igual en local (server/dev.js) y en Vercel (api/index.js).
 */
import * as db from "./db.js";
import { timingSafeEqual } from "node:crypto";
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
import { LANGUAGES, ROLES, ROLE_LABELS, can, cleanEmail, cleanName, cleanPublication, slugify } from "./publications.js";
import { FORMATS, QUICK_CHANGES, reviseArticle, writeFromMaterial } from "./ai.js";
import { MAX_FILES, STATUS_LABELS, canEdit, canTransition, cleanArticle, cleanUpload } from "./desk.js";
import { cleanLinks, readLink } from "./links.js";
import { articlePath, handleSite } from "./site.js";
import { CORS_HEADERS, MAX_API_KEYS, apiArticle, apiCard, apiPublication, newApiKey, readApiKey } from "./public-api.js";
import { imagesReady, shareImage } from "./share-image.js";
import { illustrate, missingSlots, photoBank, pixabayCredit } from "./photos.js";
import { TOPIC_KINDS, proposeTopics, topicMaterialText } from "./topics.js";
import { MAX_COMMENTS_PER_10_MIN, REACTIONS, cleanComment, visitorHash } from "./opinions.js";
import { SOCIAL_CHANNELS, cleanSocial, writeSocial } from "./social.js";
import { emailMissing, emailReady, senderFor, sendEmail } from "./email.js";
import {
  MAX_ISSUE_NOTES,
  NEWSLETTER_EVERY_DAYS,
  buildConfirmEmail,
  buildInvitationEmail,
  buildNoAccountEmail,
  buildResetEmail,
  buildNewsletterEmail,
  buildWelcomeEmail,
  cleanEmail as cleanSubscriberEmail,
  defaultSubject,
  draftIntro,
  newsletterDailyLimit,
  newsletterLink,
  newsletterPage,
  verifyNewsletterToken,
} from "./newsletter.js";
import { isSecure, publicOrigin } from "./origin.js";
import { NETWORK_DAYS, coverForVersion, networkMaterialText, versionSources } from "./network.js";
import { MAX_IMPORT, articleSlug, cleanImport } from "./import.js";
import { cleanWebhookUrl, newWebhookSecret, sendWebhook } from "./webhook.js";
import { PANEL_HTML, cleanOrigins, frameAncestors } from "./embed.js";
import { remotePhoto, checkStorage, cloudinaryConfig, destroyPhoto, fileBytes, placeFile, uploadPhoto, withBytes } from "./storage.js";
export { publicOrigin };

const MAX_BODY = 1_000_000;
const limiter = createLoginLimiter();
// "Me olvidé la contraseña" manda emails también a direcciones sin cuenta: pocos por email y por conexión.
const forgotByEmail = createLoginLimiter({ max: 3 });
const forgotByIp = createLoginLimiter({ max: 10 });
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

async function readBody(req, max = MAX_BODY) {
  // Solo JSON: un formulario de otro sitio no puede mandar JSON sin permiso del navegador (además de SameSite=Lax).
  if (!/^application\/json\b/i.test(String(req.headers["content-type"] || ""))) fail(415, "Se espera JSON.");
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) fail(413, "El pedido es demasiado grande.");
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    return value && typeof value === "object" ? value : {};
  } catch {
    fail(400, "El JSON no es válido.");
  }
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

async function startSession(res, req, user, { embedded = false } = {}) {
  const { token, hash } = newToken();
  await db.createSession(user.id, hash, SESSION_DAYS);
  await db.touchLogin(user.id);
  res.setHeader("set-cookie", sessionCookie(token, { secure: isSecure(req), embedded }));
}

// ---------- Rutas ----------

const routes = [];
const route = (method, pattern, handler, { maxBody = MAX_BODY, rawBody = false } = {}) => routes.push({ method, pattern: new RegExp(`^${pattern}$`), handler, maxBody, rawBody });
const ID = "([0-9a-f-]{36})";

/**
 * Para saber si el servidor llega a la base sin entrar a los logs. Solo dice un código corto (nunca la dirección ni la
 * clave): "sin DATABASE_URL", ENOTFOUND (el servidor no existe o es solo IPv6), 28P01 (clave equivocada), etc.
 */
route("GET", "/api/health", async ({ url }) => {
  try {
    await db.ensureSchema();
    await db.query("select 1");
    const storageCheck = url.searchParams.get("check") === "storage" ? { storageCheck: await checkStorage() } : {};
    return { ok: true, database: "ok", ai: Boolean(aiConfig()), photos: photoBank()?.name || null, images: await imagesReady(), storage: cloudinaryConfig() ? "Cloudinary" : "base", ...storageCheck };
  } catch (error) {
    // Los errores de código (no de conexión) no llevan datos de la base: su mensaje dice qué faltó.
    const where = (String(error.stack).split("\n")[1] || "").replace(/.*[\\/]/, "").trim();
    const code = /DATABASE_URL/.test(error.message)
      ? "sin DATABASE_URL"
      : error instanceof ReferenceError || error instanceof TypeError
        ? `${error.name}: ${error.message} @ ${where}`.slice(0, 200)
        : String(error.code || error.errno || error.name || "error").slice(0, 40);
    // Solo los nombres (nunca los valores) de las variables parecidas, para ver si hay un error de nombre o de entorno.
    const seen = Object.keys(process.env).filter((name) => /DATABASE|POSTGRES|SUPABASE|ANTHROPIC|PG/i.test(name)).sort();
    return { ok: false, database: code, ai: Boolean(aiConfig()), variables: seen, environment: process.env.VERCEL_ENV || "local" };
  }
});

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
  await startSession(res, req, user, { embedded: body.embedded === true });
  return { ok: true };
});

// ---------- El primer usuario y "Mi cuenta" ----------

/**
 * Crear el primer usuario (superadmin) desde la página, sin consola. Solo funciona mientras no hay ningún usuario y con
 * el código SETUP_CODE que el dueño carga en Vercel: así nadie que llegue antes a la dirección se queda con el sistema.
 */
route("GET", "/api/setup", async () => ({ needed: (await db.countUsers()) === 0, enabled: Boolean(process.env.SETUP_CODE) }));

const sameText = (a, b) => {
  const left = Buffer.from(String(a || ""));
  const right = Buffer.from(String(b || ""));
  return left.length === right.length && timingSafeEqual(left, right);
};

route("POST", "/api/setup", async ({ req, res, body }) => {
  if ((await db.countUsers()) > 0) fail(409, "RedactIA ya tiene usuarios. Entrá con tu cuenta.");
  if (!process.env.SETUP_CODE) fail(503, "Falta cargar SETUP_CODE en el servidor.");
  if (limiter.blocked("setup")) fail(429, "Demasiados intentos. Probá de nuevo en 15 minutos.");
  if (!sameText(String(body.code || "").trim(), process.env.SETUP_CODE.trim())) {
    limiter.fail("setup");
    // 403 y no 401: el panel toma un 401 como "la sesión terminó".
    fail(403, "El código no coincide con el que cargaste en Vercel (SETUP_CODE).");
  }
  const name = cleanName(body.name);
  const email = cleanEmail(body.email);
  if (!name) fail(400, "Escribí tu nombre.");
  if (!email) fail(400, "Escribí un email válido.");
  const problem = passwordProblem(body.password, [name, email]);
  if (problem) fail(400, problem);
  const user = await db.createUser({ email, name, passwordHash: await hashPassword(body.password), isSuperadmin: true });
  await startSession(res, req, user);
  return { ok: true };
});

route("PUT", "/api/me", async ({ req, body }) => {
  const user = await requireUser(req);
  const name = cleanName(body.name);
  if (!name) fail(400, "Escribí tu nombre.");
  await db.setUserName(user.id, name);
  return { ok: true };
});

route("POST", "/api/me/password", async ({ req, body }) => {
  const user = await requireUser(req);
  if (limiter.blocked(`pw:${user.id}`)) fail(429, "Demasiados intentos. Probá de nuevo en 15 minutos.");
  if (!(await verifyPassword(body.current, user.passwordHash))) {
    limiter.fail(`pw:${user.id}`);
    fail(403, "La contraseña actual no coincide.");
  }
  const problem = passwordProblem(body.password, [user.name, user.email]);
  if (problem) fail(400, problem);
  if (body.password === body.current) fail(400, "La contraseña nueva tiene que ser distinta de la actual.");
  await db.setUserPassword(user.id, await hashPassword(body.password));
  // Las demás sesiones (otra compu, un celular perdido) se cierran; esta sigue.
  await db.deleteOtherSessions(user.id, hashToken(readCookie(req.headers.cookie, SESSION_COOKIE)));
  return { ok: true };
});

/**
 * El superadmin prueba los emails de RedactIA: le manda uno a su propia dirección y, si falla, muestra lo que dijo Resend
 * (por ejemplo, que el dominio del remitente no está verificado).
 */
route("GET", "/api/me/email-check", async ({ req }) => {
  const user = await requireUser(req);
  if (!user.isSuperadmin) fail(403, "Solo el superadmin de RedactIA prueba los emails.");
  return { ready: emailReady(), missing: emailMissing(), from: senderFor("RedactIA") };
});

route("POST", "/api/me/email-check", async ({ req }) => {
  const user = await requireUser(req);
  if (!user.isSuperadmin) fail(403, "Solo el superadmin de RedactIA prueba los emails.");
  if (!emailReady()) fail(503, emailMissing());
  const sent = await sendEmail({
    to: user.email,
    fromName: "RedactIA",
    subject: "Prueba de los emails de RedactIA",
    html: "<p>Si leés esto, RedactIA puede mandar emails (invitaciones, cambiar la contraseña y boletines).</p>",
    text: "Si leés esto, RedactIA puede mandar emails (invitaciones, cambiar la contraseña y boletines).",
  });
  if (!sent.ok) fail(502, `Resend no lo mandó: ${sent.error}`);
  return { to: user.email, id: sent.id };
});

route("POST", "/api/logout", async ({ req, res }) => {
  const token = readCookie(req.headers.cookie, SESSION_COOKIE);
  if (token) await db.deleteSession(hashToken(token));
  res.setHeader("set-cookie", clearSessionCookie({ secure: isSecure(req) }));
  return { ok: true };
});

// ---------- Me olvidé la contraseña ----------

export const RESET_MINUTES = 60;

/**
 * Siempre responde lo mismo, exista o no la cuenta (la pantalla no deja saber qué emails tienen cuenta). El email sí
 * cambia: con cuenta, el link; sin cuenta, que no hay una y qué hacer (así nadie se queda esperando).
 */
route("POST", "/api/password/forgot", async ({ req, body }) => {
  const email = cleanEmail(body.email);
  if (!email) fail(400, "Escribí un email válido.");
  if (!emailReady()) fail(503, "RedactIA todavía no puede mandar emails. Pedile a quien administra RedactIA que te cambie la contraseña.");
  const ip = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "").split(",")[0].trim();
  if (forgotByEmail.blocked(email) || forgotByIp.blocked(ip)) fail(429, "Ya pediste varios links. Probá de nuevo en 15 minutos.");
  forgotByEmail.fail(email);
  forgotByIp.fail(ip);
  const user = await db.findUserByEmail(email);
  const origin = publicOrigin(req);
  let message;
  if (user) {
    const { token, hash } = newToken();
    await db.createPasswordReset(user.id, hash, RESET_MINUTES);
    message = buildResetEmail({ name: user.name, resetUrl: `${origin}/recuperar?token=${token}`, minutes: RESET_MINUTES });
  } else {
    message = buildNoAccountEmail({ loginUrl: `${origin}/` });
  }
  const sent = await sendEmail({ to: email, fromName: "RedactIA", ...message });
  // Los dos casos mandan un email, así que avisar que falló no deja saber si la cuenta existe.
  if (!sent.ok) {
    console.warn("Email de me olvidé la contraseña:", sent.error);
    fail(502, "No pudimos mandar el email. Avisale a quien administra RedactIA (desde Mi cuenta puede probar el envío).");
  }
  return { ok: true };
});

route("GET", "/api/password/reset/([A-Za-z0-9_-]{20,100})", async ({ params }) => {
  const user = await db.findPasswordReset(hashToken(params[0]));
  if (!user) fail(404, "El link no existe, ya se usó o venció. Pedí otro desde la pantalla de entrar.");
  return { email: user.email };
});

/** La contraseña nueva: cierra todas las sesiones de la persona (por si alguien más la sabía) y la deja adentro. */
route("POST", "/api/password/reset/([A-Za-z0-9_-]{20,100})", async ({ req, res, params, body }) => {
  const hash = hashToken(params[0]);
  const found = await db.findPasswordReset(hash);
  if (!found) fail(404, "El link no existe, ya se usó o venció. Pedí otro desde la pantalla de entrar.");
  const problem = passwordProblem(body.password, [found.name, found.email]);
  if (problem) fail(400, problem);
  if (!(await db.usePasswordReset(hash))) fail(404, "El link ya se usó. Pedí otro desde la pantalla de entrar.");
  await db.setUserPassword(found.id, await hashPassword(body.password));
  await db.deleteAllSessions(found.id);
  limiter.reset(found.email);
  await startSession(res, req, await db.findUserByEmail(found.email), { embedded: body.embedded === true });
  return { ok: true };
});

// ---------- Vender RedactIA: sitios que abren el panel adentro y tope de IA ----------

let embedCache = { at: 0, origins: [] };
async function embedOrigins() {
  if (Date.now() - embedCache.at < 60_000) return embedCache.origins;
  try {
    embedCache = { at: Date.now(), origins: await db.allEmbedOrigins() };
  } catch (error) {
    console.warn("Sitios del panel:", error.message);
  }
  return embedCache.origins;
}
const forgetEmbedOrigins = () => (embedCache = { at: 0, origins: [] });

/** El panel (las direcciones sin archivo: /, /p/…, /cuenta…), con los sitios que lo pueden abrir adentro. */
export async function panelPage() {
  await db.ensureSchema().catch(() => null);
  return { raw: PANEL_HTML, status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": frameAncestors(await embedOrigins()), "x-robots-tag": "noindex" } };
}

route("PUT", `/api/publications/${ID}/embed`, async ({ req, params, body }) => {
  const user = await requireUser(req);
  await requireRole(user, params[0], "configure");
  const { origins, error } = cleanOrigins(body.origins);
  if (error) fail(400, error);
  await db.setEmbedOrigins(params[0], origins);
  forgetEmbedOrigins();
  return { publication: await db.findPublication(params[0]) };
});

route("PUT", `/api/publications/${ID}/ai-limit`, async ({ req, params, body }) => {
  const user = await requireUser(req);
  if (!user.isSuperadmin) fail(403, "El tope de IA lo pone el superadmin de RedactIA.");
  const usd = Number(String(body.usd ?? "").replace(",", "."));
  if (!Number.isFinite(usd) || usd < 0 || usd > 10_000) fail(400, "Escribí un monto en dólares (0 = sin tope).");
  if (!(await db.findPublication(params[0]))) fail(404, "No encontré esa publicación.");
  await db.setAiLimit(params[0], Math.round(usd * 100) / 100);
  return { publication: await db.findPublication(params[0]) };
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
  const link = `${publicOrigin(req)}/aceptar?token=${token}`;
  // El link también sale por email (si el servidor puede mandar); el panel lo muestra igual para copiarlo o mandarlo por WhatsApp.
  let emailed = false;
  if (emailReady()) {
    const pub = await db.findPublication(params[0]);
    const sent = await sendEmail({ to: email, fromName: "RedactIA", replyTo: user.email, ...buildInvitationEmail({ publication: pub.name, roleLabel: ROLE_LABELS[role], inviter: user.name, acceptUrl: link, days: INVITATION_DAYS }) });
    emailed = sent.ok;
    if (!sent.ok) console.warn("Email de la invitación:", sent.error);
  }
  return { link, days: INVITATION_DAYS, emailed };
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
    const problem = passwordProblem(body.password, [name, invitation.email]);
    if (problem) fail(400, problem);
    user = await db.createUser({ email: invitation.email, name, passwordHash: await hashPassword(body.password) });
  }
  await db.setMembership(invitation.publicationId, user.id, invitation.role);
  await db.markInvitationAccepted(invitation.tokenHash);
  await startSession(res, req, user);
  return { ok: true, publicationId: invitation.publicationId };
});


// ---------- La redacción (etapa 1) ----------

let testClient = null;
if (process.env.AI_TEST_CLIENT === "1" && !process.env.VERCEL && !process.env.ANTHROPIC_API_KEY) {
  testClient = (await import("./ai-test-client.js")).createTestClient;
}

/** Con qué se habla con Claude: la clave, o la IA simulada en las pruebas locales. null si no hay ninguna. */
export const aiConfig = () => (process.env.ANTHROPIC_API_KEY ? { apiKey: process.env.ANTHROPIC_API_KEY } : testClient ? { apiKey: "test", createClient: testClient } : null);

/**
 * Qué decirle a la redacción cuando Claude falla: el motivo en castellano y, entre paréntesis, lo que dijo Anthropic
 * (sus mensajes no traen datos privados: "credit balance is too low", "invalid x-api-key"...).
 */
export function aiErrorMessage(error) {
  const status = Number(error?.status) || 0;
  const detail = String(error?.error?.error?.message || error?.message || "").replace(/\s+/g, " ").slice(0, 200);
  const type = String(error?.error?.error?.type || "");
  let reason = "La IA no pudo escribir ahora. Probá de nuevo en un rato.";
  if (status === 401 || type === "authentication_error") reason = "La clave de la IA (ANTHROPIC_API_KEY) no es válida. Revisala en Vercel.";
  else if (status === 403 || type === "permission_error") reason = "La clave de la IA no tiene permiso para este modelo o este pedido.";
  else if (/credit balance|billing|purchase credits/i.test(detail)) reason = "La cuenta de Anthropic no tiene saldo. Cargá crédito en console.anthropic.com → Billing.";
  else if (/spend limit|usage limit|workspace.*limit/i.test(detail)) reason = "Se llegó al límite de gasto de la cuenta o del workspace de Anthropic.";
  else if (status === 429) reason = "Demasiados pedidos a la IA a la vez. Probá en un minuto.";
  else if (status === 529 || type === "overloaded_error") reason = "La IA está saturada en este momento. Probá en unos minutos.";
  else if (status === 413 || /too large|too long|maximum/i.test(detail)) reason = "El material es demasiado grande para la IA. Probá con menos páginas o fotos.";
  else if (status === 400) reason = "La IA rechazó el pedido.";
  else if (/timeout|timed out|ETIMEDOUT|aborted/i.test(detail)) reason = "La IA tardó demasiado. Probá de nuevo; si sigue, con menos material.";
  return detail && reason !== detail ? `${reason} (${status ? `${status}: ` : ""}${detail})` : reason;
}

/** Corre un pedido a la IA: suma su costo a la publicación aunque falle y convierte los errores en mensajes. */
async function runAi(publicationId, task) {
  const config = aiConfig();
  if (!config) fail(503, "Falta la clave de la IA (ANTHROPIC_API_KEY) en el servidor.");
  await checkAiLimit(publicationId);
  try {
    const result = await task(config);
    await db.addAiUsage(publicationId, result.costUsd);
    return result;
  } catch (error) {
    if (error.costUsd) await db.addAiUsage(publicationId, error.costUsd).catch(() => {});
    if (error instanceof HttpError) throw error;
    if (error.usage) fail(502, error.message);
    console.error("Error de Claude:", error?.status || "", error?.message || error);
    fail(502, aiErrorMessage(error));
  }
}

/**
 * El tope mensual de IA de la publicación (lo pone el superadmin de RedactIA, que paga la IA; 0 = sin tope). Se mira
 * antes de cada pedido: el último pedido del mes puede pasarlo por unos centavos.
 */
async function checkAiLimit(publicationId) {
  const pub = await db.findPublication(publicationId);
  if (!pub?.aiLimitUsd) return;
  const usage = await db.aiUsage(publicationId);
  if (usage.costUsd >= pub.aiLimitUsd) fail(402, `${pub.name} llegó al tope de IA de este mes (USD ${pub.aiLimitUsd.toFixed(2)}). Vuelve el 1° del mes que viene, o pedile a quien administra RedactIA que lo suba.`);
}

const P = `/api/publications/${ID}`;

async function deskContext(req, publicationId, action = "write") {
  const user = await requireUser(req);
  const role = await requireRole(user, publicationId, action);
  return { user, role };
}

async function materialOr404(publicationId, materialId) {
  const material = await db.findMaterial(publicationId, materialId);
  if (!material) fail(404, "No encontré ese material.");
  return material;
}

async function articleOr404(publicationId, articleId) {
  const article = await db.findArticle(publicationId, articleId);
  if (!article) fail(404, "No encontré esa nota.");
  return article;
}

route("GET", `${P}/desk`, async ({ req, params }) => {
  const { role } = await deskContext(req, params[0]);
  const [materials, articles, usage, publication] = await Promise.all([db.listMaterials(params[0]), db.listArticles(params[0]), db.aiUsage(params[0]), db.findPublication(params[0])]);
  const topics = await db.listTopics(params[0]);
  const network = publication.inNetwork ? await db.networkArticles(params[0], { days: NETWORK_DAYS }) : null;
  return { role, materials, articles, topics, network, topicKinds: TOPIC_KINDS, socialChannels: SOCIAL_CHANNELS, usage: can(role, "configure") ? { ...usage, limitUsd: publication.aiLimitUsd } : null, aiEnabled: Boolean(aiConfig()), photoBank: Boolean(photoBank()), formats: FORMATS, statuses: STATUS_LABELS, quickChanges: Object.keys(QUICK_CHANGES) };
});

// ---------- Temas y agenda (etapa 5) ----------

/** La IA busca qué pasa en la zona y propone temas. Lo pide un editor (cada pedido cuesta). */
route("POST", `${P}/topics/propose`, async ({ req, params }) => {
  const { user } = await deskContext(req, params[0], "publish");
  const [publication, recent] = await Promise.all([db.findPublication(params[0]), db.recentTitles(params[0])]);
  const result = await runAi(params[0], (config) => proposeTopics({ ...config, publication, recent }));
  const added = await db.addTopics(params[0], result.topics, user.id);
  return { topics: await db.listTopics(params[0]), added: added.length, costUsd: result.costUsd };
});

/** Escribir la nota de un tema: el tema y sus fuentes pasan a ser el material, y la IA busca lo que falta en la web. */
route("POST", `${P}/topics/${ID}/write`, async ({ req, params, body }) => {
  const { user } = await deskContext(req, params[0]);
  const topic = await db.findTopic(params[0], params[1]);
  if (!topic || topic.status === "discarded") fail(404, "No encontré ese tema.");
  if (topic.status === "used" && topic.articleId) fail(409, "Ese tema ya tiene su nota.");
  const publication = await db.findPublication(params[0]);
  const links = await Promise.all(topic.sources.slice(0, 3).map((source) => readLink(source.url)));
  const material = await db.createMaterial({ publicationId: params[0], text: topicMaterialText(topic), links, createdBy: user.id });
  const format = FORMATS[body.format] ? body.format : publication.defaultFormat;
  const request = [topic.section ? `Va en la sección ${topic.section}.` : "", String(body.request || "").slice(0, 1000)].filter(Boolean).join(" ");
  const result = await runAi(params[0], (config) => writeFromMaterial({ ...config, publication, material, files: [], format, request, mode: "topic" }));
  const article = await db.createArticle(params[0], {
    ...result.article,
    section: publication.sections.some((item) => item.name === topic.section) ? topic.section : result.article.section,
    materialId: material.id,
    authorId: user.id,
    ai: { model: result.model, costUsd: result.costUsd, ...result.usage, at: new Date().toISOString(), topicId: topic.id },
  });
  await db.setMaterialStatus(params[0], material.id, "used");
  await db.setTopicStatus(params[0], topic.id, "used", article.id);
  return { article };
});

// ---------- La red (etapa 7) ----------

/**
 * Escribir la versión propia de una nota de otra publicación de la red: la original es el material, la IA la escribe
 * de nuevo con la voz de esta publicación y queda como borrador, con la original en las fuentes y su portada.
 */
route("POST", `${P}/network/${ID}/write`, async ({ req, params, body }) => {
  const { user } = await deskContext(req, params[0]);
  const publication = await db.findPublication(params[0]);
  if (!publication.inNetwork) fail(403, "Esta publicación no está en la red (se cambia en Configuración).");
  const original = await db.findPublishedArticleById(params[1]);
  const source = original ? await db.findPublication(original.publicationId) : null;
  if (!original || !source?.inNetwork || source.id === publication.id) fail(404, "No encontré esa nota en la red.");
  if (await db.findVersion(params[0], original.id)) fail(409, "Esta nota ya tiene su versión en la redacción.");
  const url = `${publicOrigin(req)}${articlePath(source, original)}`;
  const material = await db.createMaterial({ publicationId: params[0], text: networkMaterialText(original, source, url), links: [], createdBy: user.id });
  const format = FORMATS[body.format] ? body.format : publication.defaultFormat;
  const result = await runAi(params[0], (config) => writeFromMaterial({ ...config, publication, material, files: [], format, request: String(body.request || "").slice(0, 1000), search: Boolean(body.search), mode: "version" }));
  const file = original.photos?.[0] ? await db.findPhotoWithData(original.photos[0].fileId) : null;
  const cover = coverForVersion(original, file, source);
  const photo = cover ? await db.addLibraryPhoto({ publicationId: params[0], ...(await placeFile(params[0], cover)) }) : null;
  const article = await db.createArticle(params[0], {
    ...result.article,
    photos: photo ? [{ fileId: photo.id, caption: cover.caption, after: null, credit: photo.credit, creditUrl: photo.creditUrl, illustrative: photo.illustrative }] : [],
    sources: versionSources(result.article.sources, { title: `${source.name}: ${original.title}`.slice(0, 160), url }),
    materialId: material.id,
    authorId: user.id,
    ai: { model: result.model, costUsd: result.costUsd, ...result.usage, at: new Date().toISOString(), fromArticleId: original.id, fromPublication: source.name },
  });
  await db.setMaterialStatus(params[0], material.id, "used");
  return { article };
});

route("DELETE", `${P}/topics/${ID}`, async ({ req, params }) => {
  await deskContext(req, params[0]);
  if (!(await db.findTopic(params[0], params[1]))) fail(404, "No encontré ese tema.");
  await db.setTopicStatus(params[0], params[1], "discarded");
  return { ok: true };
});

route("POST", `${P}/materials`, async ({ req, params, body }) => {
  const { user } = await deskContext(req, params[0]);
  const text = String(body.text || "").replace(/\r/g, "").trim().slice(0, 30_000);
  const urls = cleanLinks(body.links);
  if (String(body.links || "").trim() && !urls.length && !text) fail(400, "Ese link no es válido.");
  if (!text && !urls.length && !body.withFiles) fail(400, "Pegá un texto, un link o subí un archivo.");
  const links = await Promise.all(urls.map((url) => readLink(url)));
  return { material: await db.createMaterial({ publicationId: params[0], text, links, createdBy: user.id }) };
});

route("GET", `${P}/materials/${ID}`, async ({ req, params }) => {
  await deskContext(req, params[0]);
  return { material: await materialOr404(params[0], params[1]) };
});

route("DELETE", `${P}/materials/${ID}`, async ({ req, params }) => {
  await deskContext(req, params[0]);
  await materialOr404(params[0], params[1]);
  await db.setMaterialStatus(params[0], params[1], "discarded");
  return { ok: true };
});

route(
  "POST",
  `${P}/materials/${ID}/files`,
  async ({ req, params, body }) => {
    await deskContext(req, params[0]);
    await materialOr404(params[0], params[1]);
    const file = cleanUpload(body);
    if (file.error) fail(400, file.error);
    if ((await db.countMaterialFiles(params[1])).n >= MAX_FILES) fail(400, `Un material puede tener hasta ${MAX_FILES} archivos.`);
    return { file: await db.addMaterialFile({ materialId: params[1], publicationId: params[0], ...(await placeFile(params[0], file)) }) };
  },
  { maxBody: 4_400_000 }
);

route("DELETE", `${P}/materials/${ID}/files/${ID}`, async ({ req, params }) => {
  await deskContext(req, params[0]);
  if (await db.fileInUse(params[0], params[2])) fail(409, "Esa foto está en una nota: sacala de la nota primero.");
  const storageId = await db.deleteMaterialFile(params[0], params[1], params[2]);
  if (storageId) await destroyPhoto(storageId);
  return { ok: true };
});

route("POST", `${P}/materials/${ID}/write`, async ({ req, params, body }) => {
  const { user } = await deskContext(req, params[0]);
  const [publication, material] = await Promise.all([db.findPublication(params[0]), materialOr404(params[0], params[1])]);
  if (material.status === "discarded") fail(409, "Ese material está descartado.");
  const files = await withBytes(await db.materialFilesWithData(material.id));
  if (!material.text && !material.links.some((link) => link.text) && !files.length) fail(400, "El material está vacío: no hay texto, ni un link que se pudiera leer, ni archivos.");
  const format = FORMATS[body.format] ? body.format : body.format === "" ? "" : publication.defaultFormat;
  const mode = body.own ? "own" : "";
  const result = await runAi(params[0], (config) => writeFromMaterial({ ...config, publication, material, files, format, request: body.request, search: Boolean(body.search), mode }));
  const article = await db.createArticle(params[0], {
    ...result.article,
    materialId: material.id,
    authorId: user.id,
    ai: { model: result.model, costUsd: result.costUsd, ...result.usage, at: new Date().toISOString() },
  });
  await db.setMaterialStatus(params[0], material.id, "used");
  return { article };
});

route("GET", `${P}/articles/${ID}`, async ({ req, params }) => {
  const { role, user } = await deskContext(req, params[0]);
  const article = await articleOr404(params[0], params[1]);
  const material = article.materialId ? await db.findMaterial(params[0], article.materialId) : null;
  const statuses = Object.keys(STATUS_LABELS).filter((to) => canTransition({ role, from: article.status, to, isAuthor: article.authorId === user.id }));
  const publication = await db.findPublication(params[0]);
  const [extras, opinions] = await Promise.all([db.articleExtras(params[0], article), db.articleOpinions(article.id)]);
  return { article, material, extras, opinions, canEdit: canEdit(role, article.status), statuses, publicUrl: article.status === "published" ? articlePath(publication, article) : null };
});

/**
 * Si la nota estaba o quedó publicada, avisa al sitio de la publicación (server/webhook.js) para que la traiga ya. Espera
 * el aviso unos segundos a lo sumo y nunca falla por él. Devuelve la nota como quedó.
 */
async function tellSite(publicationId, before, after) {
  if (before?.status !== "published" && after?.status !== "published") return after;
  const hook = await db.publicationWebhook(publicationId).catch(() => null);
  if (!hook) return after;
  const event = after?.status === "published" ? (before?.status === "published" ? "article.updated" : "article.published") : "article.unpublished";
  const sent = await sendWebhook({ url: hook.url, secret: hook.secret, payload: { event, publicationId, articleId: after?.id || before?.id } });
  if (!sent.ok) console.warn(`Aviso al sitio (${event}):`, sent.error || sent.status);
  return after;
}

route("PUT", `${P}/articles/${ID}`, async ({ req, params, body }) => {
  const { role } = await deskContext(req, params[0]);
  const current = await articleOr404(params[0], params[1]);
  if (!canEdit(role, current.status)) fail(403, current.status === "published" ? "Una nota publicada solo la cambia un editor." : "Esta nota no se puede cambiar.");
  const [publication, files] = await Promise.all([db.findPublication(params[0]), db.publicationPhotos(params[0], Array.isArray(body.photos) ? body.photos.map((photo) => photo?.fileId) : [])]);
  const { article, error } = cleanArticle(body, current, { sections: publication.sections, files });
  if (error) fail(400, error);
  return { article: await tellSite(params[0], current, await db.updateArticle(params[0], current.id, article)) };
});

route("POST", `${P}/articles/${ID}/status`, async ({ req, params, body }) => {
  const { role, user } = await deskContext(req, params[0]);
  const article = await articleOr404(params[0], params[1]);
  const to = String(body.status || "");
  if (!STATUS_LABELS[to]) fail(400, "Ese estado no existe.");
  if (!canTransition({ role, from: article.status, to, isAuthor: article.authorId === user.id })) fail(403, "Tu rol no permite ese cambio.");
  if (to === "published") await db.ensureArticleSlug(params[0], article.id, articleSlug(article.title));
  return { article: await tellSite(params[0], article, await db.setArticleStatus(params[0], article.id, to, user.id)) };
});

route("POST", `${P}/articles/${ID}/revise`, async ({ req, params, body }) => {
  const { role } = await deskContext(req, params[0]);
  const current = await articleOr404(params[0], params[1]);
  if (!canEdit(role, current.status)) fail(403, "Tu rol no permite cambiar esta nota.");
  const instruction = QUICK_CHANGES[body.quick] || String(body.instruction || "").trim().slice(0, 1000);
  if (!instruction) fail(400, "Escribí qué cambio querés.");
  const publication = await db.findPublication(params[0]);
  const material = current.materialId ? await db.findMaterial(params[0], current.materialId) : null;
  const files = material ? await withBytes(await db.materialFilesWithData(material.id)) : [];
  const result = await runAi(params[0], (config) => reviseArticle({ ...config, publication, article: current, material, files, instruction }));
  const ai = { ...(current.ai || {}), revisions: (current.ai?.revisions || 0) + 1, costUsd: Number(((current.ai?.costUsd || 0) + result.costUsd).toFixed(4)) };
  return { article: await tellSite(params[0], current, await db.updateArticle(params[0], current.id, { ...current, ...result.article, ai })) };
});

/** Posteos para redes: la IA escribe los textos y el titular de la imagen (etapa 6). */
route("POST", `${P}/articles/${ID}/social`, async ({ req, params }) => {
  await deskContext(req, params[0]);
  const article = await articleOr404(params[0], params[1]);
  if (article.status === "discarded") fail(409, "La nota está descartada.");
  const publication = await db.findPublication(params[0]);
  const result = await runAi(params[0], (config) => writeSocial({ ...config, publication, article }));
  const social = { ...result.social, at: new Date().toISOString() };
  return { article: await db.setArticleSocial(params[0], article.id, social, { costUsd: result.costUsd }), channels: SOCIAL_CHANNELS };
});

/** Los textos para redes, cambiados a mano. */
route("PUT", `${P}/articles/${ID}/social`, async ({ req, params, body }) => {
  const { role } = await deskContext(req, params[0]);
  const article = await articleOr404(params[0], params[1]);
  if (!canEdit(role, article.status) && article.status !== "published") fail(403, "Tu rol no permite cambiar esta nota.");
  const social = { ...cleanSocial(body), at: article.social?.at || new Date().toISOString(), edited: true };
  return { article: await db.setArticleSocial(params[0], article.id, social) };
});

/** El archivo de la redacción: notas con buscador y filtros (estado, sección, autor, fechas). */
route("GET", `${P}/articles`, async ({ req, params, url }) => {
  await deskContext(req, params[0]);
  const get = (name) => String(url.searchParams.get(name) || "").trim();
  const status = ["draft", "review", "published", "discarded", "all", "any"].includes(get("status")) ? get("status") : "all";
  const offset = Math.max(0, Number(get("offset")) || 0);
  const [result, authors, publication] = await Promise.all([
    db.searchArticles(params[0], { q: get("q").slice(0, 100), status, section: get("section"), authorId: get("author"), from: get("from"), to: get("to"), limit: 30, offset }),
    offset ? null : db.listAuthors(params[0]),
    db.findPublication(params[0]),
  ]);
  return { ...result, authors, items: result.items.map((item) => ({ ...item, publicUrl: item.status === "published" ? articlePath(publication, item) : null })) };
});

// ---------- Fotos (etapa 3a) ----------

function bankOr503() {
  const bank = photoBank();
  if (!bank) fail(503, "Falta la clave de Pixabay (PIXABAY_API_KEY) en el servidor: no se pueden buscar fotos.");
  return bank;
}

/** Guarda una foto del banco en la biblioteca (si ya estaba, devuelve esa). */
const storeBankPhoto = async (publicationId, photo, downloaded, caption = "") => {
  const sourceRef = `pixabay:${photo.id}`;
  const existing = await db.findLibraryPhotoByRef(publicationId, sourceRef);
  if (existing) return existing;
  return db.addLibraryPhoto({ publicationId, source: "pixabay", sourceRef, name: `pixabay-${photo.id}`, ...(await placeFile(publicationId, downloaded)), ...pixabayCredit(photo), caption });
};

/** La biblioteca: todas las fotos de la publicación, las más nuevas primero. */
route("GET", `${P}/photos`, async ({ req, params, url }) => {
  await deskContext(req, params[0]);
  return db.listLibrary(params[0], { source: url.searchParams.get("source") || "", offset: url.searchParams.get("offset") || 0 });
});

/** Buscar en el banco (Pixabay). Devuelve las candidatas sin bajarlas. */
route("GET", `${P}/photos/search`, async ({ req, params, url }) => {
  await deskContext(req, params[0]);
  const bank = bankOr503();
  const result = await bank.search(String(url.searchParams.get("q") || ""), url.searchParams.get("page") || 1).catch((error) => fail(error.status || 502, error.message));
  return { more: result.more, photos: result.photos.map(({ id, preview, width, height, tags, author }) => ({ id, preview, width, height, tags, author })) };
});

/** Elegir una foto del banco: se baja y queda en la biblioteca. */
route("POST", `${P}/photos/bank`, async ({ req, params, body }) => {
  await deskContext(req, params[0]);
  const bank = bankOr503();
  const photo = await bank.byId(String(body.id || "")).catch(() => null);
  if (!photo) fail(404, "No encontré esa foto en el banco.");
  const downloaded = await bank.download(photo).catch(() => fail(502, "No se pudo bajar la foto. Probá con otra."));
  return { photo: await storeBankPhoto(params[0], photo, downloaded) };
});

/** Subir una foto suelta a la biblioteca (achicada en el navegador, como las del material). */
route(
  "POST",
  `${P}/photos`,
  async ({ req, params, body }) => {
    await deskContext(req, params[0]);
    const file = cleanUpload(body);
    if (file.error) fail(400, file.error);
    if (!file.mime.startsWith("image/")) fail(400, "Acá van solo fotos (JPG, PNG o WebP).");
    return { photo: await db.addLibraryPhoto({ publicationId: params[0], source: "upload", ...(await placeFile(params[0], file)) }) };
  },
  { maxBody: 4_400_000 }
);

/**
 * La IA busca fotos ilustrativas para lo que le falta a la nota (la portada y las de adentro según el formato): dice
 * qué buscar, mira las candidatas y elige. Las agrega a la nota y la guarda.
 */
route("POST", `${P}/articles/${ID}/illustrate`, async ({ req, params }) => {
  const { role } = await deskContext(req, params[0]);
  const current = await articleOr404(params[0], params[1]);
  if (!canEdit(role, current.status)) fail(403, "Tu rol no permite cambiar esta nota.");
  const publication = await db.findPublication(params[0]);
  const section = publication.sections.find((item) => item.name === current.section);
  if (section && !section.stockPhotos) fail(400, `La sección ${section.name} no usa fotos ilustrativas (se cambia en Configuración).`);
  const slots = missingSlots(current);
  if (!slots.length) fail(400, "La nota ya tiene sus fotos. Para cambiarlas, sacá alguna primero.");
  const bank = bankOr503();
  const avoid = await db.stockRefs(params[0]);
  const result = await runAi(params[0], (config) => illustrate({ publication, article: current, slots, bank, ai: config, avoid, store: (photo, downloaded, caption) => storeBankPhoto(params[0], photo, downloaded, caption) }));
  if (!result.photos.length) fail(404, "No encontré fotos que sirvan para esta nota. Probá buscando a mano.");
  const cover = result.photos.filter((photo) => photo.slot === "cover");
  const inner = result.photos.filter((photo) => photo.slot !== "cover");
  const photos = [...cover, ...(current.photos || []), ...inner].map(({ slot, ...photo }) => photo);
  const ai = { ...(current.ai || {}), costUsd: Number(((current.ai?.costUsd || 0) + result.costUsd).toFixed(4)) };
  return { article: await tellSite(params[0], current, await db.updateArticle(params[0], current.id, { ...current, photos, ai })), added: result.photos.length };
});

// ---------- La API para los sitios (etapa 3b) ----------

route("GET", `${P}/api-keys`, async ({ req, params }) => {
  const user = await requireUser(req);
  await requireRole(user, params[0], "configure");
  return { keys: await db.listApiKeys(params[0]), origin: publicOrigin(req) };
});

route("POST", `${P}/api-keys`, async ({ req, params, body }) => {
  const user = await requireUser(req);
  await requireRole(user, params[0], "configure");
  const name = cleanName(body.name).slice(0, 60);
  if (!name) fail(400, "Poné un nombre para reconocer la clave (por ejemplo, el sitio que la usa).");
  if ((await db.countApiKeys(params[0])) >= MAX_API_KEYS) fail(400, `Una publicación puede tener hasta ${MAX_API_KEYS} claves. Borrá una que no se use.`);
  const { key, prefix, hash } = newApiKey();
  const apiKey = await db.createApiKey({ publicationId: params[0], name, prefix, keyHash: hash, createdBy: user.id });
  return { key, apiKey };
});

route("DELETE", `${P}/api-keys/${ID}`, async ({ req, params }) => {
  const user = await requireUser(req);
  await requireRole(user, params[0], "configure");
  if (!(await db.revokeApiKey(params[0], params[1]))) fail(404, "No encontré esa clave.");
  return { ok: true };
});

async function apiPublicationOr401(req) {
  const key = readApiKey(req);
  if (!key) fail(401, "Falta la clave de la API: mandala en el encabezado Authorization: Bearer rx_…");
  const pub = await db.publicationForApiKey(hashToken(key));
  if (!pub) fail(401, "Esa clave de la API no existe o la borraron.");
  return pub;
}

const API_CACHE = { ...CORS_HEADERS, "cache-control": "private, max-age=60" };

route("OPTIONS", "/api/v1/.*", async () => ({ raw: "", status: 204, headers: CORS_HEADERS }));

route("GET", "/api/v1/publication", async ({ req }) => {
  const pub = await apiPublicationOr401(req);
  return { headers: API_CACHE, data: { publication: apiPublication(pub, publicOrigin(req)) } };
});

/**
 * El sitio registra adónde avisarle cuando cambia una nota publicada (server/webhook.js) y recibe el secreto de la firma.
 * También devuelve la dirección del panel de la publicación, para abrirlo dentro del sitio.
 */
route("POST", "/api/v1/webhook", async ({ req, body }) => {
  const pub = await apiPublicationOr401(req);
  const url = cleanWebhookUrl(body.url);
  if (!url) fail(400, "La dirección del aviso tiene que ser https.");
  const secret = await db.setPublicationWebhook(pub.id, url, newWebhookSecret());
  forgetEmbedOrigins();
  const origin = publicOrigin(req);
  return { headers: CORS_HEADERS, data: { url, secret, publicationId: pub.id, panelUrl: `${origin}/p/${pub.id}` } };
});

/**
 * Las notas publicadas, las últimas primero. ?section= (nombre o slug), ?q= (palabras), ?page=, ?per_page= (hasta 50).
 * ?full=1: cada nota completa (texto, fotos, frase destacada), para un sitio que las copia (como brykko.com).
 */
route("GET", "/api/v1/articles", async ({ req, url }) => {
  const pub = await apiPublicationOr401(req);
  const origin = publicOrigin(req);
  const wanted = String(url.searchParams.get("section") || "").trim();
  const section = wanted ? pub.sections.find((item) => item.name === wanted || slugify(item.name) === wanted)?.name : "";
  if (wanted && !section) fail(400, `La sección "${wanted.slice(0, 40)}" no existe. Las secciones están en /api/v1/publication.`);
  const perPage = Math.min(50, Math.max(1, Number(url.searchParams.get("per_page")) || 12));
  const page = Math.min(1000, Math.max(1, Number(url.searchParams.get("page")) || 1));
  const { items, total } = await db.searchArticles(pub.id, { status: "published", section, q: String(url.searchParams.get("q") || "").slice(0, 100), limit: perPage, offset: (page - 1) * perPage });
  const full = url.searchParams.get("full") === "1";
  const list = full ? (await Promise.all(items.map((item) => db.findArticle(pub.id, item.id)))).filter(Boolean).map((article) => apiArticle(article, { pub, origin })) : items.map((article) => apiCard(article, { pub, origin }));
  return { headers: API_CACHE, data: { items: list, total, page, perPage, pages: Math.ceil(total / perPage) } };
});

route("GET", `/api/v1/articles/${ID}`, async ({ req, params }) => {
  const pub = await apiPublicationOr401(req);
  const article = await db.findPublishedArticle(pub.id, params[0]);
  if (!article) fail(404, "No encontré esa nota (o no está publicada).");
  const [extras, opinions] = await Promise.all([db.articleExtras(pub.id, article), db.articleOpinions(article.id)]);
  return { headers: API_CACHE, data: { article: { ...apiArticle(article, { pub, origin: publicOrigin(req), extras }), opinions } } };
});

/** Una foto de una nota importada: si ya se trajo (mismo link), la misma. */
async function importPhoto(publicationId, photo) {
  const sourceRef = `import:${photo.url}`.slice(0, 600);
  const existing = await db.findLibraryPhotoByRef(publicationId, sourceRef);
  if (existing) return existing;
  const file = await remotePhoto(publicationId, photo.url);
  return db.addLibraryPhoto({ publicationId, source: photo.illustrative ? "pixabay" : "upload", sourceRef, name: "", ...file, credit: photo.credit, creditUrl: photo.creditUrl, caption: photo.caption });
}

/**
 * Traer notas de otro sistema (server/import.js): hasta 10 por pedido, con la clave de la publicación. Cada una
 * conserva su id y su dirección; mandarla de nuevo la actualiza. Nunca pisa una nota escrita en RedactIA.
 */
route(
  "POST",
  "/api/v1/import",
  async ({ req, body }) => {
    const pub = await apiPublicationOr401(req);
    const list = Array.isArray(body.articles) ? body.articles : [];
    if (!list.length || list.length > MAX_IMPORT) fail(400, `Mandá entre 1 y ${MAX_IMPORT} notas por pedido.`);
    const results = [];
    for (const input of list) {
      const { article, error } = cleanImport(input, { sections: pub.sections });
      if (error) {
        results.push({ id: input?.id || null, error });
        continue;
      }
      const owner = await db.articleOwner(article.id);
      if (owner && (owner.publicationId !== pub.id || !owner.imported)) {
        results.push({ id: article.id, error: "Ese id ya es de otra nota." });
        continue;
      }
      if (await db.slugTakenByOther(pub.id, article.slug, article.id)) {
        results.push({ id: article.id, error: `La dirección "${article.slug}" ya es de otra nota.` });
        continue;
      }
      const photos = [];
      const failed = [];
      for (const photo of article.photos) {
        try {
          const stored = await importPhoto(pub.id, photo);
          photos.push({ fileId: stored.id, caption: photo.caption, after: photos.length && photo.after > 0 ? photo.after : null, credit: stored.credit, creditUrl: stored.creditUrl, illustrative: stored.illustrative });
        } catch (problem) {
          failed.push(`${photo.url.slice(0, 120)}: ${problem.message}`);
        }
      }
      await db.importArticle(pub.id, { ...article, photos });
      results.push({ id: article.id, slug: article.slug, status: owner ? "updated" : "created", photos: photos.length, ...(failed.length ? { photoErrors: failed } : {}) });
    }
    return { headers: CORS_HEADERS, data: { results } };
  },
  { maxBody: 2_000_000 }
);

// ---------- Opiniones de los lectores (etapa 6) ----------

async function publishedOr404(articleId) {
  const article = await db.findPublishedArticleById(articleId);
  if (!article) fail(404, "Esa nota no está publicada.");
  return article;
}

/** ♥ (va y viene) o "¿Te sirvió?" (sí o no, se puede cambiar), sin cuenta: el lector va anonimizado. */
async function reactTo(req, article, kind, { fromSite = false } = {}) {
  if (!REACTIONS.includes(kind)) fail(400, "Esa opinión no existe.");
  return db.react({ publicationId: article.publicationId, articleId: article.id, kind, visitor: visitorHash(req, await db.appSecret(), { fromSite }) });
}

async function commentOn(req, article, body, { fromSite = false } = {}) {
  const comment = cleanComment(body);
  const visitor = visitorHash(req, await db.appSecret(), { fromSite });
  // A un robot que completó la trampa se le dice que salió bien, para que no insista.
  if (comment.error === "spam") return { ok: true, status: "pending" };
  if (comment.error) fail(400, comment.error);
  if ((await db.recentComments(visitor)) >= MAX_COMMENTS_PER_10_MIN) fail(429, "Mandaste varios comentarios seguidos. Probá en unos minutos.");
  const saved = await db.addComment({ publicationId: article.publicationId, articleId: article.id, ...comment, visitor });
  return { ok: true, status: saved.status };
}

route("POST", `/api/public/articles/${ID}/react`, async ({ req, params, body }) => reactTo(req, await publishedOr404(params[0]), String(body.kind || "")));
route("POST", `/api/public/articles/${ID}/comments`, async ({ req, params, body }) => commentOn(req, await publishedOr404(params[0]), body), { maxBody: 20_000 });

/**
 * Lo mismo desde la web de la publicación, con su clave. Como el pedido llega desde el servidor de la web, la web manda
 * en X-Reader-Id un código propio de cada lector (por ejemplo, de una cookie), que se usa en lugar de su dirección.
 */
async function apiArticleOr404(req, articleId) {
  const pub = await apiPublicationOr401(req);
  const article = await db.findPublishedArticle(pub.id, articleId);
  if (!article) fail(404, "No encontré esa nota (o no está publicada).");
  return article;
}
route("POST", `/api/v1/articles/${ID}/react`, async ({ req, params, body }) => ({ headers: CORS_HEADERS, data: await reactTo(req, await apiArticleOr404(req, params[0]), String(body.kind || ""), { fromSite: true }) }));
route("POST", `/api/v1/articles/${ID}/comments`, async ({ req, params, body }) => ({ headers: CORS_HEADERS, data: await commentOn(req, await apiArticleOr404(req, params[0]), body, { fromSite: true }) }), { maxBody: 20_000 });

/** Para la pestaña Lectores: comentarios para revisar, los últimos revisados y lo que dijeron de cada nota. */
route("GET", `${P}/opinions`, async ({ req, params }) => {
  await deskContext(req, params[0], "publish");
  const [pending, reviewed, stats] = await Promise.all([db.listComments(params[0], { status: "pending" }), db.listComments(params[0], { status: "all", limit: 80 }), db.opinionStats(params[0])]);
  return { pending, reviewed: reviewed.filter((comment) => comment.status !== "pending").slice(0, 30), stats };
});

route("POST", `${P}/comments/${ID}`, async ({ req, params, body }) => {
  const { user } = await deskContext(req, params[0], "publish");
  if (!["approved", "hidden", "pending"].includes(body.status)) fail(400, "Ese estado no existe.");
  if (!(await db.setCommentStatus(params[0], params[1], body.status, user.id))) fail(404, "No encontré ese comentario.");
  return { ok: true };
});

/** La imagen para compartir de una nota publicada: la portada en 1200 × 630. */
route("GET", `/api/public/articles/${ID}/compartir\\.jpg`, async ({ params }) => {
  const article = await db.findPublishedArticleById(params[0]);
  const file = article?.photos?.[0] ? await db.findPublicFile(article.photos[0].fileId) : null;
  if (!file) fail(404, "Esa nota no tiene imagen para compartir.");
  const image = await shareImage(await fileBytes(file));
  return { raw: image, headers: { "content-type": "image/jpeg", "content-length": image.length, "cache-control": "public, max-age=86400, s-maxage=2592000", "x-content-type-options": "nosniff" } };
});

// ---------- Boletín (etapa 6) ----------

/** La dirección del sitio para los links de los emails (en la tarea diaria no hay pedido del que sacarla). */
const siteOrigin = (req = null) =>
  req ? publicOrigin(req) : (process.env.PUBLIC_ORIGIN || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3020")).replace(/\/+$/, "");

const newsletterSettings = async (publicationId) => (await db.getSetting(`newsletter:${publicationId}`)) || { replyTo: "" };

/** Lo que hace falta para armar los emails de una publicación: sus links, sus fotos y a quién responder. */
async function mailKit(pub, origin, campaign = "") {
  const secret = await db.appSecret();
  const { replyTo } = await newsletterSettings(pub.id);
  return {
    secret,
    replyTo,
    link: (article) => `${origin}${articlePath(pub, article)}?utm_source=boletin&utm_medium=email${campaign ? `&utm_campaign=${encodeURIComponent(campaign)}` : ""}`,
    photoUrl: (fileId) => `${origin}/api/public/files/${fileId}`,
    unsubscribe: (email) => newsletterLink(origin, pub.id, "unsubscribe", email, secret),
  };
}

/** Pide la suscripción y manda el email para confirmarla. */
async function subscribe(req, pub, body, source) {
  const email = cleanSubscriberEmail(body.email);
  if (String(body.website || "").trim()) return { ok: true };
  if (!email) fail(400, "Ese email no parece válido. Revisalo.");
  const ip = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "").split(",")[0].trim();
  if (limiter.blocked(`nl:${ip}`)) fail(429, "Pediste varias veces seguidas. Probá en 15 minutos.");
  limiter.fail(`nl:${ip}`);
  const { subscriber, sendConfirm } = await db.askSubscription(pub.id, email, source);
  if (sendConfirm) {
    const origin = siteOrigin(req);
    const kit = await mailKit(pub, origin);
    const sent = await sendEmail({ to: email, fromName: pub.name, replyTo: kit.replyTo, ...buildConfirmEmail({ pub, confirmUrl: newsletterLink(origin, pub.id, "confirm", email, kit.secret) }) });
    if (!sent.ok) console.error("Boletín: no salió la confirmación:", sent.error);
  }
  return { ok: true, status: subscriber.status };
}

route("POST", "/api/public/newsletter/subscribe", async ({ req, body }) => {
  const pub = await db.findPublicationBySlug(String(body.publication || ""));
  if (!pub) fail(404, "No encontré esa publicación.");
  return subscribe(req, pub, body, "pagina");
}, { maxBody: 5_000 });

route("POST", "/api/v1/newsletter/subscribe", async ({ req, body }) => {
  const pub = await apiPublicationOr401(req);
  return { headers: CORS_HEADERS, data: await subscribe(req, pub, body, "web") };
}, { maxBody: 5_000 });

const htmlPage = (status, html) => ({ raw: html, status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });

/** Confirmar o darse de baja desde el link del email (firmado). La baja también llega por POST ("un clic" de Gmail). */
async function newsletterAction(req, url, action) {
  const pub = await db.findPublication(String(url.searchParams.get("p") || ""));
  const email = cleanSubscriberEmail(url.searchParams.get("email"));
  const secret = await db.appSecret();
  if (!pub || !verifyNewsletterToken(pub.id, email, action, url.searchParams.get("t"), secret)) {
    return htmlPage(400, newsletterPage({ pub, title: "El link no es válido", text: "Copiá el link completo del email, o escribinos respondiendo el boletín." }));
  }
  const origin = siteOrigin(req);
  if (action === "unsubscribe") {
    await db.setSubscriberStatus(pub.id, email, "unsubscribed");
    return htmlPage(200, newsletterPage({ pub, title: "Listo, no te va a llegar más", text: `Te diste de baja del boletín de ${pub.name}. Si fue sin querer, te podés volver a suscribir desde la página.` }));
  }
  const before = await db.setSubscriberStatus(pub.id, email, "active");
  if (before === null) return htmlPage(404, newsletterPage({ pub, title: "No encontramos ese pedido", text: "Volvé a suscribirte desde la página." }));
  const kit = await mailKit(pub, origin, "bienvenida");
  const latest = await db.newsletterArticles(pub.id, { limit: 3 });
  if (before !== "active") {
    const sent = await sendEmail({ to: email, fromName: pub.name, replyTo: kit.replyTo, ...buildWelcomeEmail({ pub, articles: latest, link: kit.link, photoUrl: kit.photoUrl, unsubscribeUrl: kit.unsubscribe(email) }) });
    if (!sent.ok) console.error("Boletín: no salió la bienvenida:", sent.error);
  }
  return htmlPage(200, newsletterPage({ pub, title: "¡Listo, ya estás suscripto!", text: `Te van a llegar las notas nuevas de ${pub.name}. Te mandamos un email de bienvenida.`, articles: latest, link: (article) => articlePath(pub, article) }));
}

route("GET", "/api/public/newsletter/confirm", async ({ req, url }) => newsletterAction(req, url, "confirm"));
route("GET", "/api/public/newsletter/unsubscribe", async ({ req, url }) => newsletterAction(req, url, "unsubscribe"));
route("POST", "/api/public/newsletter/unsubscribe", async ({ req, url }) => newsletterAction(req, url, "unsubscribe"), { rawBody: true });

/**
 * Manda una tanda del boletín a quienes todavía no lo recibieron, sin pasar el límite diario de la cuenta de email.
 * Cuando no queda nadie, el boletín queda como mandado.
 */
async function sendIssueBatch(pub, issue, origin) {
  const [recipients, delivered, sentToday] = await Promise.all([db.activeSubscribers(pub.id), db.deliveredEmails(issue.id), db.emailsLastDay()]);
  const pending = recipients.filter((email) => !delivered.has(email));
  const room = Math.max(0, newsletterDailyLimit() - sentToday);
  const articles = await db.newsletterArticles(pub.id, { ids: issue.articleIds });
  const kit = await mailKit(pub, origin, String(issue.createdAt instanceof Date ? issue.createdAt.toISOString() : issue.createdAt).slice(0, 10));
  let sent = 0;
  let failed = 0;
  for (const email of pending.slice(0, room)) {
    const result = await sendEmail({ to: email, fromName: pub.name, replyTo: kit.replyTo, ...buildNewsletterEmail({ pub, subject: issue.subject, intro: issue.intro, articles, link: kit.link, photoUrl: kit.photoUrl, unsubscribeUrl: kit.unsubscribe(email) }) });
    await db.recordDelivery(issue.id, email, result.ok ? "" : result.error || "no salió");
    if (result.ok) sent += 1;
    else failed += 1;
  }
  const remaining = Math.max(0, pending.length - sent - failed);
  if (!remaining) await db.markIssueSent(issue.id);
  return { sent, failed, remaining, limitReached: remaining > 0 };
}

/** Lo que se va a mandar: asunto, entrada y notas (publicadas, hasta 10). */
async function issueDraft(pub, body) {
  const ids = (Array.isArray(body.articleIds) ? body.articleIds : []).slice(0, MAX_ISSUE_NOTES);
  const articles = await db.newsletterArticles(pub.id, { ids });
  if (!articles.length) fail(400, "Elegí al menos una nota publicada.");
  const subject = String(body.subject || "").replace(/\s+/g, " ").trim().slice(0, 150) || defaultSubject(pub, articles);
  const intro = String(body.intro || "").replace(/\r/g, "").trim().slice(0, 3000);
  return { articles, subject, intro };
}

route("GET", `${P}/newsletter`, async ({ req, params }) => {
  const { role } = await deskContext(req, params[0], "publish");
  const pub = await db.findPublication(params[0]);
  const [counts, subscribers, issues, settings, sentToday] = await Promise.all([db.subscriberCounts(pub.id), db.listSubscribers(pub.id), db.listIssues(pub.id), newsletterSettings(pub.id), db.emailsLastDay()]);
  const lastSent = issues.find((issue) => issue.status === "sent");
  // Para armar el próximo: lo publicado desde el último boletín (o en los últimos 14 días).
  const since = lastSent?.createdAt || new Date(Date.now() - NEWSLETTER_EVERY_DAYS * 86400000);
  const candidates = await db.newsletterArticles(pub.id, { since, limit: MAX_ISSUE_NOTES });
  const recent = candidates.length ? [] : await db.newsletterArticles(pub.id, { limit: MAX_ISSUE_NOTES });
  return {
    counts,
    subscribers,
    issues,
    candidates: candidates.length ? candidates : recent,
    sinceLast: Boolean(candidates.length),
    replyTo: settings.replyTo || "",
    canConfigure: can(role, "configure"),
    emailReady: emailReady(),
    emailMissing: emailMissing(),
    dailyLimit: newsletterDailyLimit(),
    sentToday,
    aiEnabled: Boolean(aiConfig()),
    subscribeUrl: `${publicOrigin(req)}/s/${pub.slug}#boletin`,
  };
});

route("PUT", `${P}/newsletter/settings`, async ({ req, params, body }) => {
  await deskContext(req, params[0], "configure");
  const replyTo = String(body.replyTo || "").trim() ? cleanSubscriberEmail(body.replyTo) : "";
  if (String(body.replyTo || "").trim() && !replyTo) fail(400, "Ese email no parece válido.");
  await db.setSetting(`newsletter:${params[0]}`, { replyTo });
  return { replyTo };
});

route("POST", `${P}/newsletter/intro`, async ({ req, params, body }) => {
  await deskContext(req, params[0], "publish");
  const pub = await db.findPublication(params[0]);
  const { articles } = await issueDraft(pub, body);
  const result = await runAi(params[0], (config) => draftIntro({ ...config, publication: pub, articles }));
  return { intro: result.intro, subject: result.subject };
});

route("POST", `${P}/newsletter/test`, async ({ req, params, body }) => {
  const { user } = await deskContext(req, params[0], "publish");
  if (!emailReady()) fail(503, emailMissing());
  const pub = await db.findPublication(params[0]);
  const { articles, subject, intro } = await issueDraft(pub, body);
  const kit = await mailKit(pub, siteOrigin(req), "prueba");
  const sent = await sendEmail({ to: user.email, fromName: pub.name, replyTo: kit.replyTo, ...buildNewsletterEmail({ pub, subject: `[Prueba] ${subject}`, intro, articles, link: kit.link, photoUrl: kit.photoUrl, unsubscribeUrl: kit.unsubscribe(user.email) }) });
  if (!sent.ok) fail(502, `No salió la prueba: ${sent.error}`);
  return { to: user.email };
});

route("POST", `${P}/newsletter/send`, async ({ req, params, body }) => {
  const { user } = await deskContext(req, params[0], "publish");
  if (!emailReady()) fail(503, emailMissing());
  const pub = await db.findPublication(params[0]);
  if ((await db.listIssues(pub.id, { limit: 5 })).some((issue) => issue.status === "sending")) fail(409, "Hay un boletín a medio mandar: seguí ese primero.");
  const { articles, subject, intro } = await issueDraft(pub, body);
  const recipients = (await db.activeSubscribers(pub.id)).length;
  if (!recipients) fail(400, "Todavía no hay suscriptos que hayan confirmado.");
  const issue = await db.createIssue({ publicationId: pub.id, subject, intro, articleIds: articles.map((article) => article.id), recipients, createdBy: user.id });
  const batch = await sendIssueBatch(pub, issue, siteOrigin(req));
  return { issue: await db.findIssue(pub.id, issue.id), batch };
});

route("POST", `${P}/newsletter/issues/${ID}/continue`, async ({ req, params }) => {
  await deskContext(req, params[0], "publish");
  if (!emailReady()) fail(503, emailMissing());
  const pub = await db.findPublication(params[0]);
  const issue = await db.findIssue(pub.id, params[1]);
  if (!issue) fail(404, "No encontré ese boletín.");
  if (issue.status === "sent") fail(409, "Ese boletín ya salió entero.");
  const batch = await sendIssueBatch(pub, issue, siteOrigin(req));
  return { issue: await db.findIssue(pub.id, issue.id), batch };
});

/** Dar de baja a alguien desde el panel (por ejemplo, si lo pidió por WhatsApp). */
route("POST", `${P}/newsletter/unsubscribe`, async ({ req, params, body }) => {
  await deskContext(req, params[0], "publish");
  const email = cleanSubscriberEmail(body.email);
  if (!email) fail(400, "Ese email no parece válido.");
  await db.setSubscriberStatus(params[0], email, "unsubscribed");
  return { ok: true };
});

/**
 * La tarea diaria (vercel.json, crons): sigue mandando los boletines que quedaron a medio mandar por el límite diario.
 * Vercel la llama con "Authorization: Bearer CRON_SECRET".
 */
function requireCron(req) {
  const secret = process.env.CRON_SECRET || "";
  const given = String(req.headers.authorization || "");
  const expected = `Bearer ${secret}`;
  if (!secret || given.length !== expected.length || !timingSafeEqual(Buffer.from(given), Buffer.from(expected))) fail(401, "No autorizado.");
}

/** Lo que falta de los boletines a medio mandar. */
async function newsletterCron() {
  if (!emailReady()) return { skipped: emailMissing() };
  const results = [];
  for (const row of await db.sendingIssues()) {
    const pub = await db.findPublication(row.publication_id);
    const issue = await db.findIssue(row.publication_id, row.id);
    if (pub && issue) results.push({ issue: issue.id, ...(await sendIssueBatch(pub, issue, siteOrigin())) });
  }
  return { results };
}

/** Pasa a Cloudinary, de a tandas, las fotos que quedaron en la base (las de antes de configurarlo). */
export async function movePhotosToStorage(limit = 40) {
  if (!cloudinaryConfig()) return { skipped: "Falta CLOUDINARY_URL." };
  let moved = 0;
  const errors = [];
  for (const file of await db.filesToMove(limit)) {
    try {
      await db.setFileStorage(file.id, await uploadPhoto({ publicationId: file.publication_id, data: file.data, mime: file.mime }));
      moved += 1;
    } catch (error) {
      errors.push(error.message);
    }
  }
  return { moved, left: await db.countFilesToMove(), errors: errors.slice(0, 3) };
}

/** La tarea diaria de Vercel (vercel.json): los boletines a medio mandar y las fotos que faltan pasar a Cloudinary. */
route("GET", "/api/cron/daily", async ({ req }) => {
  requireCron(req);
  return { newsletter: await newsletterCron(), photos: await movePhotosToStorage() };
});

route("GET", "/api/cron/newsletter", async ({ req }) => {
  requireCron(req);
  return newsletterCron();
});

/** Las fotos de las notas publicadas, para la página pública (sin sesión). Las demás no se pueden ver así. */
route("GET", `/api/public/files/${ID}`, async ({ params }) => {
  const file = await db.findPublicFile(params[0]);
  if (!file) fail(404, "No encontré esa foto.");
  if (!file.data && file.storageUrl) return { raw: "", status: 302, headers: { location: file.storageUrl, "cache-control": "public, max-age=86400, s-maxage=86400" } };
  return { raw: file.data, headers: { "content-type": file.mime, "content-length": file.data.length, "cache-control": "public, max-age=86400", "x-content-type-options": "nosniff" } };
});

route("GET", `/api/files/${ID}`, async ({ req, params }) => {
  const user = await requireUser(req);
  const file = await db.findFile(params[0]);
  if (!file || !(await db.roleIn(user, file.publication_id))) fail(404, "No encontré ese archivo.");
  if (!file.data && file.storageUrl) return { raw: "", status: 302, headers: { location: file.storageUrl, "cache-control": "private, max-age=86400" } };
  return {
    raw: file.data,
    headers: {
      "content-type": file.mime,
      "content-length": file.data.length,
      "cache-control": "private, max-age=86400",
      "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(file.name || "archivo")}`,
      "x-content-type-options": "nosniff",
    },
  };
});

export async function handleRequest(req, res) {
  const url = new URL(req.url || "/", "http://localhost");
  const method = req.method || "GET";
  if (url.pathname === "/__panel" && (method === "GET" || method === "HEAD")) {
    const page = await panelPage();
    res.writeHead(page.status, page.headers);
    return res.end(method === "HEAD" ? "" : page.raw);
  }
  if (url.pathname.startsWith("/s/") && method === "GET") {
    try {
      await db.ensureSchema();
      await handleSite(req, res, url);
    } catch (error) {
      console.error(`[GET ${url.pathname}]`, error);
      res.writeHead(500, { "content-type": "text/html; charset=utf-8" });
      res.end("<!DOCTYPE html><title>Error</title><p>Algo falló de nuestro lado. Probá de nuevo.</p>");
    }
    return;
  }
  const matches = routes.filter((item) => item.pattern.test(url.pathname));
  // La API para los sitios se puede pedir desde el navegador de cualquier sitio (también sus errores).
  const cors = url.pathname.startsWith("/api/v1/") ? CORS_HEADERS : {};
  if (!matches.length) return send(res, 404, { error: "No existe esa dirección." }, cors);
  const found = matches.find((item) => item.method === method);
  if (!found) return send(res, 405, { error: "Método no permitido." }, cors);
  try {
    if (url.pathname !== "/api/health") await db.ensureSchema();
    const body = ["POST", "PUT", "PATCH"].includes(method) && !found.rawBody ? await readBody(req, found.maxBody) : {};
    const params = url.pathname.match(found.pattern).slice(1);
    const result = await found.handler({ req, res, url, body, params });
    if (result?.raw !== undefined) {
      res.writeHead(result.status || 200, result.headers);
      return res.end(result.raw);
    }
    if (result?.data && result.headers) return send(res, 200, result.data, result.headers);
    send(res, 200, result);
  } catch (error) {
    if (error instanceof HttpError) return send(res, error.status, { error: error.message }, cors);
    console.error(`[${method} ${url.pathname}]`, error);
    send(res, 500, { error: "Algo falló de nuestro lado. Probá de nuevo." });
  }
}
