/**
 * Las fotos de las notas (REDACTIA_WORK_PLAN.md, etapa 3a), como en el blog de Brykko pero para noticias:
 *
 * - Primero van las fotos del material (las elige la IA al escribir).
 * - Si faltan, se buscan en un banco (Pixabay): la IA dice qué buscar, mira hasta 8 candidatas por lugar y elige la
 *   que mejor ilustra, con un epígrafe según lo que se ve. Esas fotos salen marcadas "Imagen ilustrativa" y con su
 *   crédito, y cada sección decide si las usa (Policiales no).
 * - Cada foto de adentro va después del párrafo que ilustra (`after`); el editor la puede mover.
 *
 * Pixabay pide guardar las búsquedas 24 horas y no mostrar sus fotos desde su sitio: se bajan y quedan en la
 * biblioteca de la publicación. Unsplash queda afuera hasta revisar sus condiciones para un servicio de terceros.
 */
import { deflateSync, crc32 } from "node:zlib";
import Anthropic from "@anthropic-ai/sdk";
import { MODEL, costUsd } from "./ai.js";

const CANDIDATES = 8;
const PER_PAGE = 24;
const CACHE_MS = 24 * 60 * 60 * 1000;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const PIXABAY_HOSTS = new Set(["pixabay.com", "cdn.pixabay.com"]);
const cache = new Map();

const text = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** Cuántas fotos lleva una nota según su formato: la portada y las de adentro. */
export const PHOTO_SLOTS = { breve: 0, noticia: 1, nota: 2 };

/** Los párrafos del cuerpo (sin subtítulos), como los cuenta la página para ubicar las fotos. */
export const paragraphs = (body) => String(body || "").split(/\n\s*\n/).map((block) => block.trim()).filter((block) => block && !block.startsWith("## "));

