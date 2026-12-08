/**
 * La base de RedactIA (Postgres). En local vive en su propio esquema (DATABASE_SCHEMA) dentro de una base que ya
 * existe; en producción, en su proyecto de Supabase. Las tablas se crean solas al arrancar (`ensureSchema`).
 */
import pg from "pg";
import { DEFAULT_SECTIONS } from "./publications.js";

let pool = null;
let ready = null;

const IDENT = /^[a-z_][a-z0-9_]{0,40}$/;

export function schemaName(env = process.env) {
  const name = String(env.DATABASE_SCHEMA || "").trim();
  if (name && !IDENT.test(name)) throw new Error("DATABASE_SCHEMA solo puede tener letras minúsculas, números y _.");
  return name;
}

/** La conexión. `options` sirve para las pruebas (otra base u otro esquema). */
export function getPool({ url = process.env.DATABASE_URL, schema = schemaName() } = {}) {
  if (pool) return pool;
  if (!url) throw new Error("Falta DATABASE_URL.");
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
  pool = new pg.Pool({
    connectionString: url,
    max: Number(process.env.DATABASE_POOL_MAX) || (local ? 5 : 3),
    ssl: local ? false : { rejectUnauthorized: false },
    // El esquema propio (en local) se fija al conectar: todas las consultas lo usan sin nombrarlo.
    ...(schema ? { options: `-c search_path=${schema},public` } : {}),
  });
  pool.schema = schema;
  return pool;
}

export async function closePool() {
  if (pool) await pool.end();
  pool = null;
  ready = null;
}

export const query = (text, params) => getPool().query(text, params);

/** Crea el esquema y las tablas si faltan. Se llama una vez por proceso. */
export function ensureSchema() {
  ready ||= createTables().catch((error) => {
    ready = null;
    throw error;
  });
  return ready;
}

async function createTables() {
  const db = getPool();
  if (db.schema) await db.query(`create schema if not exists ${db.schema}`);
  await db.query(`
    create table if not exists publications (
      id uuid primary key default gen_random_uuid(),
      slug text not null unique,
      name text not null,
      domain text not null default '',
      language text not null default 'es-AR',
      voice text not null default '',
      audience text not null default '',
      zone text not null default '',
      style_rules text not null default '',
      sections jsonb not null default '[]'::jsonb,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )
  `);
  await db.query(`
    create table if not exists users (
      id uuid primary key default gen_random_uuid(),
      email text not null unique,
      name text not null default '',
      password_hash text not null,
      is_superadmin boolean not null default false,
      created_at timestamptz not null default now(),
      last_login_at timestamptz
    )
  `);
  await db.query(`
    create table if not exists memberships (
      publication_id uuid not null references publications(id) on delete cascade,
      user_id uuid not null references users(id) on delete cascade,
      role text not null check (role in ('redactor', 'editor', 'admin')),
      created_at timestamptz not null default now(),
      primary key (publication_id, user_id)
    )
  `);
  await db.query("create index if not exists idx_memberships_user on memberships(user_id)");
  await db.query(`
    create table if not exists sessions (
      token_hash text primary key,
      user_id uuid not null references users(id) on delete cascade,
      created_at timestamptz not null default now(),
      expires_at timestamptz not null
    )
  `);
  await db.query("create index if not exists idx_sessions_user on sessions(user_id)");
  await db.query(`
    create table if not exists invitations (
      token_hash text primary key,
      publication_id uuid not null references publications(id) on delete cascade,
      email text not null,
      role text not null check (role in ('redactor', 'editor', 'admin')),
      invited_by uuid references users(id) on delete set null,
      created_at timestamptz not null default now(),
      expires_at timestamptz not null,
      accepted_at timestamptz
    )
  `);
  await db.query("create index if not exists idx_invitations_publication on invitations(publication_id, created_at desc)");
}

// ---------- Publicaciones ----------

const PUBLICATION_COLUMNS = "id::text, slug, name, domain, language, voice, audience, zone, style_rules, sections, created_at, updated_at";

