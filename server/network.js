/**
 * La red (REDACTIA_WORK_PLAN.md, etapa 7): las publicaciones que están en la red ven las notas que publican las demás y
 * pueden escribir su propia versión, con su voz y para su público, sin copiar el texto (como "Usar esta nota" de Brykko).
 * La nota original llega a la IA como material; la versión queda como borrador, con la original en sus fuentes.
 */

/** Cuántos días hacia atrás se ven las notas de la red. */
export const NETWORK_DAYS = 30;

const day = (value) => new Date(value).toLocaleDateString("es-AR", { day: "numeric", month: "long", year: "numeric" });

/** La nota de otra publicación como material: arranca por el título (así se reconoce en la bandeja). */
export function networkMaterialText(article, source, url = "") {
  return [
    article.title,
    `Nota publicada por ${source.name}${source.zone ? ` (cubre ${source.zone})` : ""} el ${day(article.publishedAt)}${url ? `: ${url}` : ""}.`,
    article.kicker ? `Volanta: ${article.kicker}` : "",
    article.summary ? `Copete: ${article.summary}` : "",
    `Cuerpo:\n${article.body}`,
    article.sources?.length ? `Sus fuentes:\n${article.sources.map((item) => `- ${item.title || item.url}: ${item.url}`).join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** La nota original va primero en las fuentes de la versión, sin repetir. */
export function versionSources(sources = [], original) {
  const list = [original, ...sources.filter((item) => item.url !== original.url)];
  return list.slice(0, 10);
}

/** La portada de la original, para la versión: el crédito se conserva y, si no tenía, es de la publicación original. */
export function coverForVersion(article, file, source) {
  const cover = article.photos?.[0];
  if (!cover || !file) return null;
  return {
    source: file.source === "pixabay" ? "pixabay" : "upload",
    sourceRef: `red:${file.id}`,
    name: file.name || "",
    mime: file.mime,
    data: file.data,
    // Si ya está en Cloudinary, la copia usa la misma foto (no se sube dos veces).
    size: file.size ?? null,
    storageUrl: file.storageUrl || "",
    storageId: file.storageId || "",
    width: file.width ?? null,
    height: file.height ?? null,
    credit: file.credit || cover.credit || source.name,
    creditUrl: file.creditUrl || cover.creditUrl || "",
    caption: cover.caption || file.caption || "",
  };
}