/** El crédito de una foto de banco: "Ana en Pixabay" y el link a su página. */
export function pixabayCredit(photo) {
  return { credit: photo.author ? `${text(photo.author, 80)} en Pixabay` : "Pixabay", creditUrl: /^https:\/\/pixabay\.com\//.test(photo.authorUrl || "") ? photo.authorUrl : "https://pixabay.com/" };
}

// ---------- Pixabay ----------

export const pixabayKey = (env = process.env) => String(env.PIXABAY_API_KEY || "").trim();

/** De la respuesta de Pixabay: fotos apaisadas de al menos 1.200 de ancho, con lo que hace falta para elegir. */
export function mapPixabay(payload) {
  return (payload?.hits || [])
    .filter((hit) => hit && /^https:\/\//.test(hit.largeImageURL || "") && Number(hit.imageWidth) >= Number(hit.imageHeight) && Number(hit.imageWidth) >= 1200)
    .map((hit) => ({
      id: String(hit.id),
      provider: "pixabay",
      preview: hit.webformatURL || hit.previewURL || hit.largeImageURL,
      source: hit.largeImageURL,
      width: Number(hit.imageWidth),
      height: Number(hit.imageHeight),
      tags: text(hit.tags, 160),
      author: text(hit.user, 80),
      authorUrl: hit.user && hit.user_id ? `https://pixabay.com/users/${encodeURIComponent(hit.user)}-${hit.user_id}/` : "",
      url: hit.pageURL || "",
    }));
}

const SPANISH = /[áéíóúñ¿]|\b(de|del|la|las|el|los|una|un|con|para|en|y)\b/i;

async function pixabayRequest(params, { apiKey, fetchImpl, now }) {
  const key = JSON.stringify(params);
  const cached = cache.get(key);
  if (cached && now - cached.at < CACHE_MS) return cached.value;
  const query = new URLSearchParams({ key: apiKey, image_type: "photo", safesearch: "true", ...params });
  const response = await fetchImpl(`https://pixabay.com/api/?${query}`, { signal: AbortSignal.timeout(10_000) });
  if (response.status === 400 && Number(params.page) > 1) return { hits: [], totalHits: 0 };
  if (!response.ok) throw Object.assign(new Error(response.status === 429 ? "Se usaron muchas búsquedas de fotos en este momento. Probá en un rato." : "No pudimos traer las fotos. Probá de nuevo."), { status: response.status === 429 ? 429 : 502 });
  const value = await response.json();
  cache.set(key, { at: now, value });
  return value;
}

/** El banco de Pixabay: buscar, traer una foto por su número y bajarla. */
export function pixabayBank({ apiKey = pixabayKey(), fetchImpl = fetch, now = () => Date.now() } = {}) {
  const get = (url) => {
    const parsed = new URL(url);
    // Solo fotos de Pixabay: el servidor no va a buscar a cualquier dirección.
    if (parsed.protocol !== "https:" || !PIXABAY_HOSTS.has(parsed.hostname)) throw new Error("Esa foto no es de Pixabay.");
    return fetchImpl(parsed, { signal: AbortSignal.timeout(15_000), redirect: "error" });
  };
  const load = async (url, max) => {
    const response = await get(url);
    const mime = String(response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (!response.ok || !IMAGE_TYPES.includes(mime)) throw new Error("No se pudo bajar la foto.");
    const data = Buffer.from(await response.arrayBuffer());
    if (!data.length || data.length > max) throw new Error("La foto pesa demasiado.");
    return { mime, data };
  };
  return {
    name: "Pixabay",
    async search(query, page = 1) {
      const q = text(query, 90);
      if (!q) return { photos: [], more: false };
      const pageNumber = Math.min(Math.max(Number.parseInt(page, 10) || 1, 1), 10);
      const payload = await pixabayRequest({ q, lang: SPANISH.test(q) ? "es" : "en", orientation: "horizontal", min_width: "1200", order: "popular", per_page: String(PER_PAGE), page: String(pageNumber) }, { apiKey, fetchImpl, now: now() });
      return { photos: mapPixabay(payload), more: pageNumber * PER_PAGE < Math.min(Number(payload.totalHits) || 0, 500) };
    },
    async byId(id) {
      if (!/^\d{1,12}$/.test(String(id))) return null;
      const payload = await pixabayRequest({ id: String(id) }, { apiKey, fetchImpl, now: now() });
      return mapPixabay(payload)[0] || null;
    },
    async download(photo) {
      const { mime, data } = await load(photo.source, 6_000_000);
      return { mime, data, width: photo.width || null, height: photo.height || null };
    },
    async preview(photo) {
      try {
        const { mime, data } = await load(photo.preview, 1_500_000);
        return { mediaType: mime, data: data.toString("base64") };
      } catch {
        return null;
      }
    },
  };
}

// ---------- Banco de prueba ----------

/** Un PNG de un color, con una franja: para las pruebas (sin salir a internet). */
export function testPng(width, height, [r, g, b]) {
  const row = Buffer.alloc(1 + width * 3);
  const rows = [];
  for (let y = 0; y < height; y += 1) {
    const stripe = y > height * 0.6 && y < height * 0.75;
    for (let x = 0; x < width; x += 1) row.set(stripe ? [255, 255, 255] : [r, g, b], 1 + x * 3);
    rows.push(Buffer.from(row));
  }
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}

const TEST_COLORS = [[31, 111, 235], [26, 127, 55], [154, 103, 0], [130, 80, 223], [191, 57, 137], [10, 126, 164], [210, 58, 47], [87, 96, 106]];

/** Un banco falso con 8 fotos de colores, para las pruebas y el e2e. */
export function testBank() {
  const photo = (index, query) => ({
    id: String(1000 + index),
    provider: "pixabay",
    preview: `data:image/png;base64,${testPng(160, 100, TEST_COLORS[index]).toString("base64")}`,
    source: `test:${index}`,
    width: 1280,
    height: 800,
    tags: `${query}, prueba ${index + 1}`,
    author: `Fotógrafa ${index + 1}`,
    authorUrl: `https://pixabay.com/users/prueba-${index + 1}/`,
    url: "",
  });
  return {
    name: "Pixabay",
    async search(query) {
      return { photos: TEST_COLORS.map((_, index) => photo(index, text(query, 40))), more: false };
    },
    async byId(id) {
      const index = Number(id) - 1000;
      return index >= 0 && index < TEST_COLORS.length ? photo(index, "prueba") : null;
    },
    async download(item) {
      const index = Number(item.id) - 1000;
      return { mime: "image/png", data: testPng(640, 400, TEST_COLORS[index] || TEST_COLORS[0]), width: 640, height: 400 };
    },
    async preview(item) {
      return { mediaType: "image/png", data: item.preview.split(",")[1] };
    },
  };
}

/** El banco que se usa: Pixabay con su clave; el de prueba en local con la IA simulada; si no, ninguno. */
export function photoBank(env = process.env) {
  if (pixabayKey(env)) return pixabayBank({ apiKey: pixabayKey(env) });
  if (env.AI_TEST_CLIENT === "1" && !env.VERCEL) return testBank();
  return null;
}

// ---------- La IA: qué buscar y cuál elegir ----------

const PLAN_TOOL = {
  name: "elegir_fotos",
  description: "Guarda qué fotos buscar para la nota. Llamala una sola vez.",
  strict: true,
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["fotos"],
    properties: {
      fotos: {
        type: "array",
        description: "Una por cada lugar pedido, en el mismo orden.",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["lugar", "busqueda", "epigrafe", "despues_del_parrafo"],
          properties: {
            lugar: { type: "string", description: "El lugar, tal como aparece en el pedido (\"portada\", \"texto 1\", \"texto 2\")." },
            busqueda: { type: "string", description: "2 a 4 palabras en inglés para buscar en un banco de fotos." },
            epigrafe: { type: "string", description: "Qué muestra la imagen, en general: una oración corta, sin decir que es el lugar o la gente de la noticia." },
            despues_del_parrafo: { type: "integer", description: "Para las fotos de adentro, el número del párrafo después del cual va. 0 para la portada." },
          },
        },
      },
    },
  },
};

const CHOOSE_TOOL = {
  name: "elegir_entre_fotos",
  description: "Guarda la foto elegida para cada lugar de la nota. Llamala una sola vez.",
  strict: true,
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["elecciones"],
    properties: {
      elecciones: {
        type: "array",
        description: "Una por cada lugar, en el mismo orden.",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["lugar", "numero", "epigrafe"],
          properties: {
            lugar: { type: "string", description: "El lugar, tal como aparece en el pedido." },
            numero: { type: "integer", description: "El número de la foto elegida. 0 si ninguna sirve." },
            epigrafe: { type: "string", description: "Qué se ve de verdad en la foto elegida, en una oración corta, sin decir que es el lugar o la gente de la noticia." },
          },
        },
      },
    },
  },
};

