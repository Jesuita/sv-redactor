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
    const reply = (name, input) => ({ model: "claude-opus-5-5", stop_reason: "tool_use", usage: { input_tokens: 2000 + photos * 300, output_tokens: 200 }, content: [{ type: "tool_use", id: "toolu_test", name, input }] });
    // Fotos (server/photos.js): qué buscar en cada lugar y, después, la segunda candidata de cada uno.
    if (tools[0]?.name === "elegir_fotos") {
      const places = [...(texts.match(/Lugares: (.+)/)?.[1] || "").matchAll(/"([^"]+)"/g)].map((match) => match[1]);
      return reply("elegir_fotos", { fotos: places.map((lugar, index) => ({ lugar, busqueda: lugar === "portada" ? "power lines" : "city street", epigrafe: lugar === "portada" ? "Un tendido eléctrico (prueba)." : `Una calle de barrio (prueba ${index}).`, despues_del_parrafo: lugar === "portada" ? 0 : index + 1 })) });
    }
    // Temas (server/topics.js): tres, uno de cada tipo, con la primera sección.
    const propose = tools.find((tool) => tool.name === "proponer_temas");
    if (propose) {
      const section = propose.input_schema.properties.temas.items.properties.seccion.enum[0];
      const soon = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
      return reply("proponer_temas", {
        temas: [
          { titulo: "Qué cambia con el nuevo recorrido del colectivo (tema de prueba)", por_que: "El municipio anunció cambios en el recorrido.", tipo: "actualidad", fecha: "", seccion: section, fuentes: [{ titulo: "Municipio", url: "https://municipio.invalid/colectivo" }] },
          { titulo: "Feria del libro en la plaza (tema de prueba)", por_que: "Empieza la semana que viene.", tipo: "agenda", fecha: soon, seccion: section, fuentes: [] },
          { titulo: "Cómo sacar el turno para la licencia de conducir (tema de prueba)", por_que: "Pregunta de siempre.", tipo: "servicio", fecha: "", seccion: section, fuentes: [] },
        ],
      });
    }
    // Posteos para redes (server/social.js): con el título de la nota.
    if (tools[0]?.name === "textos_para_redes") {
      const title = (texts.match(/Título: (.+)/) || [])[1] || "La nota";
      return reply("textos_para_redes", {
        titular: title.slice(0, 70),
        bajada: "Lo que hay que saber (prueba)",
        instagram: `${title}.

Texto para Instagram (prueba).

Nota completa en el sitio.

#prueba #zona`,
        facebook: `${title}. Texto para Facebook (prueba).

{link}`,
        x: `${title} (prueba) {link}`,
        whatsapp: `*${title}*
Texto para WhatsApp (prueba).
{link}`,
      });
    }
    // La entrada del boletín (server/newsletter.js).
    if (tools[0]?.name === "guardar_entrada") {
      const count = (texts.match(/^- \[/gm) || []).length;
      return reply("guardar_entrada", { asunto: "Lo que pasó estos días (prueba)", entrada: `Hola:\n\nEn este número, ${count} ${count === 1 ? "nota" : "notas"} de la redacción (entrada de prueba).\n\nQue tengas una buena semana.` });
    }
    if (tools[0]?.name === "elegir_entre_fotos") {
      const places = [...texts.matchAll(/Lugar "([^"]+)"/g)].map((match) => match[1]);
      return reply("elegir_entre_fotos", { elecciones: places.map((lugar, index) => ({ lugar, numero: index + 2, epigrafe: `Lo que se ve en la foto elegida para ${lugar} (prueba).` })) });
    }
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
      destacado: shorter ? "" : "Solo lo que dice el material: la IA no agrega datos",
      bloques: shorter
        ? [{ subtitulo: "", parrafos: [`Versión corta. ${subject}.`] }]
        : [
            { subtitulo: "", parrafos: [`${subject}, de acuerdo con la información que llegó a la redacción.`, "Este párrafo lo escribió la IA simulada para las pruebas."] },
            { subtitulo: "Qué se sabe", parrafos: ["Solo lo que dice el material: la IA no agrega datos."] },
          ],
      fotos: revising ? [] : photos ? [{ numero: 1, epigrafe: "La foto que llegó con el material (prueba).", despues_del_parrafo: 0 }, ...(photos > 1 ? [{ numero: 2, epigrafe: "La segunda foto del material (prueba).", despues_del_parrafo: 1 }] : [])] : [],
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
