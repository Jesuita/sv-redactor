/**
 * Traer notas de otro sistema (REDACTIA_WORK_PLAN.md, etapa 7: el blog de Brykko se muda a RedactIA). El sitio manda
 * sus notas publicadas por la API, con su clave, a POST /api/v1/import; cada una conserva su id y su dirección (slug),
 * así los links, las opiniones y los boletines que el sitio ya tiene siguen apuntando a la misma nota.
 *
 * El texto llega con las marcas del blog de Brykko: "## " subtítulos, "> " la frase destacada, `![epígrafe](link
 * "crédito")` las fotos, "- " listas y **negrita**. Las fotos y la frase destacada salen del texto y pasan a la nota.
 */

export const MAX_IMPORT = 10;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const IMAGE_BLOCK = /^!\[([^\]\n]*)\]\((https:\/\/[^)\s]+)(?:\s+"([^"\n]*)")?\)$/;
const QUOTE_BLOCK = /^>\s+([\s\S]+)$/;

const line = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const credit = (value) => line(value, 200).replace(/^Foto:\s*/i, "");

/**
 * El texto del blog, separado: { body, photos: [{ url, caption, credit, after }], highlight }. `after` es el número
 * de párrafo (o lista) después del que iba la foto (0 = antes del primero).
 */
export function parseImportedBody(text) {
  const blocks = String(text || "").replace(/\r/g, "").split(/\n\s*\n/).map((block) => block.trim()).filter(Boolean);
  const kept = [];
  const photos = [];
  let highlight = "";
  let paragraphs = 0;
  for (const block of blocks) {
    const image = block.match(IMAGE_BLOCK);
    if (image) {
      photos.push({ url: image[2], caption: line(image[1], 300), credit: credit(image[3]), after: paragraphs });
      continue;
    }
    const quote = block.match(QUOTE_BLOCK);
    if (quote) {
      if (!highlight) highlight = line(quote[1].replace(/\n>?\s*/g, " "), 200).replace(/^["“«]+|["”»]+$/g, "");
      continue;
    }
    kept.push(block);
    if (!block.startsWith("## ")) paragraphs += 1;
  }
  return { body: kept.join("\n\n"), photos, highlight };
}

/** Una nota que llega para importar, revisada: { article } o { error }. */
export function cleanImport(input = {}, { sections = [] } = {}) {
  const id = String(input.id || "");
  if (!UUID.test(id)) return { error: "Cada nota necesita su id (un UUID)." };
  const slug = String(input.slug || "").trim();
  if (!SLUG.test(slug) || slug.length > 90) return { error: `La dirección "${slug.slice(0, 40)}" no es válida (minúsculas, números y guiones).` };
  const title = line(input.title, 160);
  if (!title) return { error: "Cada nota necesita su título." };
  const published = new Date(input.publishedAt || "");
  if (Number.isNaN(published.getTime())) return { error: "Cada nota necesita su fecha de publicación." };
  const updated = new Date(input.updatedAt || "");
  const parsed = parseImportedBody(input.body);
  if (!parsed.body) return { error: `La nota "${title.slice(0, 40)}" llegó sin texto.` };
  const stock = new Set((Array.isArray(input.illustrativeUrls) ? input.illustrativeUrls : []).map(String));
  const cover = input.cover && /^https:\/\//.test(String(input.cover.url || "")) ? { url: String(input.cover.url), caption: line(input.cover.caption, 300), credit: credit(input.cover.credit), creditUrl: /^https:\/\//.test(String(input.cover.creditUrl || "")) ? String(input.cover.creditUrl).slice(0, 500) : "", after: null } : null;
  const photos = [...(cover ? [cover] : []), ...parsed.photos.map((photo) => ({ ...photo, creditUrl: "" }))]
    .slice(0, 12)
    .map((photo) => ({ ...photo, illustrative: stock.has(photo.url) }));
  return {
    article: {
      id,
      slug,
      title,
      summary: line(input.summary, 600),
      kicker: line(input.kicker, 60),
      section: sections.some((item) => item.name === input.section) ? input.section : sections[0]?.name || "",
      format: "nota",
      body: parsed.body,
      highlight: parsed.highlight,
      photos,
      sources: (Array.isArray(input.sources) ? input.sources : [])
        .map((source) => ({ title: line(source?.title, 160), url: String(source?.url || "").trim().slice(0, 500) }))
        .filter((source) => /^https?:\/\//.test(source.url))
        .slice(0, 10),
      publishedAt: published.toISOString(),
      editedAt: !Number.isNaN(updated.getTime()) && updated > published ? updated.toISOString() : null,
      source: line(input.source, 40) || "import",
    },
  };
}

/** La dirección de una nota nueva: las primeras palabras del título, como en el blog de Brykko. */
export const articleSlug = (title) =>
  String(title || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .slice(0, 10)
    .join("-")
    .slice(0, 80)
    .replace(/-+$/, "") || "nota";
