/**
 * La base de RedactIA (Postgres). En local vive en su propio esquema (DATABASE_SCHEMA) dentro de una base que ya
 * existe; en producción, en su proyecto de Supabase. Las tablas se crean solas al arrancar (`ensureSchema`).
 */
import pg from "pg";
import { DEFAULT_SECTIONS, stockByDefault } from "./publications.js";

let pool = null;
let ready = null;

const IDENT = /^[a-z_][a-z0-9_]{0,40}$/;

export function schemaName(env = process.env) {
  const name = String(env.DATABASE_SCHEMA || "").trim();
  if (name && !IDENT.test(name)) throw new Error("DATABASE_SCHEMA solo puede tener letras minúsculas, números y _.");
  return name;
}

/** La conexión. `options` sirve para las pruebas (otra base u otro esquema). */
export function getPool(settings = {}) {
  if (pool) return pool;
  // POSTGRES_URL es la que crea la integración de Supabase en Vercel (el pooler, puerto 6543).
  const connectionString = settings.url || process.env.DATABASE_URL || process.env.POSTGRES_URL;
  const schema = settings.schema ?? schemaName();
  if (!connectionString) throw new Error("Falta DATABASE_URL.");
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(connectionString);
  pool = new pg.Pool({
    connectionString,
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
  await createDeskTables(db);
}

/**
 * La redacción (etapa 1): el material que llega, sus archivos, las notas y lo que gasta la IA por publicación y mes.
 * Los archivos van en la base por ahora (hasta 3 MB cada uno); cuando pesen, se pasan a un almacenamiento aparte.
 */
async function createDeskTables(db) {
  await db.query(`
    create table if not exists materials (
      id uuid primary key default gen_random_uuid(),
      publication_id uuid not null references publications(id) on delete cascade,
      text text not null default '',
      links jsonb not null default '[]'::jsonb,
      status text not null default 'new' check (status in ('new', 'used', 'discarded')),
      created_by uuid references users(id) on delete set null,
      created_at timestamptz not null default now()
    )
  `);
  await db.query("create index if not exists idx_materials_publication on materials(publication_id, status, created_at desc)");
  await db.query(`
    create table if not exists material_files (
      id uuid primary key default gen_random_uuid(),
      material_id uuid not null references materials(id) on delete cascade,
      publication_id uuid not null references publications(id) on delete cascade,
      name text not null default '',
      mime text not null,
      size integer not null,
      width integer,
      height integer,
      data bytea not null,
      created_at timestamptz not null default now()
    )
  `);
  await db.query("create index if not exists idx_material_files_material on material_files(material_id, created_at)");
  // La biblioteca de fotos (etapa 3a): las de banco y las subidas sueltas no tienen material. `source`: material,
  // upload o pixabay; `source_ref` ("pixabay:123") evita bajar dos veces la misma; `credit` es "Ana en Pixabay".
  await db.query(`
    alter table material_files alter column material_id drop not null;
    alter table material_files add column if not exists source text not null default 'material';
    alter table material_files add column if not exists source_ref text not null default '';
    alter table material_files add column if not exists credit text not null default '';
    alter table material_files add column if not exists credit_url text not null default '';
    alter table material_files add column if not exists caption text not null default ''
  `);
  await db.query("create index if not exists idx_material_files_library on material_files(publication_id, created_at desc)");
  await db.query(`
    create table if not exists articles (
      id uuid primary key default gen_random_uuid(),
      publication_id uuid not null references publications(id) on delete cascade,
      material_id uuid references materials(id) on delete set null,
      status text not null default 'draft' check (status in ('draft', 'review', 'published', 'discarded')),
      format text not null default 'noticia',
      section text not null default '',
      kicker text not null default '',
      title text not null default '',
      title_options jsonb not null default '[]'::jsonb,
      summary text not null default '',
      body text not null default '',
      photos jsonb not null default '[]'::jsonb,
      to_confirm jsonb not null default '[]'::jsonb,
      sources jsonb not null default '[]'::jsonb,
      ai jsonb,
      author_id uuid references users(id) on delete set null,
      reviewer_id uuid references users(id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      published_at timestamptz
    )
  `);
  await db.query("create index if not exists idx_articles_publication on articles(publication_id, status, updated_at desc)");
  await db.query(`
    create table if not exists ai_usage (
      publication_id uuid not null references publications(id) on delete cascade,
      month text not null,
      requests integer not null default 0,
      cost_usd numeric(10, 4) not null default 0,
      primary key (publication_id, month)
    )
  `);
  // Etapa 3b: la frase destacada y cuándo se cambió el contenido (para "Actualizada el").
  await db.query(`
    alter table articles add column if not exists highlight text not null default '';
    alter table articles add column if not exists edited_at timestamptz
  `);
  await db.query(`
    create table if not exists api_keys (
      id uuid primary key default gen_random_uuid(),
      publication_id uuid not null references publications(id) on delete cascade,
      name text not null default '',
      prefix text not null,
      key_hash text not null unique,
      created_by uuid references users(id) on delete set null,
      created_at timestamptz not null default now(),
      last_used_at timestamptz,
      revoked_at timestamptz
    )
  `);
  await db.query("create index if not exists idx_articles_published on articles(publication_id, section, published_at desc) where status = 'published'");
  // Etapa 5: temas propuestos por la IA.
  await db.query(`
    create table if not exists topics (
      id uuid primary key default gen_random_uuid(),
      publication_id uuid not null references publications(id) on delete cascade,
      title text not null,
      why text not null default '',
      kind text not null default 'actualidad',
      event_date date,
      section text not null default '',
      sources jsonb not null default '[]'::jsonb,
      status text not null default 'new' check (status in ('new', 'used', 'discarded')),
      article_id uuid references articles(id) on delete set null,
      created_by uuid references users(id) on delete set null,
      created_at timestamptz not null default now()
    )
  `);
  await db.query("create index if not exists idx_topics_publication on topics(publication_id, status, created_at desc)");
  await db.query("alter table topics add column if not exists batch_at timestamptz not null default now(), add column if not exists rank integer not null default 0");
  // Etapa 6: un secreto propio del servidor (firmas de links), y las opiniones de los lectores.
  await db.query("create table if not exists settings (key text primary key, value text not null, updated_at timestamptz not null default now())");
  await db.query("alter table articles add column if not exists social jsonb");
  // Etapa 7: la red. Una publicación en la red ve las notas de las demás y escribe su versión.
  await db.query("alter table publications add column if not exists in_network boolean not null default false");
  // Etapa 7: la dirección fija de cada nota (la que usa el sitio: /blog/{slug}) y el formato de entrada de la publicación.
  await db.query(`
    alter table articles add column if not exists slug text not null default '';
    alter table publications add column if not exists default_format text not null default ''
  `);
  await db.query("create unique index if not exists idx_articles_slug on articles(publication_id, slug) where slug <> ''");
  // Las fotos en Cloudinary (server/storage.js): sin los bytes en la base, con su dirección y su nombre allá.
  await db.query(`
    alter table material_files alter column data drop not null;
    alter table material_files add column if not exists storage_url text not null default '';
    alter table material_files add column if not exists storage_id text not null default ''
  `);
  // Vender RedactIA: "me olvidé la contraseña", los sitios que pueden abrir el panel adentro y el tope mensual de IA.
  await db.query(`
    create table if not exists password_resets (
      token_hash text primary key,
      user_id uuid not null references users(id) on delete cascade,
      expires_at timestamptz not null,
      used_at timestamptz,
      created_at timestamptz not null default now()
    );
    alter table publications add column if not exists embed_origins jsonb not null default '[]'::jsonb;
    alter table publications add column if not exists ai_limit_usd numeric(10, 2) not null default 0
  `);
  // El aviso al sitio cuando cambia una nota publicada (server/webhook.js): la dirección y el secreto de la firma.
  await db.query(`
    alter table publications add column if not exists webhook_url text not null default '';
    alter table publications add column if not exists webhook_secret text not null default ''
  `);
  // Boletín (etapa 6).
  await db.query(`
    create table if not exists subscribers (
      id uuid primary key default gen_random_uuid(),
      publication_id uuid not null references publications(id) on delete cascade,
      email text not null,
      status text not null default 'pending' check (status in ('pending', 'active', 'unsubscribed')),
      source text not null default '',
      created_at timestamptz not null default now(),
      asked_at timestamptz not null default now(),
      confirmed_at timestamptz,
      unsubscribed_at timestamptz,
      unique (publication_id, email)
    )
  `);
  await db.query(`
    create table if not exists newsletter_issues (
      id uuid primary key default gen_random_uuid(),
      publication_id uuid not null references publications(id) on delete cascade,
      subject text not null,
      intro text not null default '',
      article_ids jsonb not null default '[]'::jsonb,
      status text not null default 'sending' check (status in ('sending', 'sent')),
      recipients integer not null default 0,
      created_by uuid references users(id) on delete set null,
      created_at timestamptz not null default now(),
      sent_at timestamptz
    )
  `);
  await db.query(`
    create table if not exists newsletter_deliveries (
      issue_id uuid not null references newsletter_issues(id) on delete cascade,
      email text not null,
      error text not null default '',
      sent_at timestamptz not null default now(),
      primary key (issue_id, email)
    )
  `);
  await db.query(`
    create table if not exists reactions (
      article_id uuid not null references articles(id) on delete cascade,
      publication_id uuid not null references publications(id) on delete cascade,
      slot text not null check (slot in ('like', 'useful')),
      kind text not null check (kind in ('like', 'yes', 'no')),
      visitor text not null,
      created_at timestamptz not null default now(),
      primary key (article_id, slot, visitor)
    )
  `);
  await db.query(`
    create table if not exists comments (
      id uuid primary key default gen_random_uuid(),
      publication_id uuid not null references publications(id) on delete cascade,
      article_id uuid not null references articles(id) on delete cascade,
      name text not null default '',
      text text not null,
      status text not null default 'pending' check (status in ('pending', 'approved', 'hidden')),
      visitor text not null default '',
      reviewed_by uuid references users(id) on delete set null,
      created_at timestamptz not null default now()
    )
  `);
  await db.query("create index if not exists idx_comments_publication on comments(publication_id, status, created_at desc)");
  await db.query("create index if not exists idx_comments_article on comments(article_id, status, created_at)");
}

// ---------- Publicaciones ----------

const PUBLICATION_COLUMNS = "id::text, slug, name, domain, language, voice, audience, zone, style_rules, sections, in_network, default_format, embed_origins, ai_limit_usd::float as ai_limit_usd, webhook_url, created_at, updated_at";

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
    inNetwork: Boolean(row.in_network),
    defaultFormat: row.default_format || "",
    embedOrigins: Array.isArray(row.embed_origins) ? row.embed_origins : [],
    aiLimitUsd: Number(row.ai_limit_usd) || 0,
    // El sitio que se conectó con una clave (registró su aviso): también puede abrir el panel adentro.
    connectedOrigin: row.webhook_url ? new URL(row.webhook_url).origin : "",
    sections: Array.isArray(row.sections) && row.sections.length ? row.sections.map((section) => ({ ...section, stockPhotos: typeof section.stockPhotos === "boolean" ? section.stockPhotos : stockByDefault(section.name) })) : DEFAULT_SECTIONS,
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
    `insert into publications (slug, name, domain, language, voice, audience, zone, style_rules, sections, in_network, default_format)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11) returning ${PUBLICATION_COLUMNS}`,
    [pub.slug, pub.name, pub.domain, pub.language, pub.voice, pub.audience, pub.zone, pub.styleRules, JSON.stringify(pub.sections), Boolean(pub.inNetwork), pub.defaultFormat || ""]
  );
  return toPublication(rows[0]);
}

