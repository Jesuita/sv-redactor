/**
 * Claude simulado (server/ai.js): devuelve una noticia armada con lo que dice el material, sin llamar a la IA ni
 * gastar. Solo en local con AI_TEST_CLIENT=1 y sin ANTHROPIC_API_KEY (la prueba de navegador lo prende).
 */
export function createTestClient() {
  const create = async ({ messages, tools = [] }) => {
    // Un rato, como la IA de verdad: así las pruebas ven el botón girando.
    await new Promise((resolve) => setTimeout(resolve, Number(process.env.AI_TEST_DELAY_MS ?? 1200)));
    const content = messages[0].content;
    const texts = content.filter((part) => part.type === "text").map((part) => part.text).join("\n");
    const photos = content.filter((part) => part.type === "image").length;
    const material = (texts.match(/<material>\n?(?:Texto:\n)?([\s\S]*?)\n?<\/material>/) || [])[1] || "";
    const firstLine = material.split("\n").map((row) => row.trim()).find(Boolean) || "Novedad en la ciudad";
    const subject = firstLine.replace(/[.!¡]+$/g, "").slice(0, 70);
    const section = tools.find((tool) => tool.name === "guardar_noticia")?.input_schema.properties.seccion.enum[0] || "";
    const revising = /Esta es la nota como está ahora/.test(texts);
    const shorter = /más corta/.test(texts);
    const newTitles = /tres títulos nuevos/.test(texts);
    const current = (texts.match(/Título: (.+)/) || [])[1] || "";
    const input = {
      formato: shorter ? "breve" : "noticia",
      seccion: section,
      volanta: "Prueba",
      titulos: newTitles ? [`Otro título: ${subject}`, `Segundo título nuevo: ${subject}`, `Tercer título nuevo: ${subject}`] : revising && current ? [current] : [`${subject} (noticia de prueba)`, `Lo que se sabe: ${subject}`, `${subject}: los detalles`],
      copete: `Según el material recibido, ${subject.charAt(0).toLowerCase()}${subject.slice(1)}. Es una noticia de prueba escrita sin IA.`,
      bloques: shorter
        ? [{ subtitulo: "", parrafos: [`Versión corta. ${subject}.`] }]
        : [
            { subtitulo: "", parrafos: [`${subject}, de acuerdo con la información que llegó a la redacción.`, "Este párrafo lo escribió la IA simulada para las pruebas."] },
            { subtitulo: "Qué se sabe", parrafos: ["Solo lo que dice el material: la IA no agrega datos."] },
          ],
      fotos: photos ? [{ numero: 1, epigrafe: "La foto que llegó con el material (prueba)." }] : [],
      falta_confirmar: revising ? ["Confirmar la fecha exacta del anuncio."] : ["Confirmar la fecha exacta del anuncio.", "Falta la palabra de la otra parte."],
      fuentes: [],
    };
    return {
      model: "claude-opus-5-5",
      stop_reason: "tool_use",
      usage: { input_tokens: 5000 + photos * 1500, output_tokens: 900 },
      content: [{ type: "tool_use", id: "toolu_test", name: "guardar_noticia", input }],
    };
  };
  return { beta: { messages: { create } } };
}
