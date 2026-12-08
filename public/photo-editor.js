/**
 * Las fotos de una nota en el editor (REDACTIA_WORK_PLAN.md, etapa 3a): la lista de las que van (la primera es la
 * portada; las demás, después del párrafo que se elija), y cómo agregar más: del material, de la biblioteca de la
 * publicación, de Pixabay o subiendo una. Además, "Buscar fotos con la IA" para lo que falta.
 */
import { creditHtml } from "./article-view.js";

const fileUrl = (id) => `/api/files/${id}`;
const paragraphs = (body) => String(body || "").split(/\n\s*\n/).map((block) => block.trim()).filter((block) => block && !block.startsWith("## "));
const short = (value, max = 48) => (value.length > max ? `${value.slice(0, max).trim()}…` : value);

/** Las opciones de lugar para una foto de adentro: "Automático" o después de cada párrafo. */
function placeOptions(h, body, after) {
  const list = paragraphs(body);
  const options = [`<option value="">Lugar automático</option>`];
  list.forEach((text, index) => options.push(`<option value="${index + 1}"${Number(after) === index + 1 ? " selected" : ""}>Después del párrafo ${index + 1}: «${h.esc(short(text.replace(/\*\*/g, "")))}»</option>`));
  if (Number(after) > list.length) options.push(`<option value="${Number(after)}" selected>Al final</option>`);
  return options.join("");
}

function itemHtml(h, photo, index, body, canEdit) {
  const dis = canEdit ? "" : "disabled";
  return `<li class="note-photo" data-file="${h.esc(photo.fileId)}" data-credit="${h.esc(photo.credit || "")}" data-credit-url="${h.esc(photo.creditUrl || "")}" data-illustrative="${photo.illustrative ? "1" : ""}">
    <img src="${fileUrl(photo.fileId)}" alt="" loading="lazy">
    <div class="note-photo-fields">
      <div class="note-photo-top">
        ${index === 0 ? `<span class="badge">Portada</span>` : `<select data-after aria-label="Dónde va la foto" ${dis}>${placeOptions(h, body, photo.after)}</select>`}
        ${creditHtml(photo)}
      </div>
      <input data-caption placeholder="Epígrafe: qué se ve" maxlength="300" value="${h.esc(photo.caption || "")}" ${dis}>
      ${
        canEdit
          ? `<div class="note-photo-actions">${index > 0 ? `<button type="button" class="link" data-cover>Usar de portada</button>` : ""}${index > 1 ? `<button type="button" class="link" data-up>Subir</button>` : ""}<button type="button" class="link danger" data-remove>Sacar de la nota</button></div>`
          : ""
      }
    </div>
  </li>`;
}

export function photosCardHtml(h, { article, materialPhotos, canEdit, desk, section }) {
  const inNote = new Set(article.photos.map((photo) => photo.fileId));
  const unused = materialPhotos.filter((file) => !inNote.has(file.id));
  const stock = desk.photoBank && section?.stockPhotos !== false;
  if (!canEdit && !article.photos.length) return "";
  return `<div class="card" id="photos">
    <h2>Fotos</h2>
    <p class="muted small">La primera es la portada. Las demás van dentro del texto, después del párrafo que elijas.${stock ? " Las de banco salen como «Imagen ilustrativa», con su crédito." : section && section.stockPhotos === false ? ` La sección ${h.esc(section.name)} no usa fotos ilustrativas.` : ""}</p>
    <ol class="note-photos" id="notephotos">${article.photos.map((photo, index) => itemHtml(h, photo, index, article.body, canEdit)).join("")}</ol>
    <p class="muted small" id="nophotos" ${article.photos.length ? "hidden" : ""}>La nota todavía no tiene fotos.</p>
    ${
      canEdit
        ? `${unused.length ? `<div class="material-photos"><span class="muted small">Del material:</span>${unused.map((file) => `<button type="button" class="thumb" data-add="${file.id}" title="Agregar a la nota"><img src="${fileUrl(file.id)}" alt="Foto del material"></button>`).join("")}</div>` : ""}
          <div class="actions">
            <button class="secondary" type="button" data-picker="library">Biblioteca</button>
            ${stock ? `<button class="secondary" type="button" data-picker="bank">Buscar en Pixabay</button>` : ""}
            <label class="button secondary upload">Subir una foto<input type="file" accept="image/*" id="photoupload" hidden></label>
            ${stock && desk.aiEnabled ? `<button class="secondary" type="button" id="illustrate">Buscar fotos con la IA</button>` : ""}
          </div>`
        : ""
    }
  </div>`;
}

/**
 * Engancha la tarjeta de fotos. `onChange()` avisa que hay cambios sin guardar; `save()` guarda la nota (lo usa
 * "Buscar fotos con la IA" antes de pedirlas); `reload(message)` vuelve a dibujar la nota.
 * Devuelve { collect() } con las fotos como las espera la API.
 */