export async function updatePublication(id, pub) {
  const { rows } = await query(
    `update publications set slug = $2, name = $3, domain = $4, language = $5, voice = $6, audience = $7, zone = $8,
       style_rules = $9, sections = $10::jsonb, in_network = $11, default_format = $12, updated_at = now()
     where id = $1 returning ${PUBLICATION_COLUMNS}`,
    [id, pub.slug, pub.name, pub.domain, pub.language, pub.voice, pub.audience, pub.zone, pub.styleRules, JSON.stringify(pub.sections), Boolean(pub.inNetwork), pub.defaultFormat || ""]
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

export async function countUsers() {
  const { rows } = await query("select count(*)::int as n from users");
  return rows[0].n;
}

export async function setUserName(id, name) {
  await query("update users set name = $2 where id = $1", [id, name]);
}

/** Cierra las demás sesiones de la persona (al cambiar la contraseña), menos la de ahora. */
export async function deleteOtherSessions(userId, keepHash) {
  await query("delete from sessions where user_id = $1 and token_hash <> $2", [userId, keepHash]);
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

// ---------- Material ----------

const MATERIAL_COLUMNS = `m.id::text, m.publication_id::text, m.text, m.links, m.status, m.created_at, m.created_by::text, coalesce(u.name, '') as author,
  (select coalesce(json_agg(json_build_object('id', f.id::text, 'name', f.name, 'mime', f.mime, 'size', f.size, 'width', f.width, 'height', f.height) order by f.created_at), '[]'::json)
     from material_files f where f.material_id = m.id) as files`;

const toMaterial = (row) =>
  row && { id: row.id, publicationId: row.publication_id, text: row.text, links: row.links || [], status: row.status, createdAt: row.created_at, createdBy: row.created_by, author: row.author, files: row.files || [] };

export async function createMaterial({ publicationId, text, links, createdBy }) {
  const { rows } = await query("insert into materials (publication_id, text, links, created_by) values ($1, $2, $3::jsonb, $4) returning id::text", [publicationId, text, JSON.stringify(links), createdBy]);
  return findMaterial(publicationId, rows[0].id);
}

export async function findMaterial(publicationId, id) {
  if (!isUuid(id)) return null;
  const { rows } = await query(`select ${MATERIAL_COLUMNS} from materials m left join users u on u.id = m.created_by where m.publication_id = $1 and m.id = $2`, [publicationId, id]);
  return toMaterial(rows[0]);
}

export async function listMaterials(publicationId, { status = "new", limit = 50 } = {}) {
  const { rows } = await query(
    `select ${MATERIAL_COLUMNS} from materials m left join users u on u.id = m.created_by
      where m.publication_id = $1 and m.status = $2 order by m.created_at desc limit $3`,
    [publicationId, status, limit]
  );
  return rows.map(toMaterial);
}

export async function setMaterialStatus(publicationId, id, status) {
  await query("update materials set status = $3 where publication_id = $1 and id = $2", [publicationId, id, status]);
}

export async function addMaterialFile({ materialId, publicationId, name, mime, data, size = null, width = null, height = null, storageUrl = "", storageId = "" }) {
  const { rows } = await query(
    `insert into material_files (material_id, publication_id, name, mime, size, width, height, data, storage_url, storage_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id::text, name, mime, size, width, height`,
    [materialId, publicationId, name, mime, size ?? data.length, width, height, data || null, storageUrl, storageId]
  );
  return rows[0];
}

export async function countMaterialFiles(materialId) {
  const { rows } = await query("select count(*)::int as n, coalesce(sum(size), 0)::int as bytes from material_files where material_id = $1", [materialId]);
  return rows[0];
}

/** Borra un archivo del material. Devuelve su nombre en Cloudinary si ya no lo usa nadie (para borrarlo allá), o "". */
export async function deleteMaterialFile(publicationId, materialId, fileId) {
  if (!isUuid(fileId)) return "";
  const { rows } = await query("delete from material_files where publication_id = $1 and material_id = $2 and id = $3 returning storage_id", [publicationId, materialId, fileId]);
  const storageId = rows[0]?.storage_id || "";
  if (!storageId) return "";
  const { rows: others } = await query("select 1 from material_files where storage_id = $1 limit 1", [storageId]);
  return others.length ? "" : storageId;
}

/** Los archivos de un material con su contenido (para la IA). */
export async function materialFilesWithData(materialId) {
  const { rows } = await query(`select id::text, name, mime, data, storage_url as "storageUrl" from material_files where material_id = $1 order by created_at`, [materialId]);
  return rows;
}

/** Una foto de la biblioteca por su origen ("pixabay:123"), o null. */
export async function findLibraryPhotoByRef(publicationId, sourceRef) {
  const { rows } = await query(`select ${LIBRARY_COLUMNS} from material_files f where f.publication_id = $1 and f.source_ref = $2 limit 1`, [publicationId, sourceRef]);
  return toLibraryPhoto(rows[0]);
}

/** Una foto suelta de la biblioteca (de un banco o subida sin material). Si ya estaba (`sourceRef`), devuelve esa. */
export async function addLibraryPhoto({ publicationId, source, sourceRef = "", name = "", mime, data, size = null, width = null, height = null, credit = "", creditUrl = "", caption = "", storageUrl = "", storageId = "" }) {
  if (sourceRef) {
    const { rows } = await query(`select ${LIBRARY_COLUMNS} from material_files f where f.publication_id = $1 and f.source_ref = $2 limit 1`, [publicationId, sourceRef]);
    if (rows[0]) return toLibraryPhoto(rows[0]);
  }
  const { rows } = await query(
    `insert into material_files (material_id, publication_id, source, source_ref, name, mime, size, width, height, data, credit, credit_url, caption, storage_url, storage_id)
     values (null, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) returning ${LIBRARY_COLUMNS.replace(/f\./g, "")}`,
    [publicationId, source, sourceRef, name, mime, size ?? data.length, width, height, data || null, credit, creditUrl, caption, storageUrl, storageId]
  );
  return toLibraryPhoto(rows[0]);
}

const LIBRARY_COLUMNS = "f.id::text, f.source, f.source_ref, f.name, f.mime, f.width, f.height, f.credit, f.credit_url, f.caption, f.created_at";
const toLibraryPhoto = (row) =>
  row && { id: row.id, source: row.source, sourceRef: row.source_ref, name: row.name, mime: row.mime, width: row.width, height: row.height, credit: row.credit, creditUrl: row.credit_url, caption: row.caption, illustrative: row.source === "pixabay", createdAt: row.created_at };

/** Las fotos de la publicación (material, subidas y de banco), las más nuevas primero. */
export async function listLibrary(publicationId, { source = "", limit = 48, offset = 0 } = {}) {
  const params = [publicationId];
  let filter = "";
  if (["material", "upload", "pixabay"].includes(source)) {
    params.push(source);
    filter = ` and f.source = $${params.length}`;
  }
  const [{ rows }, count] = await Promise.all([
    query(`select ${LIBRARY_COLUMNS} from material_files f where f.publication_id = $1 and f.mime like 'image/%'${filter} order by f.created_at desc limit $${params.length + 1} offset $${params.length + 2}`, [...params, Math.min(Math.max(Number(limit) || 48, 1), 100), Math.max(Number(offset) || 0, 0)]),
    query(`select count(*)::int as n from material_files f where f.publication_id = $1 and f.mime like 'image/%'${filter}`, params),
  ]);
  return { items: rows.map(toLibraryPhoto), total: count.rows[0].n };
}

/** Las fotos de esa publicación entre `ids`, con su crédito (para guardar una nota). */
export async function publicationPhotos(publicationId, ids = []) {
  const list = [...new Set(ids.filter(isUuid))];
  if (!list.length) return [];
  const { rows } = await query(`select ${LIBRARY_COLUMNS} from material_files f where f.publication_id = $1 and f.mime like 'image/%' and f.id = any($2::uuid[])`, [publicationId, list]);
  return rows.map(toLibraryPhoto);
}

/** Las fotos de banco que la publicación ya tiene ("pixabay:123"): la IA no las vuelve a elegir, para variar. */
export async function stockRefs(publicationId) {
  const { rows } = await query("select source_ref from material_files where publication_id = $1 and source_ref <> ''", [publicationId]);
  return rows.map((row) => row.source_ref);
}

/** Una foto con su contenido y su crédito (para copiarla a otra publicación de la red). */
export async function findPhotoWithData(fileId) {
  if (!isUuid(fileId)) return null;
  const { rows } = await query(`select ${LIBRARY_COLUMNS}, f.data, f.size, f.storage_url, f.storage_id from material_files f where f.id = $1 and f.mime like 'image/%'`, [fileId]);
  return rows[0] ? { ...toLibraryPhoto(rows[0]), data: rows[0].data, size: rows[0].size, storageUrl: rows[0].storage_url, storageId: rows[0].storage_id } : null;
}

/** Si una foto está en alguna nota (no se puede borrar). */
export async function fileInUse(publicationId, fileId) {
  const { rows } = await query("select 1 from articles where publication_id = $1 and photos @> jsonb_build_array(jsonb_build_object('fileId', $2::text)) limit 1", [publicationId, fileId]);
  return rows.length > 0;
}

/** Un archivo con su contenido, solo si es de esa publicación. */
export async function findFile(fileId) {
  if (!isUuid(fileId)) return null;
  const { rows } = await query(`select id::text, publication_id::text, name, mime, data, storage_url as "storageUrl" from material_files where id = $1`, [fileId]);
  return rows[0] || null;
}

/** Fotos que todavía están en la base, para pasarlas a Cloudinary de a tandas. */
export async function filesToMove(limit = 40) {
  const { rows } = await query("select id::text, publication_id::text, mime, data from material_files where data is not null and storage_url = '' and mime like 'image/%' order by created_at limit $1", [limit]);
  return rows;
}

export async function countFilesToMove() {
  const { rows } = await query("select count(*)::int as n from material_files where data is not null and storage_url = '' and mime like 'image/%'");
  return rows[0].n;
}

/** La foto ya está en Cloudinary: se guarda dónde y se sacan los bytes de la base. */
export async function setFileStorage(id, { url, publicId }) {
  await query("update material_files set storage_url = $2, storage_id = $3, data = null where id = $1", [id, url, publicId]);
}

// ---------- Notas ----------

const ARTICLE_COLUMNS = `a.id::text, a.publication_id::text, a.material_id::text, a.status, a.slug, a.format, a.section, a.kicker, a.title, a.title_options,
  a.summary, a.body, a.highlight, a.social, a.photos, a.to_confirm, a.sources, a.ai, a.author_id::text, a.reviewer_id::text, a.created_at, a.updated_at, a.published_at, a.edited_at,
  coalesce(au.name, '') as author, coalesce(re.name, '') as reviewer`;

const ARTICLE_JOINS = "from articles a left join users au on au.id = a.author_id left join users re on re.id = a.reviewer_id";

const toArticle = (row) =>
  row && {
    id: row.id,
    publicationId: row.publication_id,
    materialId: row.material_id,
    status: row.status,
    slug: row.slug || "",
    format: row.format,
    section: row.section,
    kicker: row.kicker,
    title: row.title,
    titleOptions: row.title_options || [],
    summary: row.summary,
    body: row.body,
    highlight: row.highlight || "",
    social: row.social || null,
    photos: row.photos || [],
    toConfirm: row.to_confirm || [],
    sources: row.sources || [],
    ai: row.ai,
    authorId: row.author_id,
    reviewerId: row.reviewer_id,
    author: row.author,
    reviewer: row.reviewer,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    publishedAt: row.published_at,
    editedAt: row.edited_at,
  };

export async function createArticle(publicationId, article) {
  const { rows } = await query(
    `insert into articles (publication_id, material_id, status, format, section, kicker, title, title_options, summary, body, photos, to_confirm, sources, ai, author_id, highlight)
     values ($1, $2, 'draft', $3, $4, $5, $6, $7::jsonb, $8, $9, $10::jsonb, $11::jsonb, $12::jsonb, $13::jsonb, $14, $15) returning id::text`,
    [
      publicationId,
      article.materialId || null,
      article.format,
      article.section,
      article.kicker,
      article.title,
      JSON.stringify(article.titleOptions || []),
      article.summary,
      article.body,
      JSON.stringify(article.photos || []),
      JSON.stringify(article.toConfirm || []),
      JSON.stringify(article.sources || []),
      article.ai ? JSON.stringify(article.ai) : null,
      article.authorId || null,
      article.highlight || "",
    ]
  );
  return findArticle(publicationId, rows[0].id);
}

export async function findArticle(publicationId, id) {
  if (!isUuid(id)) return null;
  const { rows } = await query(`select ${ARTICLE_COLUMNS} ${ARTICLE_JOINS} where a.publication_id = $1 and a.id = $2`, [publicationId, id]);
  return toArticle(rows[0]);
}

/** Las notas de la publicación (sin las descartadas), las últimas primero. Sin el cuerpo, para las listas. */
export async function listArticles(publicationId, { limit = 150 } = {}) {
  const { rows } = await query(
    `select a.id::text, a.status, a.format, a.section, a.kicker, a.title, a.summary, a.photos, a.to_confirm, a.updated_at, a.published_at, a.created_at,
            coalesce(au.name, '') as author, coalesce(re.name, '') as reviewer
       ${ARTICLE_JOINS}
      where a.publication_id = $1 and a.status <> 'discarded'
      order by coalesce(a.published_at, a.updated_at) desc limit $2`,
    [publicationId, limit]
  );
  return rows.map((row) => ({
    id: row.id,
    status: row.status,
    format: row.format,
    section: row.section,
    kicker: row.kicker,
    title: row.title,
    summary: row.summary,
    cover: row.photos?.[0]?.fileId || null,
    pending: (row.to_confirm || []).filter((item) => !item.done).length,
    author: row.author,
    reviewer: row.reviewer,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    publishedAt: row.published_at,
  }));
}

export async function updateArticle(publicationId, id, article) {
  await query(
    `update articles set format = $3, section = $4, kicker = $5, title = $6, title_options = $7::jsonb, summary = $8, body = $9,
       photos = $10::jsonb, to_confirm = $11::jsonb, sources = $12::jsonb, ai = coalesce($13::jsonb, ai), highlight = $14, updated_at = now(),
       edited_at = case when (format, section, kicker, title, summary, body, highlight, photos) is distinct from ($3, $4, $5, $6, $8, $9, $14, $10::jsonb) then now() else edited_at end
     where publication_id = $1 and id = $2`,
    [
      publicationId,
      id,
      article.format,
      article.section,
      article.kicker,
      article.title,
      JSON.stringify(article.titleOptions || []),
      article.summary,
      article.body,
      JSON.stringify(article.photos || []),
      JSON.stringify(article.toConfirm || []),
      JSON.stringify(article.sources || []),
      article.ai ? JSON.stringify(article.ai) : null,
      article.highlight || "",
    ]
  );
  return findArticle(publicationId, id);
}

/** Cambia el estado. Publicar anota quién la revisó y cuándo; volver a borrador lo deja anotado igual. */
export async function setArticleStatus(publicationId, id, status, userId) {
  await query(
    `update articles set status = $3, updated_at = now(),
       reviewer_id = case when $3 = 'published' then $4::uuid else reviewer_id end,
       published_at = case when $3 = 'published' then coalesce(published_at, now()) when $3 = 'draft' then null else published_at end
     where publication_id = $1 and id = $2`,
    [publicationId, id, status, userId]
  );
  return findArticle(publicationId, id);
}

// ---------- Costos de la IA ----------

export const usageMonth = (now = new Date()) => now.toISOString().slice(0, 7);

export async function addAiUsage(publicationId, costUsd, now = new Date()) {
  await query(
    `insert into ai_usage (publication_id, month, requests, cost_usd) values ($1, $2, 1, $3)
     on conflict (publication_id, month) do update set requests = ai_usage.requests + 1, cost_usd = ai_usage.cost_usd + excluded.cost_usd`,
    [publicationId, usageMonth(now), Number(costUsd) || 0]
  );
}

export async function aiUsage(publicationId, now = new Date()) {
  const { rows } = await query("select requests, cost_usd::float as cost from ai_usage where publication_id = $1 and month = $2", [publicationId, usageMonth(now)]);
  return { month: usageMonth(now), requests: rows[0]?.requests || 0, costUsd: Number((rows[0]?.cost || 0).toFixed(2)) };
}

// ---------- Archivo y página pública ----------

// Para buscar sin importar mayúsculas ni tildes ("politica" encuentra "Política").
const FOLD = (expr) => `translate(lower(${expr}), 'áéíóúüñàèìòù', 'aeiouunaeiou')`;

export const foldText = (value) => String(value || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/**
 * Busca notas de una publicación. `q`: palabras (todas tienen que estar en volanta, título, copete o cuerpo).
 * Filtros: status (o "all" sin las descartadas, "any" con todas), section, authorId, from/to (fechas AAAA-MM-DD,
 * de publicación si está publicada, si no de la última edición). Devuelve { items, total }.
 */
export async function searchArticles(publicationId, { q = "", status = "all", section = "", authorId = "", from = "", to = "", limit = 30, offset = 0, withBody = false } = {}) {
  const where = ["a.publication_id = $1"];
  const params = [publicationId];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replace("$?", `$${params.length}`));
  };
  if (status === "all") where.push("a.status <> 'discarded'");
  else if (status !== "any") add("a.status = $?", status);
  if (section) add("a.section = $?", section);
  if (isUuid(authorId)) add("a.author_id = $?::uuid", authorId);
  const day = /^\d{4}-\d{2}-\d{2}$/;
  if (day.test(from)) add("coalesce(a.published_at, a.updated_at) >= ($?::date at time zone 'America/Argentina/Buenos_Aires')", from);
  if (day.test(to)) add("coalesce(a.published_at, a.updated_at) < (($?::date + 1) at time zone 'America/Argentina/Buenos_Aires')", to);
  const words = foldText(q).split(/\s+/).filter((word) => word.length >= 2).slice(0, 8);
  // Los comodines de LIKE (% _ \) que escriba la persona se buscan como texto.
  const literal = (word) => word.replace(/[%_\\]/g, (char) => "\\" + char);
  for (const word of words) add(`${FOLD("a.kicker || ' ' || a.title || ' ' || a.summary || ' ' || a.body")} like $?`, `%${literal(word)}%`);
  const filter = where.join(" and ");
  const [{ rows }, count] = await Promise.all([
    query(
      `select a.id::text, a.status, a.slug, a.format, a.section, a.kicker, a.title, a.summary, a.photos, a.to_confirm, a.updated_at, a.published_at, a.created_at, a.edited_at,
              a.author_id::text, coalesce(au.name, '') as author, coalesce(re.name, '') as reviewer${withBody ? ", a.body, a.highlight, a.sources" : ""}
         ${ARTICLE_JOINS}
        where ${filter}
        order by coalesce(a.published_at, a.updated_at) desc
        limit $${params.length + 1} offset $${params.length + 2}`,
      [...params, Math.min(Math.max(Number(limit) || 30, 1), 100), Math.max(Number(offset) || 0, 0)]
    ),
    query(`select count(*)::int as n ${ARTICLE_JOINS} where ${filter}`, params),
  ]);
  return {
    total: count.rows[0].n,
    items: rows.map((row) => ({
      id: row.id,
      status: row.status,
      slug: row.slug || "",
      format: row.format,
      section: row.section,
      kicker: row.kicker,
      title: row.title,
      summary: row.summary,
      photos: row.photos || [],
      cover: row.photos?.[0]?.fileId || null,
      pending: (row.to_confirm || []).filter((item) => !item.done).length,
      authorId: row.author_id,
      author: row.author,
      reviewer: row.reviewer,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      publishedAt: row.published_at,
      editedAt: row.edited_at,
      ...(withBody ? { body: row.body, highlight: row.highlight || "", sources: row.sources || [] } : {}),
    })),
  };
}

/** Quiénes escribieron notas en la publicación (para el filtro por autor). */
export async function listAuthors(publicationId) {
  const { rows } = await query(
    `select distinct u.id::text, u.name from articles a join users u on u.id = a.author_id where a.publication_id = $1 order by u.name`,
    [publicationId]
  );
  return rows;
}

export async function findPublicationBySlug(slug) {
  const { rows } = await query(`select ${PUBLICATION_COLUMNS} from publications where slug = $1`, [String(slug || "")]);
  return toPublication(rows[0]);
}

/** Una nota publicada (para la página pública), o null. */
export async function findPublishedArticle(publicationId, id) {
  const article = await findArticle(publicationId, id);
  return article?.status === "published" ? article : null;
}

/** Una nota publicada, de cualquier publicación (para la imagen para compartir), o null. */
export async function findPublishedArticleById(id) {
  if (!isUuid(id)) return null;
  const { rows } = await query(`select ${ARTICLE_COLUMNS} ${ARTICLE_JOINS} where a.id = $1 and a.status = 'published'`, [id]);
  return toArticle(rows[0]);
}

// ---------- Direcciones fijas e importación (etapa 7) ----------

/** Si la dirección ya es de otra nota de la publicación. */
export async function slugTakenByOther(publicationId, slug, id) {
  const { rows } = await query("select 1 from articles where publication_id = $1 and slug = $2 and id <> $3::uuid", [publicationId, slug, id]);
  return rows.length > 0;
}

/** La primera vez que se publica, la nota recibe su dirección fija (`base`, o base-2, base-3… si está usada). */
export async function ensureArticleSlug(publicationId, id, base) {
  const { rows } = await query("select slug from articles where publication_id = $1 and id = $2", [publicationId, id]);
  if (!rows[0] || rows[0].slug) return rows[0]?.slug || "";
  for (let index = 1; index < 50; index += 1) {
    const slug = index === 1 ? base : `${base}-${index}`;
    if (!(await slugTakenByOther(publicationId, slug, id))) {
      await query("update articles set slug = $3 where publication_id = $1 and id = $2 and slug = ''", [publicationId, id, slug]);
      return slug;
    }
  }
  return "";
}

/** Dónde está una nota (de cualquier publicación), para no pisar una ajena al importar. */
export async function articleOwner(id) {
  if (!isUuid(id)) return null;
  const { rows } = await query("select publication_id::text, ai from articles where id = $1", [id]);
  return rows[0] ? { publicationId: rows[0].publication_id, imported: Boolean(rows[0].ai?.importedFrom) } : null;
}

/** Crea o actualiza una nota importada, con su id, su dirección y sus fechas. */
export async function importArticle(publicationId, article) {
  await query(
    `insert into articles (id, publication_id, status, format, section, kicker, title, title_options, summary, body, highlight, photos, to_confirm, sources, ai, slug, created_at, updated_at, published_at, edited_at)
     values ($1, $2, 'published', $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11::jsonb, '[]'::jsonb, $12::jsonb, $13::jsonb, $14, $15, now(), $15, $16)
     on conflict (id) do update set format = excluded.format, section = excluded.section, kicker = excluded.kicker, title = excluded.title,
       summary = excluded.summary, body = excluded.body, highlight = excluded.highlight, photos = excluded.photos, sources = excluded.sources,
       slug = excluded.slug, published_at = excluded.published_at, edited_at = excluded.edited_at, status = 'published', updated_at = now()
     where articles.publication_id = excluded.publication_id and articles.ai ? 'importedFrom'`,
    [
      article.id,
      publicationId,
      article.format,
      article.section,
      article.kicker,
      article.title,
      JSON.stringify([article.title]),
      article.summary,
      article.body,
      article.highlight,
      JSON.stringify(article.photos),
      JSON.stringify(article.sources),
      JSON.stringify({ importedFrom: article.source, importedAt: new Date().toISOString() }),
      article.slug,
      article.publishedAt,
      article.editedAt,
    ]
  );
  return findArticle(publicationId, article.id);
}

// ---------- La red (etapa 7) ----------

/**
 * Las notas que publicaron en los últimos `days` días las otras publicaciones de la red, las últimas primero, con la
 * versión que ya escribió esta publicación (si la hay y no está descartada).
 */
export async function networkArticles(publicationId, { days = 30, limit = 20 } = {}) {
  const { rows } = await query(
    `select a.id::text, a.title, a.summary, a.section, a.kicker, a.photos, a.published_at,
            p.id::text as source_id, p.name as source_name, p.slug as source_slug,
            (select v.id::text from articles v where v.publication_id = $1 and v.status <> 'discarded' and v.ai->>'fromArticleId' = a.id::text
              order by v.created_at desc limit 1) as version_id
       from articles a join publications p on p.id = a.publication_id
      where a.status = 'published' and p.in_network and p.id <> $1 and a.published_at > now() - make_interval(days => $2::int)
      order by a.published_at desc limit $3`,
    [publicationId, days, limit]
  );
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    summary: row.summary,
    section: row.section,
    kicker: row.kicker,
    cover: row.photos?.[0]?.fileId || null,
    publishedAt: row.published_at,
    publication: { id: row.source_id, name: row.source_name, slug: row.source_slug },
    versionId: row.version_id,
  }));
}