const toPublication = (row) =>
  row && {
    id: row.id,
    slug: row.slug,
    name: row.name,
    domain: row.domain,
    language: row.language,
    voice: row.voice,
    audience: row.audience,
    zone: row.zone,
    styleRules: row.style_rules,
    sections: Array.isArray(row.sections) && row.sections.length ? row.sections : DEFAULT_SECTIONS,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };

export async function listPublications() {
  const { rows } = await query(`select ${PUBLICATION_COLUMNS} from publications order by name`);
  return rows.map(toPublication);
}

export async function findPublication(id) {
  if (!isUuid(id)) return null;
  const { rows } = await query(`select ${PUBLICATION_COLUMNS} from publications where id = $1`, [id]);
  return toPublication(rows[0]);
}

export async function slugTaken(slug, exceptId = null) {
  const { rows } = await query("select 1 from publications where slug = $1 and ($2::uuid is null or id <> $2::uuid)", [slug, exceptId]);
  return rows.length > 0;
}

export async function createPublication(pub) {
  const { rows } = await query(
    `insert into publications (slug, name, domain, language, voice, audience, zone, style_rules, sections)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb) returning ${PUBLICATION_COLUMNS}`,
    [pub.slug, pub.name, pub.domain, pub.language, pub.voice, pub.audience, pub.zone, pub.styleRules, JSON.stringify(pub.sections)]
  );
  return toPublication(rows[0]);
}

export async function updatePublication(id, pub) {
  const { rows } = await query(
    `update publications set slug = $2, name = $3, domain = $4, language = $5, voice = $6, audience = $7, zone = $8,
       style_rules = $9, sections = $10::jsonb, updated_at = now()
     where id = $1 returning ${PUBLICATION_COLUMNS}`,
    [id, pub.slug, pub.name, pub.domain, pub.language, pub.voice, pub.audience, pub.zone, pub.styleRules, JSON.stringify(pub.sections)]
  );
  return toPublication(rows[0]);
}

export async function deletePublication(id) {
  await query("delete from publications where id = $1", [id]);
}

// ---------- Usuarios y sesiones ----------

const USER_COLUMNS = "id::text, email, name, password_hash, is_superadmin, created_at, last_login_at";

const toUser = (row) =>
  row && { id: row.id, email: row.email, name: row.name, passwordHash: row.password_hash, isSuperadmin: row.is_superadmin, createdAt: row.created_at, lastLoginAt: row.last_login_at };

export async function findUserByEmail(email) {
  const { rows } = await query(`select ${USER_COLUMNS} from users where email = $1`, [email]);
  return toUser(rows[0]);
}

export async function createUser({ email, name, passwordHash, isSuperadmin = false }) {
  const { rows } = await query(
    `insert into users (email, name, password_hash, is_superadmin) values ($1, $2, $3, $4) returning ${USER_COLUMNS}`,
    [email, name, passwordHash, isSuperadmin]
  );
  return toUser(rows[0]);
}

export async function setUserPassword(id, passwordHash) {
  await query("update users set password_hash = $2 where id = $1", [id, passwordHash]);
}

export async function setSuperadmin(id, on) {
  await query("update users set is_superadmin = $2 where id = $1", [id, Boolean(on)]);
}

export async function touchLogin(id) {
  await query("update users set last_login_at = now() where id = $1", [id]);
}

export async function createSession(userId, tokenHash, days) {
  await query("insert into sessions (token_hash, user_id, expires_at) values ($1, $2, now() + make_interval(days => $3))", [tokenHash, userId, days]);
  // De paso, se borran las sesiones vencidas de esa persona.
  await query("delete from sessions where user_id = $1 and expires_at < now()", [userId]);
}

/** La persona de una sesión vigente, o null. */
export async function userForSession(tokenHash) {
  if (!tokenHash) return null;
  const { rows } = await query(
    `select ${USER_COLUMNS.split(", ").map((col) => `u.${col}`).join(", ")}
       from sessions s join users u on u.id = s.user_id
      where s.token_hash = $1 and s.expires_at > now()`,
    [tokenHash]
  );
  return toUser(rows[0]);
}

export async function deleteSession(tokenHash) {
  await query("delete from sessions where token_hash = $1", [tokenHash]);
}

// ---------- Equipo ----------