export function wirePhotos(h, { main, pub, article, prepareFile, onChange, save, reload, msg }) {
  const card = main.querySelector("#photos");
  if (!card) return { collect: () => article.photos };
  const list = card.querySelector("#notephotos");
  const body = main.querySelector("#body");
  const redraw = () => {
    const photos = collect();
    list.innerHTML = photos.map((photo, index) => itemHtml(h, photo, index, body.value, true)).join("");
    card.querySelector("#nophotos").hidden = photos.length > 0;
  };
  const collect = () =>
    [...list.querySelectorAll(".note-photo")].map((item, index) => ({
      fileId: item.dataset.file,
      caption: item.querySelector("[data-caption]").value,
      after: index > 0 ? Number(item.querySelector("[data-after]")?.value) || null : null,
      credit: item.dataset.credit,
      creditUrl: item.dataset.creditUrl,
      illustrative: Boolean(item.dataset.illustrative),
    }));
  const add = (photo) => {
    if (list.querySelector(`[data-file="${CSS.escape(photo.fileId)}"]`)) return h.show(msg, "Esa foto ya está en la nota.");
    list.insertAdjacentHTML("beforeend", itemHtml(h, { ...photo, after: null }, list.children.length, body.value, true));
    card.querySelector("#nophotos").hidden = true;
    card.querySelector(`[data-add="${CSS.escape(photo.fileId)}"]`)?.remove();
    onChange();
  };
  const fromLibrary = (photo) => ({ fileId: photo.id, caption: photo.caption || "", credit: photo.credit, creditUrl: photo.creditUrl, illustrative: photo.illustrative });

  // Los lugares siguen al cuerpo: si se agregan o se sacan párrafos, las opciones se actualizan.
  body.addEventListener("change", () => {
    list.querySelectorAll("[data-after]").forEach((select) => (select.innerHTML = placeOptions(h, body.value, select.value)));
  });
  list.addEventListener("click", (event) => {
    const item = event.target.closest(".note-photo");
    if (!item) return;
    if (event.target.closest("[data-remove]")) item.remove();
    else if (event.target.closest("[data-cover]")) list.prepend(item);
    else if (event.target.closest("[data-up]")) item.previousElementSibling?.before(item);
    else return;
    redraw();
    onChange();
  });
  card.querySelectorAll("[data-add]").forEach((button) => button.addEventListener("click", () => add({ fileId: button.dataset.add, caption: "" })));
  card.querySelector("#photoupload")?.addEventListener("change", async (event) => {
    const input = event.target;
    const label = input.closest("label");
    const [file] = input.files;
    input.value = "";
    if (!file) return;
    try {
      label.setAttribute("aria-busy", "true");
      const { photo } = await h.api(`/api/publications/${pub.id}/photos`, { method: "POST", body: await prepareFile(file) });
      add(fromLibrary(photo));
    } catch (error) {
      h.show(msg, error.message);
    } finally {
      label.removeAttribute("aria-busy");
    }
  });
  card.querySelectorAll("[data-picker]").forEach((button) => button.addEventListener("click", () => openPicker(h, { pub, tab: button.dataset.picker, onPick: (photo) => add(fromLibrary(photo)), bank: Boolean(card.querySelector("[data-picker=bank]")) })));
  card.querySelector("#illustrate")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    try {
      button.setAttribute("aria-busy", "true");
      card.querySelectorAll("button").forEach((item) => (item.disabled = true));
      await save();
      const { added } = await h.api(`/api/publications/${pub.id}/articles/${article.id}/illustrate`, { method: "POST", body: {} });
      await reload(`Listo, la IA sumó ${added} ${added === 1 ? "foto ilustrativa" : "fotos ilustrativas"}. Revisá el epígrafe y el lugar.`);
    } catch (error) {
      button.removeAttribute("aria-busy");
      card.querySelectorAll("button").forEach((item) => (item.disabled = false));
      h.show(msg, error.message);
    }
  });
  return { collect };
}

