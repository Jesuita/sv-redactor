/**
 * El archivo de la redacción: todas las notas con buscador y filtros (estado, sección, autor y fechas). Los filtros
 * quedan en la dirección (/p/{publicación}/archivo?q=…&estado=…), así se puede volver atrás o compartir la búsqueda.
 */

let h; // { api, esc, go, show }
export const setArchiveHelpers = (helpers) => (h = helpers);

const STATUS_LABELS = { draft: "Borrador", review: "Para revisar", published: "Publicada", discarded: "Descartada" };
const STATUS_CLASS = { draft: "st-draft", review: "st-review", published: "st-published", discarded: "st-discarded" };
// El nombre en la dirección y el que espera la API.
const FILTERS = [
  ["q", "q"],
  ["estado", "status"],
  ["seccion", "section"],
  ["autor", "author"],
  ["desde", "from"],
  ["hasta", "to"],
];

const shortDate = (value) => (value ? new Date(value).toLocaleDateString("es-AR", { day: "numeric", month: "short", year: "numeric" }) : "");

function rowHtml(pub, item) {
  const color = pub.sections.find((section) => section.name === item.section)?.color || "#57606a";
  return `<li class="archive-item">
    <a class="archive-main" href="/p/${pub.id}/nota/${item.id}" data-go>
      <span class="archive-meta">
        <span class="status ${STATUS_CLASS[item.status]}">${STATUS_LABELS[item.status]}</span>
        ${item.section ? `<span class="chip" style="background:${h.esc(color)}">${h.esc(item.section)}</span>` : ""}
        <span class="muted small">${h.esc(shortDate(item.publishedAt || item.updatedAt))}${item.author ? ` · ${h.esc(item.author)}` : ""}${item.pending && item.status !== "published" ? ` · ${item.pending} sin confirmar` : ""}</span>
      </span>
      <b class="archive-title">${h.esc(item.title || "(sin título)")}</b>
      ${item.summary ? `<span class="archive-summary">${h.esc(item.summary)}</span>` : ""}
    </a>
    ${item.publicUrl ? `<a class="small archive-public" href="${h.esc(item.publicUrl)}" target="_blank" rel="noopener">Ver publicada ↗</a>` : ""}
  </li>`;
}

export async function renderArchive(main, pub) {
  const url = new URL(location.href);
  const value = (name) => url.searchParams.get(name) || "";
  main.innerHTML = `
    <div class="desk-head"><div><span class="kicker">${h.esc(pub.name)}</span><h1>Archivo</h1></div></div>
    <form class="card archive-filters" id="filters" role="search">
      <div class="field grow"><label for="aq">Buscar</label><input id="aq" name="q" type="search" maxlength="100" value="${h.esc(value("q"))}" placeholder="Palabras del título, el copete o el cuerpo"></div>
      <div class="row">
        <div class="field"><label for="aestado">Estado</label><select id="aestado" name="estado">
          <option value="">Todas</option>
          ${Object.entries(STATUS_LABELS).map(([id, label]) => `<option value="${id}"${value("estado") === id ? " selected" : ""}>${label}s</option>`).join("")}
          <option value="any"${value("estado") === "any" ? " selected" : ""}>Todas y descartadas</option>
        </select></div>
        <div class="field"><label for="aseccion">Sección</label><select id="aseccion" name="seccion"><option value="">Todas</option>${pub.sections
          .map((section) => `<option${value("seccion") === section.name ? " selected" : ""}>${h.esc(section.name)}</option>`)
          .join("")}</select></div>
        <div class="field"><label for="aautor">Autor</label><select id="aautor" name="autor"><option value="">Todos</option></select></div>
        <div class="field"><label for="adesde">Desde</label><input id="adesde" name="desde" type="date" value="${h.esc(value("desde"))}"></div>
        <div class="field"><label for="ahasta">Hasta</label><input id="ahasta" name="hasta" type="date" value="${h.esc(value("hasta"))}"></div>
      </div>
      <div class="actions"><button class="primary" type="submit">Buscar</button><button class="secondary" type="button" id="clear">Limpiar</button></div>
    </form>
    <div id="msg" class="notice"></div>
    <p class="muted small" id="count"></p>
    <ul class="archive-list" id="results"></ul>
    <div class="actions center"><button class="secondary" type="button" id="more" hidden>Ver más</button></div>`;

  const form = main.querySelector("#filters");
  const list = main.querySelector("#results");
  const more = main.querySelector("#more");
  const msg = main.querySelector("#msg");
  let loaded = 0;

  const apiQuery = (offset) => {
    const params = new URLSearchParams();
    for (const [name, apiName] of FILTERS) if (value(name)) params.set(apiName, value(name));
    if (offset) params.set("offset", String(offset));
    return params.toString();
  };

  const load = async (offset = 0, button = null) => {
    try {
      const data = await h.api(`/api/publications/${pub.id}/articles?${apiQuery(offset)}`, { button });
      if (data.authors) {
        main.querySelector("#aautor").innerHTML = `<option value="">Todos</option>${data.authors
          .map((author) => `<option value="${h.esc(author.id)}"${value("autor") === author.id ? " selected" : ""}>${h.esc(author.name)}</option>`)
          .join("")}`;
      }
      if (!offset) list.innerHTML = "";
      list.insertAdjacentHTML("beforeend", data.items.map((item) => rowHtml(pub, item)).join(""));
      loaded = offset + data.items.length;
      const filtered = FILTERS.some(([name]) => value(name));
      main.querySelector("#count").textContent = data.total
        ? `${data.total} ${data.total === 1 ? "nota" : "notas"}${loaded < data.total ? ` · mostrando ${loaded}` : ""}`
        : filtered
          ? "No hay notas con esa búsqueda."
          : "Todavía no hay notas.";
      more.hidden = loaded >= data.total;
    } catch (error) {
      h.show(msg, error.message);
    }
  };

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const params = new URLSearchParams();
    for (const [name] of FILTERS) {
      const input = form.elements[name];
      if (input?.value.trim()) params.set(name, input.value.trim());
    }
    const query = params.toString();
    h.go(`/p/${pub.id}/archivo${query ? `?${query}` : ""}`, { replace: true });
  });
  main.querySelector("#clear").addEventListener("click", () => h.go(`/p/${pub.id}/archivo`, { replace: true }));
  more.addEventListener("click", () => load(loaded, more));
  await load();
}