/** Las publicaciones de una persona con su rol. Un superadmin ve todas como administrador. */
export async function publicationsForUser(user) {
  if (user.isSuperadmin) return (await listPublications()).map((pub) => ({ ...pub, role: "admin" }));
  const { rows } = await query(
    `select ${PUBLICATION_COLUMNS.split(", ").map((col) => (col.startsWith("id::") ? "p.id::text" : `p.${col}`)).join(", ")}, m.role
       from memberships m join publications p on p.id = m.publication_id
      where m.user_id = $1 order by p.name`,
    [user.id]
  );
  return rows.map((row) => ({ ...toPublication(row), role: row.role }));
}

/** El rol de una persona en una publicación ("admin" si es superadmin), o null si no es de ahí. */
export async function roleIn(user, publicationId) {
  if (!user || !isUuid(publicationId)) return null;
  if (user.isSuperadmin) return (await findPublication(publicationId)) ? "admin" : null;
  const { rows } = await query("select role from memberships where publication_id = $1 and user_id = $2", [publicationId, user.id]);
  return rows[0]?.role || null;
}

export async function listTeam(publicationId) {
  const { rows } = await query(
    `select u.id::text, u.email, u.name, m.role, m.created_at, u.last_login_at
       from memberships m join users u on u.id = m.user_id
      where m.publication_id = $1 order by u.name, u.email`,
    [publicationId]
  );
  return rows.map((row) => ({ id: row.id, email: row.email, name: row.name, role: row.role, since: row.created_at, lastLoginAt: row.last_login_at }));
}

export async function setMembership(publicationId, userId, role) {
  await query(
    `insert into memberships (publication_id, user_id, role) values ($1, $2, $3)
     on conflict (publication_id, user_id) do update set role = excluded.role`,
    [publicationId, userId, role]
  );
}

export async function removeMembership(publicationId, userId) {
  await query("delete from memberships where publication_id = $1 and user_id = $2", [publicationId, userId]);
}

export async function countAdmins(publicationId) {
  const { rows } = await query("select count(*)::int as n from memberships where publication_id = $1 and role = 'admin'", [publicationId]);
  return rows[0].n;
}

// ---------- Invitaciones ----------

export async function createInvitation({ tokenHash, publicationId, email, role, invitedBy, days }) {
  // Una invitación nueva al mismo email reemplaza a la anterior sin usar.
  await query("delete from invitations where publication_id = $1 and email = $2 and accepted_at is null", [publicationId, email]);
  await query(
    `insert into invitations (token_hash, publication_id, email, role, invited_by, expires_at)
     values ($1, $2, $3, $4, $5, now() + make_interval(days => $6))`,
    [tokenHash, publicationId, email, role, invitedBy, days]
  );
}

export async function listPendingInvitations(publicationId) {
  const { rows } = await query(
    `select email, role, created_at, expires_at from invitations
      where publication_id = $1 and accepted_at is null and expires_at > now() order by created_at desc`,
    [publicationId]
  );
  return rows.map((row) => ({ email: row.email, role: row.role, createdAt: row.created_at, expiresAt: row.expires_at }));
}

export async function cancelInvitation(publicationId, email) {
  await query("delete from invitations where publication_id = $1 and email = $2 and accepted_at is null", [publicationId, email]);
}

/** Una invitación vigente y sin usar, con el nombre de la publicación, o null. */
export async function findInvitation(tokenHash) {
  const { rows } = await query(
    `select i.token_hash, i.publication_id::text, i.email, i.role, p.name as publication_name,
            exists (select 1 from users u where u.email = i.email) as has_account
       from invitations i join publications p on p.id = i.publication_id
      where i.token_hash = $1 and i.accepted_at is null and i.expires_at > now()`,
    [tokenHash]
  );
  const row = rows[0];
  return row && { tokenHash: row.token_hash, publicationId: row.publication_id, email: row.email, role: row.role, publicationName: row.publication_name, hasAccount: row.has_account };
}

export async function markInvitationAccepted(tokenHash) {
  await query("update invitations set accepted_at = now() where token_hash = $1", [tokenHash]);
}

export const isUuid = (value) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ""));