/** Elegir una foto de la biblioteca o de Pixabay, en una ventana encima del editor. */
function openPicker(h, { pub, tab, onPick, bank }) {
  document.querySelector(".picker-overlay")?.remove();
  const overlay = document.createElement("div");
  overlay.className = "preview-overlay picker-overlay";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", "Elegir una foto");
  overlay.innerHTML = `<div class="preview-bar">
      <nav class="picker-tabs"><button type="button" data-tab="library">Biblioteca</button>${bank ? `<button type="button" data-tab="bank">Pixabay</button>` : ""}</nav>
      <span class="spacer"></span><button class="secondary" type="button" data-close>Cerrar</button>
    </div>
    <div class="picker-page">
      <form class="copy-box" id="banksearch" hidden><input name="q" type="search" placeholder="Qué buscar: «tendido eléctrico», «aula», «cancha»…" maxlength="90"><button class="primary" type="submit">Buscar</button></form>
      <div class="notice" id="pickermsg"></div>
      <div class="picker-grid" id="pickergrid"></div>
      <div class="actions center"><button class="secondary" type="button" id="pickermore" hidden>Ver más</button></div>
      <p class="muted small" id="pickernote"></p>
    </div>`;
  const grid = overlay.querySelector("#pickergrid");
  const more = overlay.querySelector("#pickermore");
  const note = overlay.querySelector("#pickernote");
  const pmsg = overlay.querySelector("#pickermsg");
  const search = overlay.querySelector("#banksearch");
  let state = { tab, offset: 0, page: 1, q: "" };
  const close = () => {
    overlay.remove();
    document.removeEventListener("keydown", onKey);
  };
  const onKey = (event) => event.key === "Escape" && close();

  const loadLibrary = async (offset = 0) => {
    const data = await h.api(`/api/publications/${pub.id}/photos?offset=${offset}`, { button: offset ? more : null });
    if (!offset) grid.innerHTML = "";
    grid.insertAdjacentHTML("beforeend", data.items.map((photo) => `<button type="button" class="pick" data-photo='${h.esc(JSON.stringify(photo))}'><img src="${fileUrl(photo.id)}" alt="" loading="lazy">${photo.illustrative ? `<span class="pick-tag">Ilustrativa</span>` : ""}</button>`).join(""));
    state.offset = offset + data.items.length;
    more.hidden = state.offset >= data.total;
    note.textContent = data.total ? "Las fotos de la publicación: las del material, las subidas y las de Pixabay ya usadas." : "La biblioteca está vacía: las fotos aparecen acá cuando se suben o se eligen.";
  };
  const loadBank = async (page = 1) => {
    if (!state.q) return;
    const data = await h.api(`/api/publications/${pub.id}/photos/search?q=${encodeURIComponent(state.q)}&page=${page}`, { button: page > 1 ? more : search.querySelector("button") });
    if (page === 1) grid.innerHTML = "";
    grid.insertAdjacentHTML("beforeend", data.photos.map((photo) => `<button type="button" class="pick" data-bank="${h.esc(photo.id)}" title="${h.esc(photo.tags)}"><img src="${h.esc(photo.preview)}" alt="" loading="lazy"><span class="pick-tag">${h.esc(photo.author)}</span></button>`).join(""));
    state.page = page;
    more.hidden = !data.more;
    note.textContent = data.photos.length || page > 1 ? "Fotos de Pixabay. Salen como «Imagen ilustrativa», con el nombre de quien la sacó." : "No hay fotos con esa búsqueda. Probá con otras palabras.";
  };
  const show = async (name) => {
    state = { ...state, tab: name };
    overlay.querySelectorAll("[data-tab]").forEach((button) => button.setAttribute("aria-current", String(button.dataset.tab === name)));
    search.hidden = name !== "bank";
    grid.innerHTML = "";
    more.hidden = true;
    note.textContent = name === "bank" ? "Buscá en castellano o en inglés." : "";
    try {
      if (name === "library") await loadLibrary();
      else search.q.focus();
    } catch (error) {
      h.show(pmsg, error.message);
    }
  };

  overlay.querySelector("[data-close]").addEventListener("click", close);
  overlay.addEventListener("click", (event) => event.target === overlay && close());
  overlay.querySelectorAll("[data-tab]").forEach((button) => button.addEventListener("click", () => show(button.dataset.tab)));
  search.addEventListener("submit", async (event) => {
    event.preventDefault();
    state.q = search.q.value.trim();
    try {
      await loadBank(1);
    } catch (error) {
      h.show(pmsg, error.message);
    }
  });
  more.addEventListener("click", async () => {
    try {
      if (state.tab === "library") await loadLibrary(state.offset);
      else await loadBank(state.page + 1);
    } catch (error) {
      h.show(pmsg, error.message);
    }
  });
  grid.addEventListener("click", async (event) => {
    const pick = event.target.closest(".pick");
    if (!pick) return;
    try {
      if (pick.dataset.photo) onPick(JSON.parse(pick.dataset.photo));
      else {
        pick.setAttribute("aria-busy", "true");
        const { photo } = await h.api(`/api/publications/${pub.id}/photos/bank`, { method: "POST", body: { id: pick.dataset.bank } });
        onPick(photo);
      }
      close();
    } catch (error) {
      pick.removeAttribute("aria-busy");
      h.show(pmsg, error.message);
    }
  });
  document.addEventListener("keydown", onKey);
  document.body.append(overlay);
  show(tab);
}
