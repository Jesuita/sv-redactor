/**
 * Publicaciones y roles (REDACTIA_WORK_PLAN.md, etapa 0). Lo que se puede guardar de una publicación, limpio y con
 * topes, y qué puede hacer cada rol. Sin base de datos: lo usan el servidor y las pruebas.
 */

/** Los roles de una persona en una publicación, de menos a más. */
export const ROLES = ["redactor", "editor", "admin"];

export const ROLE_LABELS = { redactor: "Redactor", editor: "Editor", admin: "Administrador" };

/**
 * Qué puede hacer cada rol. Cada uno puede lo del anterior:
 * redactor: cargar material y escribir borradores; editor: además revisar y publicar;
 * admin: además configurar la publicación y manejar el equipo.
 */
const ACTION_ROLE = { write: "redactor", publish: "editor", configure: "admin", team: "admin" };

export function can(role, action) {
  const needed = ACTION_ROLE[action];
  if (!needed) return false;
  return ROLES.indexOf(role) >= ROLES.indexOf(needed) && ROLES.includes(role);
}

/** Colores para las secciones nuevas, en orden. */
export const SECTION_COLORS = ["#d23a2f", "#1f6feb", "#1a7f37", "#9a6700", "#8250df", "#bf3989", "#0a7ea4", "#57606a"];

/**
 * Si una sección usa fotos de banco ("Imagen ilustrativa") cuando el material no trae. Policiales no: una foto
 * genérica en un hecho real puede confundir (o señalar a alguien).
 */
export function stockByDefault(name) {
  return !/polic|judicial|seguridad|necrol/i.test(String(name || ""));
}

/** Las secciones con las que arranca una publicación nueva (se cambian en su configuración). */
export const DEFAULT_SECTIONS = ["Locales", "Política", "Economía", "Sociedad", "Policiales", "Deportes", "Cultura", "Opinión"]
  .map((name, index) => ({ name, color: SECTION_COLORS[index % SECTION_COLORS.length], stockPhotos: stockByDefault(name) }));

export const LANGUAGES = { "es-AR": "Castellano rioplatense (Argentina)", "es": "Castellano neutro", "en": "English" };

const text = (value, max) => String(value ?? "").replace(/\r/g, "").replace(/[ \t]+\n/g, "\n").trim().slice(0, max);
const line = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

export function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

const COLOR = /^#[0-9a-f]{6}$/i;

/** Las secciones: sin repetidas (sin importar mayúsculas), con nombre y un color válido. Máximo 20. */
export function cleanSections(list) {
  const seen = new Set();
  const out = [];
  for (const item of Array.isArray(list) ? list : []) {
    const name = line(item?.name, 40);
    const key = slugify(name);
    if (!name || !key || seen.has(key)) continue;
    seen.add(key);
    const color = COLOR.test(String(item?.color || "")) ? String(item.color).toLowerCase() : SECTION_COLORS[out.length % SECTION_COLORS.length];
    out.push({ name, color, stockPhotos: typeof item?.stockPhotos === "boolean" ? item.stockPhotos : stockByDefault(name) });
    if (out.length >= 20) break;
  }
  return out;
}

const DOMAIN = /^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;

export function cleanDomain(value) {
  const host = String(value || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/:\d+$/, "");
  return DOMAIN.test(host) ? host : "";
}

/**
 * Lo que llega del panel, listo para guardar. `current` es la publicación como está: lo que no viene se deja igual.
 * Devuelve { publication } o { error }.
 */
export function cleanPublication(input = {}, current = null) {
  const base = current || { name: "", slug: "", domain: "", language: "es-AR", voice: "", audience: "", zone: "", styleRules: "", sections: DEFAULT_SECTIONS, inNetwork: false, defaultFormat: "" };
  const pick = (key, clean) => (input[key] === undefined ? base[key] : clean(input[key]));
  const name = pick("name", (value) => line(value, 80));
  if (!name) return { error: "La publicación necesita un nombre." };
  const slug = input.slug === undefined ? base.slug || slugify(name) : slugify(input.slug);
  if (!slug) return { error: "La dirección corta (slug) no puede quedar vacía." };
  const domain = pick("domain", cleanDomain);
  if (input.domain !== undefined && String(input.domain || "").trim() && !domain) return { error: "El dominio no es válido (por ejemplo: www.mimedio.com)." };
  const language = input.language === undefined ? base.language : LANGUAGES[input.language] ? input.language : null;
  if (!language) return { error: "Ese idioma no está disponible." };
  const sections = input.sections === undefined ? base.sections : cleanSections(input.sections);
  if (!sections.length) return { error: "La publicación necesita al menos una sección." };
  return {
    publication: {
      name,
      slug,
      domain,
      language,
      voice: pick("voice", (value) => text(value, 2000)),
      audience: pick("audience", (value) => text(value, 1000)),
      zone: pick("zone", (value) => line(value, 120)),
      styleRules: pick("styleRules", (value) => text(value, 3000)),
      sections,
      inNetwork: Boolean(pick("inNetwork", (value) => value === true)),
      // El formato con el que la IA escribe si nadie elige otro ("" = que elija según el material).
      defaultFormat: pick("defaultFormat", (value) => (["breve", "noticia", "nota"].includes(value) ? value : "")) || "",
    },
  };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const cleanEmail = (value) => {
  const email = String(value || "").trim().toLowerCase();
  return EMAIL.test(email) && email.length <= 200 ? email : "";
};

export const cleanName = (value) => line(value, 80);