const RULES = `Estas fotos son de un banco gratuito y salen marcadas "Imagen ilustrativa": no muestran el hecho real, solo acompañan.
- Escenas genéricas que existan en un banco: un tendido eléctrico, una calle de barrio, un aula, un hospital por fuera, una urna, una cancha de fútbol, billetes, un colectivo, una ruta, una plaza, papeles y una calculadora.
- Nunca una persona reconocible en primer plano que parezca protagonista del hecho, ni un lugar que se haga pasar por el lugar real, ni nada que sugiera que alguien concreto hizo algo.
- Nada de tragedias explícitas, armas, sangre, chicos identificables ni marcas comerciales.
- Que parezca posible en Argentina: evitá nieve, carteles en otro idioma o autos y casas típicamente estadounidenses si hay otra opción.`;

const planSystem = (pub) => `Sos el editor de fotografía de ${pub.name}${pub.zone ? `, un medio de ${pub.zone}` : ""}. La nota no tiene fotos propias para algunos lugares y hay que buscar fotos en un banco.

${RULES}

- Búsqueda: 2 a 4 palabras en inglés, simples ("power lines", "school classroom", "football stadium empty").
- Epígrafe: una oración corta en castellano que dice qué muestra la imagen ("Un tendido eléctrico de media tensión."), sin inventar lugares ni personas.
- Las fotos de adentro van después del párrafo que ilustran (los párrafos vienen numerados), cada una en un lugar distinto, separadas y no pegadas a la portada.
- Si la nota tiene pocas palabras o el tema no se puede ilustrar sin confundir, poné "" en la búsqueda de ese lugar.

Respondé solo llamando a elegir_fotos, una vez.`;