/** La versión que esta publicación ya escribió de una nota de la red (no descartada), o null. */
export async function findVersion(publicationId, articleId) {
  const { rows } = await query("select id::text from articles where publication_id = $1 and status <> 'discarded' and ai->>'fromArticleId' = $2 order by created_at desc limit 1", [publicationId, String(articleId)]);
  return rows[0]?.id || null;
}

/** Una foto que se puede mostrar en público: solo si está en una nota publicada de su publicación. */
export async function findPublicFile(fileId) {
  if (!isUuid(fileId)) return null;
  const { rows } = await query(
    `select f.id::text, f.mime, f.name, f.data, f.storage_url as "storageUrl" from material_files f
      where f.id = $1 and f.mime like 'image/%'
        and exists (select 1 from articles a where a.publication_id = f.publication_id and a.status = 'published'
                     and a.photos @> jsonb_build_array(jsonb_build_object('fileId', f.id::text)))`,
    [fileId]
  );
  return rows[0] || null;
}

// ---------- La nota como diario (etapa 3b) ----------

const CARD_COLUMNS = "a.id::text, a.section, a.kicker, a.title, a.summary, a.photos, a.published_at";
const toCard = (row) => ({ id: row.id, section: row.section, kicker: row.kicker, title: row.title, summary: row.summary, photos: (row.photos || []).slice(0, 1), publishedAt: row.published_at });

