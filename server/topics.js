/**
 * Temas y agenda (REDACTIA_WORK_PLAN.md, etapa 5), como los temas de la semana de Brykko pero mirando la zona de cada
 * publicación: Claude busca en la web qué está pasando y qué viene, y propone temas para producción propia, cada uno
 * con por qué ahora, su sección y sus fuentes. Una persona elige cuál escribir (server/ai.js, modo "topic").
 * Aquí no hay base de datos.
 */
import { MODEL, runTool, searchTool } from "./ai.js";
import { LANGUAGES } from "./publications.js";

export const TOPIC_KINDS = { actualidad: "Actualidad", agenda: "Agenda", servicio: "Servicio" };

export function proposeTool(sections) {
  return {
    name: "proponer_temas",
    description: "Guarda los temas propuestos. Llamala una sola vez, al final.",
    strict: true,
    input_schema: {
      type: "object",
      additionalProperties: false,
      required: ["temas"],
      properties: {
        temas: {
          type: "array",
          description: "De 6 a 8 temas, el más oportuno primero.",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["titulo", "por_que", "tipo", "fecha", "seccion", "fuentes"],
            properties: {
              titulo: { type: "string", description: "Un título posible para la nota, informativo (hasta 90 letras)." },
              por_que: { type: "string", description: "Por qué ahora y qué gana quien la lea, en una o dos oraciones. Solo con lo que encontraste." },
              tipo: {
                type: "string",
                enum: Object.keys(TOPIC_KINDS),
                description: "actualidad: algo que pasó o se está discutiendo y merece una nota propia o un seguimiento; agenda: algo que va a pasar (un evento, un vencimiento, una obra que empieza), con su fecha; servicio: información útil de siempre para la gente de la zona.",
              },
              fecha: { type: "string", description: "Para la agenda, el día en que pasa (AAAA-MM-DD). Vacío si no es agenda o no se sabe." },
              seccion: { type: "string", enum: sections.map((section) => section.name) },
              fuentes: {
                type: "array",
                description: "Las páginas que encontraste y que justifican el tema. Vacía solo si es de servicio.",
                items: { type: "object", additionalProperties: false, required: ["titulo", "url"], properties: { titulo: { type: "string" }, url: { type: "string" } } },
              },
            },
          },
        },
      },
    },
  };
}

export function proposeSystem(pub) {
  const zone = pub.zone || "la zona que cubre";
  return `Sos el editor de ${pub.name}, un medio de ${zone}. Escribís en ${LANGUAGES[pub.language] || LANGUAGES["es-AR"]}.${pub.audience ? `\nQuién lo lee: ${pub.audience}` : ""}

Buscá en la web qué está pasando y qué va a pasar en ${zone} y proponé temas para que la redacción produzca notas propias:
- Actualidad: lo que pasó en los últimos días o se está discutiendo (municipio, servicios, obras, educación, salud, seguridad vial, economía local, clubes, cultura). Preferí lo que se puede ampliar o seguir con una nota propia.
- Agenda: lo que viene en las próximas dos semanas (eventos, fechas de pago o vencimientos, cortes programados, inscripciones, sesiones del concejo), con su fecha.
- Servicio: información útil de siempre para la gente de la zona (trámites, cómo hacer algo, a quién recurrir), según la época del año.
- Al menos la mitad, de actualidad o agenda, con su fuente. Variá las secciones.
- Preferí fuentes locales (el municipio, medios de la zona, instituciones). Nada de datos inventados: si no lo encontraste, no lo uses.
- No repitas notas ya publicadas ni temas ya propuestos.

Al terminar, llamá a proponer_temas. No escribas la lista fuera de la herramienta.`;
}

const todayText = (today) => today.toLocaleDateString("es-AR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "America/Argentina/Buenos_Aires" });

const line = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

export function cleanTopics(input, sections = []) {
  return (Array.isArray(input?.temas) ? input.temas : [])
    .map((item) => ({
      title: line(item?.titulo, 160),
      why: line(item?.por_que, 500),
      kind: TOPIC_KINDS[item?.tipo] ? item.tipo : "actualidad",
      date: /^\d{4}-\d{2}-\d{2}$/.test(item?.fecha || "") ? item.fecha : null,
      section: sections.some((section) => section.name === item?.seccion) ? item.seccion : sections[0]?.name || "",
      sources: (Array.isArray(item?.fuentes) ? item.fuentes : [])
        .map((source) => ({ title: line(source?.titulo, 160), url: line(source?.url, 500) }))
        .filter((source) => /^https?:\/\//.test(source.url))
        .slice(0, 4),
    }))
    .filter((item) => item.title)
    .slice(0, 8);
}

/**
 * Temas propuestos para la publicación: { topics: [{ title, why, kind, date, section, sources }], usage, model, costUsd }.
 * `recent`: títulos publicados y temas ya propuestos, para no repetir.
 */
export async function proposeTopics({ apiKey, createClient, model = MODEL, publication, recent = [], today = new Date() }) {
  const result = await runTool({
    apiKey,
    createClient,
    model,
    effort: "low",
    maxTokens: 8000,
    toolName: "proponer_temas",
    empty: "La IA no propuso temas. Probá de nuevo.",
    system: proposeSystem(publication),
    tools: [searchTool(publication, 8), proposeTool(publication.sections)],
    messages: [
      {
        role: "user",
        content: [
          {
            type: "text",
            text: `Hoy es ${todayText(today)}. Proponé los temas de esta semana.\n\nYa publicados o propuestos (no los repitas):\n${recent.slice(0, 60).map((title) => `- ${title}`).join("\n") || "- (ninguno todavía)"}`,
          },
        ],
      },
    ],
  });
  const topics = cleanTopics(result.input, publication.sections);
  if (!topics.length) throw Object.assign(new Error("La IA no propuso temas. Probá de nuevo."), { usage: result.usage, costUsd: result.costUsd });
  return { topics, usage: result.usage, model: result.model, costUsd: result.costUsd };
}

/** El tema como material para escribir la nota (server/ai.js, modo "topic"). */
export function topicMaterialText(topic) {
  return [
    `Tema propuesto: ${topic.title}`,
    topic.why ? `Por qué ahora: ${topic.why}` : "",
    topic.date ? `Fecha: ${topic.date}` : "",
    `Tipo: ${TOPIC_KINDS[topic.kind] || topic.kind}`,
  ]
    .filter(Boolean)
    .join("\n");
}