const CHOOSE_SYSTEM = `Sos el editor de fotografía de un diario. Para cada lugar de una nota te muestran varias fotos candidatas numeradas, de un banco gratuito. Elegí la que mejor acompaña lo que dice la nota en ese lugar.

${RULES}
- Que se vea bien: nítida, luminosa, sin texto encima, sin marcas de agua ni montajes raros. La portada tiene que funcionar a lo ancho y en una tarjeta chica.
- No elijas la misma foto para dos lugares. Si ninguna candidata sirve, poné 0: es mejor sin foto que con una que confunde.
- El epígrafe dice lo que de verdad se ve en la foto elegida.

Respondé solo llamando a elegir_entre_fotos, una vez.`;

async function askClaude({ apiKey, createClient, model = MODEL, system, tools, content }) {
  const client = createClient ? createClient({ apiKey }) : new Anthropic({ apiKey, timeout: 90_000, maxRetries: 1 });
  const response = await client.beta.messages.create({
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    model,
    max_tokens: 2000,
    output_config: { effort: "low" },
    system,
    tools,
    // Opus 5.5 no acepta forzar la herramienta (400): se pide en el mensaje y `strict` asegura el formato.
    tool_choice: { type: "auto" },
    messages: [{ role: "user", content }],
  });
  const usage = { inputTokens: response.usage?.input_tokens || 0, outputTokens: response.usage?.output_tokens || 0, searches: 0 };
  const call = response.content.find((block) => block.type === "tool_use" && block.name === tools[0].name);
  return { input: call?.input || null, usage, costUsd: costUsd(response.model || model, usage), refused: response.stop_reason === "refusal" };
}

const numbered = (body) => paragraphs(body).map((paragraph, index) => `[${index + 1}] ${paragraph}`).join("\n\n").slice(0, 8000);

/**
 * Busca, elige y baja las fotos que le faltan a una nota. `slots`: [{ key: "cover" | "inner:N", label }].
 * `bank`: photoBank(). `ai`: { apiKey, createClient } (si la IA no puede elegir, va la primera candidata de cada búsqueda).
 * `store(photo, downloaded)` guarda la foto y devuelve su archivo { id, credit, creditUrl }.
 * Devuelve { photos: [{ fileId, caption, after, credit, creditUrl, illustrative }], costUsd, usage }.
 */