/**
 * Lo que acompaña a una nota publicada: "Leé también" (la última de su sección) y hasta `limit` relacionadas (primero
 * las de su sección, después las últimas de las demás). Nunca la misma nota.
 */
export async function articleExtras(publicationId, article, { limit = 3 } = {}) {
  const id = isUuid(article?.id) ? article.id : "00000000-0000-0000-0000-000000000000";
  const { rows } = await query(
    `(select ${CARD_COLUMNS}, 0 as rank from articles a where a.publication_id = $1 and a.status = 'published' and a.id <> $2 and a.section = $3 order by a.published_at desc limit $4)
     union all
     (select ${CARD_COLUMNS}, 1 as rank from articles a where a.publication_id = $1 and a.status = 'published' and a.id <> $2 and a.section <> $3 order by a.published_at desc limit $4)
     order by rank, published_at desc`,
    [publicationId, id, article?.section || "", limit + 1]
  );
  const sameSection = rows.filter((row) => row.rank === 0).map(toCard);
  const others = rows.filter((row) => row.rank === 1).map(toCard);
  const readAlso = sameSection[0] || null;
  // Las relacionadas no repiten la de "Leé también" si hay otras para mostrar.
  const pool = [...sameSection.slice(readAlso && sameSection.length + others.length > limit ? 1 : 0), ...others];
  const related = pool.slice(0, limit);
  return { readAlso, related, relatedTitle: related.length && related.every((item) => item.section === article?.section) ? `Más de ${article.section}` : "Seguí leyendo" };
}

