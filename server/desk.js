/**
 * Reglas de la redacción (REDACTIA_WORK_PLAN.md, etapa 1): qué se guarda de una nota, quién puede cambiarla y cómo
 * pasa de un estado a otro. Sin base de datos: lo usan el servidor y las pruebas.
 *
 * Estados: draft (borrador) → review (para revisar) → published (publicada); discarded (descartada).
 */
import { FORMATS, cleanHighlight } from "./ai.js";
import { can } from "./publications.js";

export const STATUS_LABELS = { draft: "Borrador", review: "Para revisar", published: "Publicada", discarded: "Descartada" };

/** Qué rol hace falta para cada cambio de estado. El autor de una nota puede descartar la suya aunque sea redactor. */
const TRANSITIONS = {
  "draft>review": "write",
  "review>draft": "write",
  "draft>published": "publish",
  "review>published": "publish",
  "published>draft": "publish",
  "draft>discarded": "publish",
  "review>discarded": "publish",
  "discarded>draft": "publish",
};

export function canTransition({ role, from, to, isAuthor = false }) {
  const action = TRANSITIONS[`${from}>${to}`];
  if (!action) return false;
  if (to === "discarded" && isAuthor && can(role, "write")) return true;
  return can(role, action);
}

/** Una nota publicada solo la cambia quien puede publicar; una descartada, nadie (primero se recupera). */
export function canEdit(role, status) {
  if (status === "discarded") return false;
  return can(role, status === "published" ? "publish" : "write");
}

const text = (value, max) => String(value ?? "").replace(/\r/g, "").replace(/[ \t]+\n/g, "\n").trim().slice(0, max);
const line = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/**
 * Lo que llega del editor, listo para guardar sobre `current`. Lo que no viene se deja igual. Las fotos solo pueden
 * ser de la publicación (`files`: las de la biblioteca que se pidieron, con su crédito); el crédito y la marca de
 * "Imagen ilustrativa" los pone el servidor. Devuelve { article } o { error }.
 */
export function cleanArticle(input = {}, current, { sections = [], files = [] } = {}) {
  const known = new Map(files.map((file) => [file.id, file]));
  const pick = (key, clean) => (input[key] === undefined ? current[key] : clean(input[key]));
  const format = pick("format", (value) => (FORMATS[value] ? value : null));
  if (!format) return { error: "Ese formato no existe." };
  const section = pick("section", (value) => line(value, 40));
  if (input.section !== undefined && !sections.some((item) => item.name === section)) return { error: "Elegí una sección de la publicación." };
  const title = pick("title", (value) => line(value, 160));
  if (!title) return { error: "La nota necesita un título." };
  const photos =
    input.photos === undefined
      ? current.photos
      : (Array.isArray(input.photos) ? input.photos : [])
          .filter((photo, index, list) => known.has(photo?.fileId) && list.findIndex((item) => item?.fileId === photo.fileId) === index)
          .slice(0, 20)
          .map((photo, index) => {
            const file = known.get(photo.fileId);
            const after = Number.parseInt(photo.after, 10);
            return { fileId: photo.fileId, caption: line(photo.caption, 300), after: index > 0 && after > 0 ? Math.min(after, 200) : null, credit: file.credit || "", creditUrl: file.creditUrl || "", illustrative: Boolean(file.illustrative) };
          });
  const toConfirm =
    input.toConfirm === undefined
      ? current.toConfirm
      : (Array.isArray(input.toConfirm) ? input.toConfirm : []).map((item) => ({ text: line(item?.text, 300), done: Boolean(item?.done) })).filter((item) => item.text).slice(0, 30);
  return {
    article: {
      ...current,
      format,
      section,
      kicker: pick("kicker", (value) => line(value, 60)),
      title,
      // El título elegido o escrito a mano queda entre las opciones.
      titleOptions: [...new Set([title, ...(current.titleOptions || [])])].slice(0, 8),
      summary: pick("summary", (value) => text(value, 600)),
      highlight: pick("highlight", cleanHighlight),
      body: pick("body", (value) => text(value, 40_000)),
      photos,
      toConfirm,
    },
  };
}

/** Palabras del cuerpo (sin los subtítulos). */
export const words = (body) => String(body || "").split("\n").filter((row) => !row.startsWith("## ")).join(" ").split(/\s+/).filter(Boolean).length;

/** Un archivo que llega del panel: { mime, data (Buffer) } o { error }. Fotos (ya achicadas en el navegador) y PDF. */
export const MAX_FILE_BYTES = 3_000_000;
export const MAX_FILES = 12;
const FILE_TYPES = { "image/jpeg": [0xff, 0xd8, 0xff], "image/png": [0x89, 0x50, 0x4e, 0x47], "image/webp": [0x52, 0x49, 0x46, 0x46], "application/pdf": [0x25, 0x50, 0x44, 0x46] };

export function cleanUpload(input = {}) {
  const mime = String(input.mime || "");
  const signature = FILE_TYPES[mime];
  if (!signature) return { error: "Solo fotos (JPG, PNG, WebP) o PDF." };
  const data = Buffer.from(String(input.data || ""), "base64");
  if (!data.length) return { error: "El archivo llegó vacío." };
  if (data.length > MAX_FILE_BYTES) return { error: "El archivo pesa más de 3 MB. Si es un PDF, probá achicarlo o subir solo las páginas que importan." };
  // Que el contenido sea de verdad lo que dice ser.
  if (!signature.every((byte, index) => data[index] === byte)) return { error: "El archivo no es lo que dice ser." };
  const size = (value) => (Number.isInteger(value) && value > 0 && value < 20000 ? value : null);
  return { mime, data, name: line(input.name, 120), width: size(input.width), height: size(input.height) };
}