export async function illustrate({ publication, article, slots, bank, ai, store, avoid = [] }) {
  const usage = { inputTokens: 0, outputTokens: 0, searches: 0 };
  let cost = 0;
  const add = (result) => {
    usage.inputTokens += result.usage.inputTokens;
    usage.outputTokens += result.usage.outputTokens;
    cost += result.costUsd;
  };
  const count = paragraphs(article.body).length;
  // 1. Qué buscar.
  const plan = await askClaude({
    ...ai,
    system: planSystem(publication),
    tools: [PLAN_TOOL],
    content: [{ type: "text", text: `Lugares: ${slots.map((slot) => `"${slot.label}"`).join(", ")}.\n\nSección: ${article.section}\nVolanta: ${article.kicker}\nTítulo: ${article.title}\nCopete: ${article.summary}\n\nPárrafos:\n${numbered(article.body)}` }],
  });
  add(plan);
  if (!plan.input) throw Object.assign(new Error(plan.refused ? "La IA no quiso elegir fotos para esta nota. Elegilas a mano." : "La IA no dijo qué fotos buscar. Probá de nuevo."), { usage, costUsd: cost });
  const asked = Array.isArray(plan.input.fotos) ? plan.input.fotos : [];
  const planned = slots
    .map((slot, position) => {
      const item = asked.find((entry) => text(entry?.lugar, 40).toLowerCase() === slot.label) || asked[position];
      const after = slot.key === "cover" ? null : Math.min(Math.max(Number.parseInt(item?.despues_del_parrafo, 10) || 0, 1), Math.max(count, 1));
      return { ...slot, query: text(item?.busqueda, 80), caption: text(item?.epigrafe, 240), after };
    })
    .filter((slot) => slot.query);
  // 2. Las candidatas de cada lugar (sin las fotos que ya usa la nota ni las portadas de otras notas).
  const skip = new Set(avoid);
  for (const slot of planned) {
    try {
      slot.candidates = ((await bank.search(slot.query)).photos || []).filter((photo) => !skip.has(`pixabay:${photo.id}`)).slice(0, CANDIDATES);
    } catch (error) {
      console.warn("Fotos:", slot.query, error?.message || error);
      slot.candidates = [];
    }
    slot.candidates = (await Promise.all(slot.candidates.map(async (photo) => ({ ...photo, image: await bank.preview(photo) })))).filter((photo) => photo.image);
  }
  const usable = planned.filter((slot) => slot.candidates.length);
  if (!usable.length) return { photos: [], usage, costUsd: cost };
  // 3. La IA mira y elige.
  const content = [{ type: "text", text: `La nota:\nTítulo: ${article.title}\nCopete: ${article.summary}\n\n${paragraphs(article.body).join("\n\n").slice(0, 3000)}` }];
  for (const slot of usable) {
    content.push({ type: "text", text: `\nLugar "${slot.label}". Lo que se buscaba: ${slot.caption || slot.query}. Candidatas:` });
    slot.candidates.forEach((photo, index) => {
      content.push({ type: "text", text: `Foto ${index + 1}${photo.tags ? ` (etiquetas: ${photo.tags})` : ""}:` });
      content.push({ type: "image", source: { type: "base64", media_type: photo.image.mediaType, data: photo.image.data } });
    });
  }
  let choices = null;
  try {
    const chosen = await askClaude({ ...ai, system: CHOOSE_SYSTEM, tools: [CHOOSE_TOOL], content });
    add(chosen);
    const list = Array.isArray(chosen.input?.elecciones) ? chosen.input.elecciones : null;
    if (list) {
      choices = {};
      usable.forEach((slot, position) => {
        const found = list.find((item) => text(item?.lugar, 40).toLowerCase() === slot.label) || list[position];
        const number = Number.parseInt(found?.numero, 10);
        choices[slot.key] = { photo: number >= 1 && number <= slot.candidates.length ? slot.candidates[number - 1] : null, caption: text(found?.epigrafe, 240) };
      });
    }
  } catch (error) {
    console.warn("Fotos: la IA no pudo elegir; van las primeras de cada búsqueda.", error?.message || error);
  }
  // 4. Bajar y guardar las elegidas, sin repetir.
  const used = new Set();
  const photos = [];
  for (const slot of usable) {
    let { photo, caption } = choices ? choices[slot.key] : { photo: slot.candidates[0], caption: "" };
    if (!photo) continue;
    if (used.has(photo.id)) {
      photo = slot.candidates.find((item) => !used.has(item.id));
      caption = "";
      if (!photo) continue;
    }
    used.add(photo.id);
    try {
      const file = await store(photo, await bank.download(photo), caption || slot.caption);
      photos.push({ slot: slot.key, fileId: file.id, caption: caption || slot.caption, after: slot.after, credit: file.credit, creditUrl: file.creditUrl, illustrative: true });
    } catch (error) {
      console.warn("Fotos: no se pudo guardar", photo.id, error?.message || error);
    }
  }
  return { photos, usage, costUsd: Number(cost.toFixed(4)) };
}

/** Qué lugares le faltan a la nota: la portada si no tiene fotos, y las de adentro según su formato. */
export function missingSlots(article) {
  const has = (article.photos || []).length;
  const inner = Math.max(0, (PHOTO_SLOTS[article.format] ?? 1) - Math.max(0, has - 1));
  const slots = [];
  if (!has) slots.push({ key: "cover", label: "portada" });
  for (let index = 0; index < inner; index += 1) slots.push({ key: `inner:${index}`, label: `texto ${index + 1}` });
  return slots;
}