// ---------- Claves de la API (etapa 3b) ----------

const toApiKey = (row) => row && { id: row.id, name: row.name, prefix: row.prefix, createdAt: row.created_at, lastUsedAt: row.last_used_at, createdBy: row.created_by_name || "" };

export async function listApiKeys(publicationId) {
  const { rows } = await query(
    `select k.id::text, k.name, k.prefix, k.created_at, k.last_used_at, coalesce(u.name, '') as created_by_name
       from api_keys k left join users u on u.id = k.created_by
      where k.publication_id = $1 and k.revoked_at is null order by k.created_at desc`,
    [publicationId]
  );
  return rows.map(toApiKey);
}

export async function countApiKeys(publicationId) {
  const { rows } = await query("select count(*)::int as n from api_keys where publication_id = $1 and revoked_at is null", [publicationId]);
  return rows[0].n;
}

export async function createApiKey({ publicationId, name, prefix, keyHash, createdBy }) {
  const { rows } = await query(
    "insert into api_keys (publication_id, name, prefix, key_hash, created_by) values ($1, $2, $3, $4, $5) returning id::text, name, prefix, created_at, last_used_at",
    [publicationId, name, prefix, keyHash, createdBy || null]
  );
  return toApiKey(rows[0]);
}

export async function revokeApiKey(publicationId, id) {
  if (!isUuid(id)) return false;
  const { rowCount } = await query("update api_keys set revoked_at = now() where publication_id = $1 and id = $2 and revoked_at is null", [publicationId, id]);
  return rowCount > 0;
}

/** La publicación de una clave vigente (y anota que se usó, como mucho una vez cada 5 minutos). */
export async function publicationForApiKey(keyHash) {
  const { rows } = await query("select id::text, publication_id::text from api_keys where key_hash = $1 and revoked_at is null", [keyHash]);
  if (!rows[0]) return null;
  await query("update api_keys set last_used_at = now() where id = $1 and (last_used_at is null or last_used_at < now() - interval '5 minutes')", [rows[0].id]);
  return findPublication(rows[0].publication_id);
}

// ---------- Me olvidé la contraseña ----------

export async function createPasswordReset(userId, tokenHash, minutes) {
  // Un pedido nuevo anula los anteriores de esa persona.
  await query("delete from password_resets where user_id = $1 or expires_at < now() - interval '1 day'", [userId]);
  await query("insert into password_resets (token_hash, user_id, expires_at) values ($1, $2, now() + make_interval(mins => $3))", [tokenHash, userId, minutes]);
}

/** La persona del link, si el link existe, no se usó y no venció. */
export async function findPasswordReset(tokenHash) {
  const { rows } = await query(
    `select u.id::text as id, u.email, u.name from password_resets r join users u on u.id = r.user_id
     where r.token_hash = $1 and r.used_at is null and r.expires_at > now()`,
    [tokenHash]
  );
  return rows[0] || null;
}

export async function usePasswordReset(tokenHash) {
  const { rowCount } = await query("update password_resets set used_at = now() where token_hash = $1 and used_at is null and expires_at > now()", [tokenHash]);
  return rowCount === 1;
}

export async function deleteAllSessions(userId) {
  await query("delete from sessions where user_id = $1", [userId]);
}

// ---------- Sitios que abren el panel adentro y tope de IA ----------

export async function setEmbedOrigins(publicationId, origins) {
  await query("update publications set embed_origins = $2::jsonb, updated_at = now() where id = $1", [publicationId, JSON.stringify(origins)]);
}

export async function setAiLimit(publicationId, usd) {
  await query("update publications set ai_limit_usd = $2, updated_at = now() where id = $1", [publicationId, usd]);
}

/** Todos los sitios que pueden abrir el panel adentro: los que cargó cada publicación y los que se conectaron con su clave. */
export async function allEmbedOrigins() {
  const { rows } = await query("select embed_origins, webhook_url from publications");
  const origins = new Set();
  for (const row of rows) {
    for (const origin of Array.isArray(row.embed_origins) ? row.embed_origins : []) origins.add(origin);
    if (row.webhook_url) origins.add(new URL(row.webhook_url).origin);
  }
  return [...origins];
}

// ---------- El aviso al sitio (server/webhook.js) ----------

export async function publicationWebhook(publicationId) {
  const { rows } = await query("select webhook_url as url, webhook_secret as secret from publications where id = $1", [publicationId]);
  return rows[0]?.url && rows[0]?.secret ? rows[0] : null;
}

/** Guarda la dirección; el secreto se mantiene si ya había uno (para no invalidar avisos en camino). Devuelve el secreto. */
export async function setPublicationWebhook(publicationId, url, newSecret) {
  const { rows } = await query(
    `update publications set webhook_url = $2, webhook_secret = case when webhook_secret = '' then $3 else webhook_secret end
     where id = $1 returning webhook_secret`,
    [publicationId, url, newSecret]
  );
  return rows[0]?.webhook_secret || "";
}

// ---------- Temas (etapa 5) ----------

const toTopic = (row) =>
  row && {
    id: row.id,
    title: row.title,
    why: row.why,
    kind: row.kind,
    date: row.event_date ? new Date(row.event_date).toISOString().slice(0, 10) : null,
    section: row.section,
    sources: row.sources || [],
    status: row.status,
    articleId: row.article_id,
    createdAt: row.created_at,
  };

const TOPIC_COLUMNS = "id::text, title, why, kind, event_date, section, sources, status, article_id::text, created_at";

export async function addTopics(publicationId, topics, createdBy = null) {
  const added = [];
  const batchAt = new Date();
  for (const [rank, topic] of topics.entries()) {
    const { rows } = await query(
      `insert into topics (publication_id, title, why, kind, event_date, section, sources, created_by, batch_at, rank) values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10) returning ${TOPIC_COLUMNS}`,
      [publicationId, topic.title, topic.why, topic.kind, topic.date, topic.section, JSON.stringify(topic.sources || []), createdBy, batchAt, rank]
    );
    added.push(toTopic(rows[0]));
  }
  return added;
}

/** Los temas sin usar: la agenda por fecha (lo que viene primero), después los demás, la última tanda primero y en el orden de la IA. */
export async function listTopics(publicationId, { limit = 30 } = {}) {
  const { rows } = await query(
    `select ${TOPIC_COLUMNS} from topics where publication_id = $1 and status = 'new'
       and (event_date is null or event_date >= (now() at time zone 'America/Argentina/Buenos_Aires')::date)
     order by (event_date is null), event_date, batch_at desc, rank limit $2`,
    [publicationId, limit]
  );
  return rows.map(toTopic);
}

export async function findTopic(publicationId, id) {
  if (!isUuid(id)) return null;
  const { rows } = await query(`select ${TOPIC_COLUMNS} from topics where publication_id = $1 and id = $2`, [publicationId, id]);
  return toTopic(rows[0]);
}

export async function setTopicStatus(publicationId, id, status, articleId = null) {
  await query("update topics set status = $3, article_id = coalesce($4::uuid, article_id) where publication_id = $1 and id = $2", [publicationId, id, status, articleId]);
}

/** Para no repetir: títulos publicados y temas propuestos de los últimos 60 días. */
export async function recentTitles(publicationId) {
  const { rows } = await query(
    `(select title, published_at as at from articles where publication_id = $1 and status = 'published' and published_at > now() - interval '60 days')
     union all
     (select title, created_at as at from topics where publication_id = $1 and created_at > now() - interval '60 days')
     order by at desc limit 80`,
    [publicationId]
  );
  return rows.map((row) => row.title);
}

// ---------- Secreto del servidor (etapa 6) ----------

let secretCache = null;

/** Un secreto al azar que se crea la primera vez y queda en la base: firma links (boletín) y anonimiza a los lectores. */
export async function appSecret() {
  if (secretCache) return secretCache;
  const fresh = (await import("node:crypto")).randomBytes(32).toString("base64url");
  await query("insert into settings (key, value) values ('app_secret', $1) on conflict (key) do nothing", [fresh]);
  const { rows } = await query("select value from settings where key = 'app_secret'");
  secretCache = rows[0].value;
  return secretCache;
}

export async function getSetting(key) {
  const { rows } = await query("select value from settings where key = $1", [key]);
  return rows[0] ? JSON.parse(rows[0].value) : null;
}

export async function setSetting(key, value) {
  await query("insert into settings (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value, updated_at = now()", [key, JSON.stringify(value)]);
}

// ---------- Opiniones de los lectores (etapa 6) ----------

/** ♥, "¿Te sirvió?" y los comentarios aprobados de una nota. */
export async function articleOpinions(articleId) {
  if (!isUuid(articleId)) return { likes: 0, useful: { yes: 0, no: 0 }, comments: [] };
  const [counts, comments] = await Promise.all([
    query("select kind, count(*)::int as n from reactions where article_id = $1 group by kind", [articleId]),
    query("select id::text, name, text, created_at from comments where article_id = $1 and status = 'approved' order by created_at limit 200", [articleId]),
  ]);
  const n = (kind) => counts.rows.find((row) => row.kind === kind)?.n || 0;
  return { likes: n("like"), useful: { yes: n("yes"), no: n("no") }, comments: comments.rows.map((row) => ({ id: row.id, name: row.name, text: row.text, createdAt: row.created_at })) };
}

/**
 * Un ♥ (se saca si ya estaba) o un voto de "¿Te sirvió?" (se puede cambiar). `visitor`: el lector, anonimizado.
 * Devuelve las cuentas nuevas y lo que quedó elegido.
 */
export async function react({ publicationId, articleId, kind, visitor }) {
  let mine = kind;
  if (kind === "like") {
    const removed = await query("delete from reactions where article_id = $1 and slot = 'like' and visitor = $2", [articleId, visitor]);
    if (removed.rowCount) mine = null;
    else await query("insert into reactions (article_id, publication_id, slot, kind, visitor) values ($1, $2, 'like', 'like', $3)", [articleId, publicationId, visitor]);
  } else {
    await query(
      `insert into reactions (article_id, publication_id, slot, kind, visitor) values ($1, $2, 'useful', $3, $4)
       on conflict (article_id, slot, visitor) do update set kind = excluded.kind, created_at = now()`,
      [articleId, publicationId, kind, visitor]
    );
  }
  const { likes, useful } = await articleOpinions(articleId);
  return { likes, useful, mine };
}

export async function addComment({ publicationId, articleId, name, text, visitor }) {
  const { rows } = await query("insert into comments (publication_id, article_id, name, text, visitor) values ($1, $2, $3, $4, $5) returning id::text, status", [publicationId, articleId, name, text, visitor]);
  return rows[0];
}

/** Cuántos comentarios dejó un lector en los últimos `minutes` (para frenar a quien manda de a muchos). */
export async function recentComments(visitor, minutes = 10) {
  const { rows } = await query("select count(*)::int as n from comments where visitor = $1 and created_at > now() - make_interval(mins => $2)", [visitor, minutes]);
  return rows[0].n;
}

/** Los comentarios de la publicación: los que esperan y los últimos revisados, con su nota. */
export async function listComments(publicationId, { status = "pending", limit = 50 } = {}) {
  const { rows } = await query(
    `select c.id::text, c.article_id::text, c.name, c.text, c.status, c.created_at, a.title, coalesce(u.name, '') as reviewer
       from comments c join articles a on a.id = c.article_id left join users u on u.id = c.reviewed_by
      where c.publication_id = $1 and ($2 = 'all' or c.status = $2)
      order by c.created_at desc limit $3`,
    [publicationId, status, limit]
  );
  return rows.map((row) => ({ id: row.id, articleId: row.article_id, articleTitle: row.title, name: row.name, text: row.text, status: row.status, reviewer: row.reviewer, createdAt: row.created_at }));
}

export async function setCommentStatus(publicationId, id, status, userId) {
  if (!isUuid(id)) return false;
  const { rowCount } = await query("update comments set status = $3, reviewed_by = $4 where publication_id = $1 and id = $2", [publicationId, id, status, userId]);
  return rowCount > 0;
}

/** Lo que dijeron los lectores de las notas publicadas en los últimos `days` días, las más queridas primero. */
export async function opinionStats(publicationId, { days = 60 } = {}) {
  const { rows } = await query(
    `select a.id::text, a.title, a.section, a.published_at,
            count(*) filter (where r.kind = 'like')::int as likes,
            count(*) filter (where r.kind = 'yes')::int as yes,
            count(*) filter (where r.kind = 'no')::int as no,
            (select count(*)::int from comments c where c.article_id = a.id and c.status = 'approved') as comments
       from articles a left join reactions r on r.article_id = a.id
      where a.publication_id = $1 and a.status = 'published' and a.published_at > now() - make_interval(days => $2)
      group by a.id order by likes desc, yes desc, a.published_at desc limit 50`,
    [publicationId, days]
  );
  return rows.map((row) => ({ id: row.id, title: row.title, section: row.section, publishedAt: row.published_at, likes: row.likes, useful: { yes: row.yes, no: row.no }, comments: row.comments }));
}

// ---------- Posteos para redes (etapa 6) ----------

/** Guarda los textos para redes de una nota (sin tocar su fecha de edición) y suma lo que costó la IA. */
export async function setArticleSocial(publicationId, id, social, { costUsd = 0 } = {}) {
  await query(
    `update articles set social = $3::jsonb,
       ai = case when $4::numeric > 0 then jsonb_set(coalesce(ai, '{}'::jsonb), '{costUsd}', to_jsonb(round((coalesce((ai->>'costUsd')::numeric, 0) + $4::numeric), 4))) else ai end
     where publication_id = $1 and id = $2`,
    [publicationId, id, JSON.stringify(social), costUsd]
  );
  return findArticle(publicationId, id);
}

// ---------- Boletín (etapa 6) ----------

const toSubscriber = (row) => row && { id: row.id, email: row.email, status: row.status, source: row.source, createdAt: row.created_at, askedAt: row.asked_at, confirmedAt: row.confirmed_at };

export async function findSubscriber(publicationId, email) {
  const { rows } = await query("select id::text, email, status, source, created_at, asked_at, confirmed_at from subscribers where publication_id = $1 and email = $2", [publicationId, email]);
  return toSubscriber(rows[0]);
}

/**
 * Alguien pide el boletín: queda pendiente hasta que confirme (si ya estaba activo, sigue igual). Devuelve el
 * suscriptor y si hay que mandarle el email de confirmación (no más de uno cada 10 minutos).
 */
export async function askSubscription(publicationId, email, source = "") {
  const current = await findSubscriber(publicationId, email);
  if (current?.status === "active") return { subscriber: current, sendConfirm: false };
  if (current && current.status === "pending" && Date.now() - new Date(current.askedAt) < 10 * 60 * 1000) return { subscriber: current, sendConfirm: false };
  const { rows } = await query(
    `insert into subscribers (publication_id, email, source) values ($1, $2, $3)
     on conflict (publication_id, email) do update set status = 'pending', asked_at = now(), source = excluded.source
     returning id::text, email, status, source, created_at, asked_at, confirmed_at`,
    [publicationId, email, source]
  );
  return { subscriber: toSubscriber(rows[0]), sendConfirm: true };
}

/** Confirma o da de baja. Devuelve el estado anterior (o null si no existía). */
export async function setSubscriberStatus(publicationId, email, status) {
  const current = await findSubscriber(publicationId, email);
  if (!current) {
    if (status !== "unsubscribed") return null;
    // Una baja de alguien que no estaba: queda anotada, para no mandarle nunca.
    await query("insert into subscribers (publication_id, email, status, unsubscribed_at) values ($1, $2, 'unsubscribed', now()) on conflict do nothing", [publicationId, email]);
    return null;
  }
  await query(
    `update subscribers set status = $3,
       confirmed_at = case when $3 = 'active' then coalesce(confirmed_at, now()) else confirmed_at end,
       unsubscribed_at = case when $3 = 'unsubscribed' then now() else null end
     where publication_id = $1 and email = $2`,
    [publicationId, email, status]
  );
  return current.status;
}

export async function subscriberCounts(publicationId) {
  const { rows } = await query("select status, count(*)::int as n from subscribers where publication_id = $1 group by status", [publicationId]);
  const n = (status) => rows.find((row) => row.status === status)?.n || 0;
  return { active: n("active"), pending: n("pending"), unsubscribed: n("unsubscribed") };
}

export async function listSubscribers(publicationId, { limit = 100 } = {}) {
  const { rows } = await query("select id::text, email, status, source, created_at, asked_at, confirmed_at from subscribers where publication_id = $1 order by created_at desc limit $2", [publicationId, limit]);
  return rows.map(toSubscriber);
}

export async function activeSubscribers(publicationId) {
  const { rows } = await query("select email from subscribers where publication_id = $1 and status = 'active' order by email", [publicationId]);
  return rows.map((row) => row.email);
}

/** Notas publicadas para el boletín, en el orden pedido (o las últimas publicadas después de `since`). */
export async function newsletterArticles(publicationId, { ids = null, since = null, limit = 10 } = {}) {
  const wanted = Array.isArray(ids) ? ids.filter(isUuid).slice(0, limit) : null;
  const { rows } = await query(
    `select ${CARD_COLUMNS} from articles a
      where a.publication_id = $1 and a.status = 'published'
        and ($2::uuid[] is null or a.id = any($2::uuid[]))
        and ($3::timestamptz is null or a.published_at > $3)
      order by a.published_at desc limit $4`,
    [publicationId, wanted, since, wanted ? wanted.length || 1 : limit]
  );
  const cards = rows.map(toCard);
  return wanted ? wanted.map((id) => cards.find((card) => card.id === id)).filter(Boolean) : cards;
}

const toIssue = (row) => row && { id: row.id, subject: row.subject, intro: row.intro, articleIds: row.article_ids || [], status: row.status, recipients: row.recipients, sent: row.sent ?? 0, failed: row.failed ?? 0, createdAt: row.created_at, sentAt: row.sent_at, createdBy: row.created_by_name || "" };

const ISSUE_COLUMNS = `i.id::text, i.subject, i.intro, i.article_ids, i.status, i.recipients, i.created_at, i.sent_at, coalesce(u.name, '') as created_by_name,
  (select count(*)::int from newsletter_deliveries d where d.issue_id = i.id and d.error = '') as sent,
  (select count(*)::int from newsletter_deliveries d where d.issue_id = i.id and d.error <> '') as failed`;

export async function createIssue({ publicationId, subject, intro, articleIds, recipients, createdBy }) {
  const { rows } = await query(
    "insert into newsletter_issues (publication_id, subject, intro, article_ids, recipients, created_by) values ($1, $2, $3, $4::jsonb, $5, $6) returning id::text",
    [publicationId, subject, intro, JSON.stringify(articleIds), recipients, createdBy || null]
  );
  return findIssue(publicationId, rows[0].id);
}

export async function findIssue(publicationId, id) {
  if (!isUuid(id)) return null;
  const { rows } = await query(`select ${ISSUE_COLUMNS} from newsletter_issues i left join users u on u.id = i.created_by where i.publication_id = $1 and i.id = $2`, [publicationId, id]);
  return toIssue(rows[0]);
}

export async function listIssues(publicationId, { limit = 20 } = {}) {
  const { rows } = await query(`select ${ISSUE_COLUMNS} from newsletter_issues i left join users u on u.id = i.created_by where i.publication_id = $1 order by i.created_at desc limit $2`, [publicationId, limit]);
  return rows.map(toIssue);
}

/** Los boletines que quedaron a medio mandar, de todas las publicaciones (para la tarea diaria). */
export async function sendingIssues() {
  const { rows } = await query("select id::text, publication_id::text from newsletter_issues where status = 'sending' order by created_at");
  return rows;
}

export async function deliveredEmails(issueId) {
  const { rows } = await query("select email from newsletter_deliveries where issue_id = $1", [issueId]);
  return new Set(rows.map((row) => row.email));
}

export async function recordDelivery(issueId, email, error = "") {
  await query("insert into newsletter_deliveries (issue_id, email, error) values ($1, $2, $3) on conflict (issue_id, email) do update set error = excluded.error, sent_at = now()", [issueId, email, String(error || "").slice(0, 300)]);
}

/** Cuántos emails salieron en las últimas 24 horas, de todas las publicaciones (el límite de Resend es por cuenta). */
export async function emailsLastDay() {
  const { rows } = await query("select count(*)::int as n from newsletter_deliveries where sent_at > now() - interval '24 hours' and error = ''");
  return rows[0].n;
}

export async function markIssueSent(issueId) {
  await query("update newsletter_issues set status = 'sent', sent_at = now() where id = $1", [issueId]);
}
