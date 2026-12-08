/**
 * La redacción en el panel (REDACTIA_WORK_PLAN.md, etapa 1): la bandeja de material, las listas de notas y el editor
 * de cada nota. Lo llama app.js con sus ayudantes (api, esc, go, show).
 */

import { articleHtml as previewHtml } from "./article-view.js";
import { photosCardHtml, wirePhotos } from "./photo-editor.js";
import { socialCardHtml, wireSocial } from "./social-editor.js";

let h; // { api, esc, go, show }
export const setHelpers = (helpers) => (h = helpers);

const STATUS_CLASS = { draft: "st-draft", review: "st-review", published: "st-published", discarded: "st-discarded" };
const STATUS_LABELS = { draft: "Borrador", review: "Para revisar", published: "Publicada", discarded: "Descartada" };

/** Lo que dice cada botón para pasar de un estado a otro. */
function statusAction(from, to) {
  if (to === "review") return { label: "Mandar a revisión", kind: "primary" };
  if (to === "published") return { label: "Publicar", kind: "primary" };
  if (to === "draft") return { label: from === "published" ? "Despublicar" : from === "discarded" ? "Recuperar" : "Volver a borrador", kind: "secondary" };
  if (to === "discarded") return { label: "Descartar", kind: "danger" };
  return { label: to, kind: "secondary" };
}

function ago(value) {
  const minutes = Math.round((Date.now() - new Date(value).getTime()) / 60000);
  if (minutes < 1) return "recién";
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  return new Date(value).toLocaleDateString("es-AR", { day: "numeric", month: "short" });
}

const sectionColor = (pub, name) => pub.sections.find((section) => section.name === name)?.color || "#57606a";
const chip = (pub, name) => (name ? `<span class="chip" style="background:${h.esc(sectionColor(pub, name))}">${h.esc(name)}</span>` : "");
const fileUrl = (id) => `/api/files/${id}`;

// ---------- Subir archivos ----------

const MAX_SIDE = 1600;
const MAX_PDF = 3_000_000;

const toBase64 = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(new Error("No se pudo leer el archivo."));
    reader.readAsDataURL(blob);
  });

/** Una foto achicada a 1.600 px y en JPG, o un PDF tal cual. Devuelve lo que espera la API. */
export async function prepareFile(file) {
  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
    if (file.size > MAX_PDF) throw new Error(`"${file.name}" pesa más de 3 MB. Subí solo las páginas que importan.`);
    return { name: file.name, mime: "application/pdf", data: await toBase64(file) };
  }
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error(`No pude abrir "${file.name}". Si es una foto de iPhone (HEIC), mandala como JPG.`);
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  return { name: file.name.replace(/\.[^.]+$/, "") + ".jpg", mime: "image/jpeg", data: await toBase64(blob), width: canvas.width, height: canvas.height };
}

// ---------- La redacción ----------

export async function renderDesk(main, pub) {
  main.innerHTML = `<p class="loading">Cargando la redacción…</p>`;
  const desk = await h.api(`/api/publications/${pub.id}/desk`);
  const byStatus = (status) => desk.articles.filter((article) => article.status === status);
  const review = byStatus("review");
  const drafts = byStatus("draft");
  const published = byStatus("published").slice(0, 15);
  const formatOptions = Object.entries(desk.formats).map(([id, item]) => `<option value="${id}"${id === pub.defaultFormat ? " selected" : ""}>${h.esc(item.label)} (${h.esc(item.words.split(",")[0].split(";")[0])})</option>`).join("");
  main.innerHTML = `
    <div class="desk-head">
      <div><span class="kicker">${h.esc(pub.zone || "Redacción")}</span><h1>${h.esc(pub.name)}</h1><a class="small" href="/s/${h.esc(pub.slug)}" target="_blank" rel="noopener" id="publicpage">Página pública ↗</a></div>
      ${desk.usage ? `<p class="muted small usage">IA este mes: ${desk.usage.requests} ${desk.usage.requests === 1 ? "pedido" : "pedidos"} · USD ${desk.usage.costUsd.toFixed(2)}${desk.usage.limitUsd ? ` de ${desk.usage.limitUsd.toFixed(2)}${desk.usage.costUsd >= desk.usage.limitUsd ? " · <b>se llegó al tope</b>" : desk.usage.costUsd >= desk.usage.limitUsd * 0.8 ? " · cerca del tope" : ""}` : ""}</p>` : ""}
    </div>
    ${desk.aiEnabled ? "" : `<div class="notice error">Falta la clave de la IA en el servidor: se puede cargar material, pero no escribir con la IA todavía.</div>`}
    <form class="card" id="material">
      <h2>Nuevo material</h2>
      <p class="muted small">Lo que les pasaron o lo que juntaron: la IA escribe la noticia solo con esto y avisa qué falta confirmar.</p>
      <div id="msg" class="notice"></div>
      <div class="field"><label for="mtext">Texto</label><textarea id="mtext" rows="6" maxlength="30000" placeholder="Pegá el mensaje, el comunicado o lo que contó alguien…"></textarea></div>
      <div class="field"><label for="mlinks">Links<span class="hint">Uno por línea. La IA lee la página.</span></label><textarea id="mlinks" rows="2" placeholder="https://…"></textarea></div>
      <div class="field">
        <label for="mfiles">Fotos y PDF<span class="hint">Las fotos se achican solas. PDF de hasta 3 MB.</span></label>
        <input id="mfiles" type="file" accept="image/*,application/pdf" multiple>
        <div class="file-list" id="filelist"></div>
      </div>
      <details class="options">
        <summary>Opciones para la IA</summary>
        <div class="row">
          <div class="field"><label for="mformat">Formato</label><select id="mformat"><option value="">Que elija la IA</option>${formatOptions}</select></div>
        </div>
        <div class="field"><label for="mrequest">Indicaciones<span class="hint">Por ejemplo: "que arranque por el horario del corte".</span></label><textarea id="mrequest" rows="2" maxlength="1000"></textarea></div>
        <label class="check"><input type="checkbox" id="msearch"> Buscar contexto en la web (antecedentes, quién es quién), siempre con su fuente</label>
        <label class="check"><input type="checkbox" id="mown"> Es un texto nuestro: que la IA lo corrija y lo titule, sin reescribirlo</label>
      </details>
      <div class="actions">
        <button class="primary" type="submit" data-write ${desk.aiEnabled ? "" : "disabled"}>Escribir la noticia</button>
        <button class="secondary" type="submit" data-save>Guardar para después</button>
      </div>
      <p class="muted small writing" id="writing" hidden>La IA está escribiendo. Puede tardar hasta un minuto…</p>
    </form>
    ${topicsCard(pub, desk)}
    ${networkCard(pub, desk)}
    ${listCard(pub, "Para revisar", review, "Nada para revisar.")}
    ${listCard(pub, "Borradores", drafts, "No hay borradores.")}
    ${materialCard(pub, desk.materials)}
    ${listCard(pub, "Publicadas", published, "Todavía no hay notas publicadas.")}`;
  wireMaterialForm(main, pub);
  wireTopics(main, pub, desk);
  wireNetwork(main, pub, desk);
}

// ---------- La red (etapa 7) ----------

const longDate = (value) => new Date(value).toLocaleDateString("es-AR", { day: "numeric", month: "short" });

function networkCard(pub, desk) {
  if (!desk.network) return "";
  const items = desk.network
    .map(
      (note) => `<li class="topic net-note" data-net="${h.esc(note.id)}">
        ${note.cover ? `<img src="/api/public/files/${h.esc(note.cover)}" alt="" loading="lazy">` : ""}
        <div>
          <div class="topic-top"><span class="topic-kind">${h.esc(note.publication.name)} · ${longDate(note.publishedAt)}</span>${note.section ? `<span class="kick">${h.esc(note.section)}</span>` : ""}</div>
          <b>${h.esc(note.title)}</b>
          ${note.summary ? `<p class="muted small">${h.esc(note.summary)}</p>` : ""}
          <div class="actions">${
            note.versionId
              ? `<a class="secondary button" href="/p/${pub.id}/nota/${h.esc(note.versionId)}" data-go>Ver nuestra versión</a>`
              : `<button class="primary" type="button" data-net-write ${desk.aiEnabled ? "" : "disabled"}>Escribir nuestra versión</button>`
          }<a class="link" href="/s/${h.esc(note.publication.slug)}/${h.esc(note.id)}" target="_blank" rel="noopener">Ver la original ↗</a></div>
        </div>
      </li>`
    )
    .join("");
  return `<section class="card list-card" id="network">
    <h2>De la red <span class="count">${desk.network.length}</span></h2>
    <p class="muted small">Lo que publicaron las otras publicaciones de la red en el último mes. La IA escribe tu versión con tu voz, sin copiar el texto, y cita la original.</p>
    <div id="netmsg" class="notice"></div>
    ${items ? `<ul class="topics">${items}</ul>` : `<p class="muted">Todavía no hay notas de otras publicaciones de la red.</p>`}
    <p class="muted small writing" id="netwriting" hidden>La IA está escribiendo tu versión. Puede tardar hasta un minuto…</p>
  </section>`;
}

function wireNetwork(main, pub, desk) {
  const card = main.querySelector("#network");
  if (!card) return;
  card.querySelectorAll("[data-net-write]").forEach((button) =>
    button.addEventListener("click", async () => {
      const id = button.closest("[data-net]").dataset.net;
      card.querySelectorAll("[data-net-write]").forEach((item) => (item.disabled = true));
      button.setAttribute("aria-busy", "true");
      card.querySelector("#netwriting").hidden = false;
      try {
        const { article } = await h.api(`/api/publications/${pub.id}/network/${id}/write`, { method: "POST", body: {} });
        h.go(`/p/${pub.id}/nota/${article.id}`);
      } catch (error) {
        card.querySelectorAll("[data-net-write]").forEach((item) => (item.disabled = !desk.aiEnabled));
        button.removeAttribute("aria-busy");
        card.querySelector("#netwriting").hidden = true;
        h.show(card.querySelector("#netmsg"), error.message);
      }
    })
  );
}

// ---------- Temas y agenda (etapa 5) ----------

const shortDate = (value) => new Date(`${value}T12:00:00`).toLocaleDateString("es-AR", { weekday: "short", day: "numeric", month: "short" });

function topicsCard(pub, desk) {
  const canPropose = ["editor", "admin"].includes(desk.role);
  const items = desk.topics
    .map(
      (topic) => `<li class="topic" data-topic="${h.esc(topic.id)}">
        <div class="topic-top"><span class="topic-kind kind-${h.esc(topic.kind)}">${h.esc(desk.topicKinds[topic.kind] || topic.kind)}${topic.date ? ` · ${h.esc(shortDate(topic.date))}` : ""}</span>${chip(pub, topic.section)}</div>
        <b>${h.esc(topic.title)}</b>
        ${topic.why ? `<p class="muted small">${h.esc(topic.why)}</p>` : ""}
        ${topic.sources.length ? `<p class="small topic-sources">${topic.sources.map((source) => `<a href="${h.esc(source.url)}" target="_blank" rel="noopener noreferrer">${h.esc(source.title || new URL(source.url).hostname)}</a>`).join(" · ")}</p>` : ""}
        <div class="actions"><button class="primary" type="button" data-topic-write ${desk.aiEnabled ? "" : "disabled"}>Escribir esta nota</button><button class="link" type="button" data-topic-drop>Descartar</button></div>
      </li>`
    )
    .join("");
  return `<section class="card list-card" id="topics">
    <div class="card-head"><h2>Temas para escribir <span class="count">${desk.topics.length}</span></h2>${canPropose ? `<button class="secondary" type="button" id="propose" ${desk.aiEnabled ? "" : "disabled"}>Buscar temas en la zona</button>` : ""}</div>
    <p class="muted small">La IA busca en la web qué pasa${pub.zone ? ` en ${h.esc(pub.zone)}` : " en la zona"} y qué viene, y propone notas propias. Al escribir una, busca los datos y cita las fuentes.</p>
    <div id="topicsmsg" class="notice"></div>
    ${items ? `<ul class="topics">${items}</ul>` : `<p class="muted">${canPropose ? "No hay temas propuestos. Tocá «Buscar temas en la zona»." : "No hay temas propuestos. Los pide un editor."}</p>`}
    <p class="muted small writing" id="topicwriting" hidden>La IA está buscando y escribiendo. Puede tardar un par de minutos…</p>
  </section>`;
}

function wireTopics(main, pub, desk) {
  const card = main.querySelector("#topics");
  const msg = card.querySelector("#topicsmsg");
  const busy = (on, button) => {
    card.querySelectorAll("button").forEach((item) => (item.disabled = on || (!desk.aiEnabled && (item.id === "propose" || item.dataset.topicWrite !== undefined))));
    if (on) button?.setAttribute("aria-busy", "true");
    else button?.removeAttribute("aria-busy");
  };
  card.querySelector("#propose")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    busy(true, button);
    h.show(msg, "La IA está buscando qué pasa en la zona. Puede tardar un minuto o dos…", "ok");
    try {
      const result = await h.api(`/api/publications/${pub.id}/topics/propose`, { method: "POST", body: {} });
      await renderDesk(main, pub);
      h.show(main.querySelector("#topicsmsg"), `Listo, la IA propuso ${result.added} ${result.added === 1 ? "tema" : "temas"}.`, "ok");
    } catch (error) {
      busy(false, button);
      h.show(msg, error.message);
    }
  });
  card.querySelectorAll("[data-topic-write]").forEach((button) =>
    button.addEventListener("click", async () => {
      const id = button.closest("[data-topic]").dataset.topic;
      busy(true, button);
      card.querySelector("#topicwriting").hidden = false;
      try {
        const { article } = await h.api(`/api/publications/${pub.id}/topics/${id}/write`, { method: "POST", body: {} });
        h.go(`/p/${pub.id}/nota/${article.id}?fotos=auto`);
      } catch (error) {
        busy(false, button);
        card.querySelector("#topicwriting").hidden = true;
        h.show(msg, error.message);
      }
    })
  );
  card.querySelectorAll("[data-topic-drop]").forEach((button) =>
    button.addEventListener("click", async () => {
      const item = button.closest("[data-topic]");
      try {
        await h.api(`/api/publications/${pub.id}/topics/${item.dataset.topic}`, { method: "DELETE" });
        item.remove();
        const count = card.querySelector(".count");
        count.textContent = String(card.querySelectorAll("[data-topic]").length);
      } catch (error) {
        h.show(msg, error.message);
      }
    })
  );
}

function listCard(pub, title, articles, empty) {
  return `<section class="card list-card"><h2>${title} <span class="count">${articles.length}</span></h2>${
    articles.length
      ? `<ul class="items">${articles
          .map(
            (article) => `<li><a href="/p/${pub.id}/nota/${article.id}" data-go class="item">
              ${article.cover ? `<img src="${fileUrl(article.cover)}" alt="" loading="lazy">` : `<span class="noimg"></span>`}
              <span class="item-body">
                <span class="item-top">${chip(pub, article.section)}${article.kicker ? `<span class="kick">${h.esc(article.kicker)}</span>` : ""}</span>
                <b>${h.esc(article.title || "(sin título)")}</b>
                <span class="muted small">${h.esc(article.author || "IA")} · ${ago(article.publishedAt || article.updatedAt)}${article.reviewer && article.status === "published" ? ` · publicó ${h.esc(article.reviewer)}` : ""}${article.pending ? ` · <span class="warn">${article.pending} por confirmar</span>` : ""}</span>
              </span></a></li>`
          )
          .join("")}</ul>`
      : `<p class="muted">${empty}</p>`
  }</section>`;
}

function materialCard(pub, materials) {
  return `<section class="card list-card"><h2>Material sin usar <span class="count">${materials.length}</span></h2>${
    materials.length
      ? `<ul class="items">${materials
          .map((material) => {
            const preview = material.text || material.links[0]?.title || material.links[0]?.url || material.files.map((file) => file.name).join(", ") || "(vacío)";
            const extras = [material.links.length ? `${material.links.length} link${material.links.length > 1 ? "s" : ""}` : "", material.files.length ? `${material.files.length} archivo${material.files.length > 1 ? "s" : ""}` : ""].filter(Boolean).join(" · ");
            return `<li><a href="/p/${pub.id}/material/${material.id}" data-go class="item">
              <span class="item-body"><b class="clamp">${h.esc(preview.slice(0, 220))}</b>
              <span class="muted small">${h.esc(material.author || "")} · ${ago(material.createdAt)}${extras ? ` · ${extras}` : ""}</span></span></a></li>`;
          })
          .join("")}</ul>`
      : `<p class="muted">No hay material esperando.</p>`
  }</section>`;
}

function wireMaterialForm(main, pub) {
  const form = main.querySelector("#material");
  const msg = main.querySelector("#msg");
  const list = main.querySelector("#filelist");
  let pending = [];
  const drawFiles = () => {
    list.innerHTML = pending
      .map((file, index) => `<span class="file-pill">${file.type === "application/pdf" ? "PDF" : "Foto"} · ${h.esc(file.name)} <button type="button" class="link" data-drop="${index}" aria-label="Quitar ${h.esc(file.name)}">✕</button></span>`)
      .join("");
  };
  form.mfiles.addEventListener("change", () => {
    pending = [...pending, ...form.mfiles.files].slice(0, 12);
    form.mfiles.value = "";
    drawFiles();
  });
  list.addEventListener("click", (event) => {
    const drop = event.target.closest("[data-drop]");
    if (!drop) return;
    pending.splice(Number(drop.dataset.drop), 1);
    drawFiles();
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const write = event.submitter?.dataset.write !== undefined;
    const button = event.submitter;
    const text = form.mtext.value.trim();
    const links = form.mlinks.value.trim();
    if (!text && !links && !pending.length) return h.show(msg, "Pegá un texto, un link o subí un archivo.");
    button.setAttribute("aria-busy", "true");
    form.querySelectorAll("button").forEach((item) => (item.disabled = true));
    try {
      const prepared = [];
      for (const file of pending) prepared.push(await prepareFile(file));
      const { material } = await h.api(`/api/publications/${pub.id}/materials`, { method: "POST", body: { text, links, withFiles: prepared.length > 0 } });
      for (const file of prepared) await h.api(`/api/publications/${pub.id}/materials/${material.id}/files`, { method: "POST", body: file });
      if (!write) {
        await renderDesk(main, pub);
        return h.show(main.querySelector("#msg"), "Listo, el material quedó guardado para después.", "ok");
      }
      main.querySelector("#writing").hidden = false;
      const { article } = await h.api(`/api/publications/${pub.id}/materials/${material.id}/write`, {
        method: "POST",
        body: { format: form.mformat.value, request: form.mrequest.value, search: form.msearch.checked, own: form.mown.checked },
      });
      h.go(`/p/${pub.id}/nota/${article.id}?fotos=auto`);
    } catch (error) {
      h.show(msg, error.message);
      main.querySelector("#writing").hidden = true;
      button.removeAttribute("aria-busy");
      form.querySelectorAll("button").forEach((item) => (item.disabled = false));
    }
  });
}

// ---------- Un material guardado ----------

function materialDetails(material) {
  const links = material.links
    .map((link) => `<li><a href="${h.esc(link.url)}" target="_blank" rel="noopener noreferrer">${h.esc(link.title || link.url)}</a>${link.error ? ` <span class="warn small">(no se pudo leer: ${h.esc(link.error)})</span>` : ` <span class="muted small">(leído)</span>`}</li>`)
    .join("");
  const photos = material.files.filter((file) => file.mime.startsWith("image/"));
  const pdfs = material.files.filter((file) => file.mime === "application/pdf");
  return `
    ${material.text ? `<div class="material-text">${h.esc(material.text)}</div>` : ""}
    ${links ? `<h3>Links</h3><ul>${links}</ul>` : ""}
    ${pdfs.length ? `<h3>PDF</h3><ul>${pdfs.map((file) => `<li><a href="${fileUrl(file.id)}" target="_blank">${h.esc(file.name)}</a></li>`).join("")}</ul>` : ""}
    ${photos.length ? `<h3>Fotos</h3><div class="thumbs">${photos.map((file) => `<a href="${fileUrl(file.id)}" target="_blank"><img src="${fileUrl(file.id)}" alt="${h.esc(file.name)}" loading="lazy"></a>`).join("")}</div>` : ""}
    <p class="muted small">Cargado por ${h.esc(material.author || "—")} · ${ago(material.createdAt)}</p>`;
}

export async function renderMaterial(main, pub, id) {
  main.innerHTML = `<p class="loading">Cargando…</p>`;
  const [{ material }, desk] = await Promise.all([h.api(`/api/publications/${pub.id}/materials/${id}`), h.api(`/api/publications/${pub.id}/desk`)]);
  const formatOptions = Object.entries(desk.formats).map(([key, item]) => `<option value="${key}"${key === pub.defaultFormat ? " selected" : ""}>${h.esc(item.label)}</option>`).join("");
  main.innerHTML = `
    <a href="/p/${pub.id}/inicio" data-go class="back">← Redacción</a>
    <h1>Material</h1>
    <div id="msg" class="notice"></div>
    <div class="card">${materialDetails(material)}</div>
    ${
      material.status === "new"
        ? `<form class="card" id="write">
            <h2>Escribir la noticia</h2>
            <div class="row"><div class="field"><label for="mformat">Formato</label><select id="mformat"><option value="">Que elija la IA</option>${formatOptions}</select></div></div>
            <div class="field"><label for="mrequest">Indicaciones</label><textarea id="mrequest" rows="2" maxlength="1000"></textarea></div>
            <label class="check"><input type="checkbox" id="msearch"> Buscar contexto en la web, con su fuente</label>
            <div class="actions"><button class="primary" type="submit" ${desk.aiEnabled ? "" : "disabled"}>Escribir la noticia</button><button class="danger" type="button" id="discard">Descartar el material</button></div>
            <p class="muted small writing" id="writing" hidden>La IA está escribiendo. Puede tardar hasta un minuto…</p>
          </form>`
        : `<p class="muted">Este material ya ${material.status === "used" ? "se usó para una nota" : "se descartó"}.</p>`
    }`;
  const form = main.querySelector("#write");
  if (!form) return;
  const msg = main.querySelector("#msg");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    main.querySelector("#writing").hidden = false;
    try {
      const { article } = await h.api(`/api/publications/${pub.id}/materials/${id}/write`, { method: "POST", body: { format: form.mformat.value, request: form.mrequest.value, search: form.msearch.checked }, button: event.submitter });
      h.go(`/p/${pub.id}/nota/${article.id}?fotos=auto`);
    } catch (error) {
      main.querySelector("#writing").hidden = true;
      h.show(msg, error.message);
    }
  });
  main.querySelector("#discard").addEventListener("click", async (event) => {
    if (!confirm("¿Descartar este material? No se va a poder usar para escribir.")) return;
    try {
      await h.api(`/api/publications/${pub.id}/materials/${id}`, { method: "DELETE", button: event.currentTarget });
      h.go(`/p/${pub.id}/inicio`);
    } catch (error) {
      h.show(msg, error.message);
    }
  });
}

// ---------- El editor de una nota ----------

/** La nota en HTML (para copiarla y pegarla donde se publique) y en texto. */
export function articleHtml(article) {
  const inline = (value) => h.esc(value).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
  const body = String(article.body || "")
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => (block.startsWith("## ") ? `<h2>${inline(block.slice(3))}</h2>` : `<p>${inline(block).replace(/\n/g, "<br>")}</p>`))
    .join("\n");
  return [article.kicker ? `<p><b>${h.esc(article.kicker)}</b></p>` : "", `<h1>${h.esc(article.title)}</h1>`, article.summary ? `<p><i>${h.esc(article.summary)}</i></p>` : "", body].filter(Boolean).join("\n");
}

export function articleText(article) {
  return [article.kicker, article.title, article.summary, String(article.body || "").replace(/^## /gm, "")].filter(Boolean).join("\n\n");
}

/** Lo que dijeron los lectores, en una línea: "♥ 3 · le sirvió a 5 de 6 · 2 comentarios". */
function opinionsLine(opinions) {
  if (!opinions) return "";
  const votes = opinions.useful.yes + opinions.useful.no;
  const parts = [opinions.likes ? `♥ ${opinions.likes}` : "", votes ? `le sirvió a ${opinions.useful.yes} de ${votes}` : "", opinions.comments.length ? `${opinions.comments.length} ${opinions.comments.length === 1 ? "comentario" : "comentarios"}` : ""].filter(Boolean);
  return parts.length ? ` · <span class="muted">${parts.join(" · ")}</span>` : "";
}

export async function renderArticle(main, pub, id) {
  main.innerHTML = `<p class="loading">Cargando la nota…</p>`;
  const [data, desk] = await Promise.all([h.api(`/api/publications/${pub.id}/articles/${id}`), h.api(`/api/publications/${pub.id}/desk`)]);
  const { article, material, extras, opinions, canEdit, statuses, publicUrl } = data;
  const dis = canEdit ? "" : "disabled";
  const materialPhotos = (material?.files || []).filter((file) => file.mime.startsWith("image/"));
  const section = pub.sections.find((item) => item.name === article.section);
  const sectionOptions = pub.sections.map((section) => `<option${section.name === article.section ? " selected" : ""}>${h.esc(section.name)}</option>`).join("");
  const formatOptions = Object.entries(desk.formats).map(([key, item]) => `<option value="${key}"${key === article.format ? " selected" : ""}>${h.esc(item.label)}</option>`).join("");
  const quickLabels = { corta: "Más corta", titulos: "Otros títulos", neutral: "Más neutral", breve: "Convertir en breve" };
  main.innerHTML = `
    <a href="/p/${pub.id}/inicio" data-go class="back">← Redacción</a>
    <div class="article-head">
      <span class="status ${STATUS_CLASS[article.status]}">${STATUS_LABELS[article.status]}</span>
      <span class="muted small">Escribió ${h.esc(article.author || "la IA")}${article.reviewer ? ` · publicó ${h.esc(article.reviewer)}` : ""} · ${ago(article.updatedAt)}${article.ai ? ` · IA: USD ${Number(article.ai.costUsd || 0).toFixed(2)}` : ""}</span>
    </div>
    ${publicUrl ? `<p class="small public-link">Publicada en <a href="${h.esc(publicUrl)}" target="_blank" rel="noopener">la página pública ↗</a>${opinionsLine(opinions)}</p>` : ""}
    <div id="msg" class="notice"></div>
    <form id="article" class="editor">
      <div class="card">
        <div class="row">
          <div class="field"><label for="section">Sección</label><select id="section" ${dis}>${sectionOptions}</select></div>
          <div class="field"><label for="format">Formato</label><select id="format" ${dis}>${formatOptions}</select></div>
          <div class="field"><label for="kicker">Volanta</label><input id="kicker" maxlength="60" value="${h.esc(article.kicker)}" ${dis}></div>
        </div>
        <div class="field"><label for="title">Título</label><input id="title" class="title-input" maxlength="160" value="${h.esc(article.title)}" required ${dis}></div>
        ${
          article.titleOptions.length > 1
            ? `<div class="title-options"><span class="muted small">Otros títulos:</span>${article.titleOptions
                .filter((title) => title !== article.title)
                .map((title) => `<button type="button" class="option" data-title="${h.esc(title)}" ${dis}>${h.esc(title)}</button>`)
                .join("")}</div>`
            : ""
        }
        <div class="field"><label for="summary">Copete</label><textarea id="summary" rows="3" maxlength="600" ${dis}>${h.esc(article.summary)}</textarea></div>
        <div class="field"><label for="highlight">Frase destacada<span class="hint">Va en grande en el medio de la nota, como en un diario. Vacía, no sale.</span></label><input id="highlight" maxlength="200" value="${h.esc(article.highlight || "")}" ${dis}></div>
        <div class="field"><label for="body">Cuerpo<span class="hint">Una línea en blanco entre párrafos. "## " al comienzo para un subtítulo. <span id="wordcount"></span></span></label><textarea id="body" class="body-input" rows="18" ${dis}>${h.esc(article.body)}</textarea></div>
      </div>
      ${
        article.toConfirm.length || canEdit
          ? `<div class="card confirm-card">
              <h2>Falta confirmar</h2>
              <p class="muted small">Lo que el material no dice o habría que chequear antes de publicar. Tildá lo que ya confirmaron.</p>
              <ul class="checklist" id="checklist">${article.toConfirm
                .map((item, index) => `<li><label class="check"><input type="checkbox" data-confirm="${index}" ${item.done ? "checked" : ""} ${dis}> <span>${h.esc(item.text)}</span></label></li>`)
                .join("")}</ul>
              ${canEdit ? `<div class="copy-box"><input id="newconfirm" placeholder="Agregar algo para confirmar" maxlength="300"><button class="secondary" type="button" id="addconfirm">Agregar</button></div>` : ""}
            </div>`
          : ""
      }
      ${photosCardHtml(h, { article, materialPhotos, canEdit, desk, section })}
      ${
        article.sources.length
          ? `<div class="card"><h2>Fuentes de la web</h2><ul>${article.sources.map((source) => `<li><a href="${h.esc(source.url)}" target="_blank" rel="noopener noreferrer">${h.esc(source.title || source.url)}</a></li>`).join("")}</ul></div>`
          : ""
      }
      <div class="sticky-actions">
        ${canEdit ? `<button class="primary" type="submit" id="save">Guardar</button>` : ""}
        ${statuses.map((to) => { const action = statusAction(article.status, to); return `<button class="${action.kind}" type="button" data-status="${to}">${action.label}</button>`; }).join("")}
        <span class="spacer"></span>
        <button class="secondary" type="button" id="preview">Vista previa</button>
        <button class="secondary" type="button" id="copy">Copiar la nota</button>
      </div>
    </form>
    ${
      canEdit
        ? `<form class="card" id="revise">
            <h2>Pedir cambios a la IA</h2>
            <p class="muted small">Reescribe la nota con el mismo material, sin inventar. Lo que no guardaste se pierde: guardá antes.</p>
            <div class="quick">${desk.quickChanges.map((key) => `<button class="secondary" type="button" data-quick="${key}" ${desk.aiEnabled ? "" : "disabled"}>${quickLabels[key] || key}</button>`).join("")}</div>
            <div class="copy-box"><input id="instruction" maxlength="1000" placeholder="Otro pedido: por ejemplo, &quot;que arranque por la cifra&quot;"><button class="primary" type="submit" ${desk.aiEnabled ? "" : "disabled"}>Pedir el cambio</button></div>
          </form>`
        : ""
    }
    ${article.status === "discarded" ? "" : socialCardHtml(h, { article, desk, publicUrl })}
    ${material ? `<details class="card"><summary><b>El material original</b></summary>${materialDetails(material)}</details>` : ""}`;
  wireArticle(main, pub, article, desk, extras);
  wireSocial(h, {
    main,
    pub,
    article,
    publicUrl,
    reload: async (message) => {
      await renderArticle(main, pub, article.id);
      h.show(main.querySelector("#socialmsg"), message, "ok");
      main.querySelector("#social").scrollIntoView({ block: "start" });
    },
  });
}

function wireArticle(main, pub, article, desk, extras = null) {
  const form = main.querySelector("#article");
  const msg = main.querySelector("#msg");
  const base = `/api/publications/${pub.id}/articles/${article.id}`;
  const count = () => {
    const words = form.body.value.split("\n").filter((row) => !row.startsWith("## ")).join(" ").split(/\s+/).filter(Boolean).length;
    main.querySelector("#wordcount").textContent = `· ${words} palabras`;
  };
  count();
  form.body.addEventListener("input", count);
  // Si el panel está dentro de otro sitio (el modal de Brykko), le avisa si hay cambios sin guardar, para que pregunte
  // antes de cerrarse.
  let dirty = false;
  const setDirty = (value) => {
    if (dirty === value) return;
    dirty = value;
    if (window.self !== window.top) window.parent.postMessage({ type: "redactia:dirty", dirty: value }, "*");
  };
  form.addEventListener("input", () => setDirty(true));
  form.addEventListener("change", () => setDirty(true));

  main.querySelectorAll("[data-title]").forEach((button) =>
    button.addEventListener("click", () => {
      const previous = form.title.value;
      form.title.value = button.dataset.title;
      button.dataset.title = previous;
      button.textContent = previous;
      setDirty(true);
    })
  );
  main.querySelector("#addconfirm")?.addEventListener("click", () => {
    const input = main.querySelector("#newconfirm");
    if (!input.value.trim()) return;
    const list = main.querySelector("#checklist");
    list.insertAdjacentHTML("beforeend", `<li><label class="check"><input type="checkbox" data-confirm="new"> <span>${h.esc(input.value.trim())}</span></label></li>`);
    input.value = "";
    setDirty(true);
  });

  const collect = () => ({
    section: form.section.value,
    format: form.format.value,
    kicker: form.kicker.value,
    title: form.title.value,
    summary: form.summary.value,
    highlight: form.highlight.value,
    body: form.body.value,
    toConfirm: [...main.querySelectorAll("#checklist li")].map((item) => ({ text: item.querySelector("span").textContent, done: item.querySelector("input").checked })),
    photos: photoEditor.collect(),
  });
  const save = async (button) => {
    await h.api(base, { method: "PUT", body: collect(), button });
    setDirty(false);
  };
  const photoEditor = wirePhotos(h, {
    main,
    pub,
    article,
    prepareFile,
    msg,
    onChange: () => setDirty(true),
    save: () => (dirty && main.querySelector("#save") ? save() : Promise.resolve()),
    reload: async (message) => {
      await renderArticle(main, pub, article.id);
      h.show(main.querySelector("#msg"), message, "ok");
    },
  });

  // Recién escrita y sin fotos: la IA busca las ilustrativas sola (si la sección las usa).
  const url = new URL(location.href);
  if (url.searchParams.get("fotos") === "auto") {
    history.replaceState(null, "", url.pathname);
    const button = main.querySelector("#illustrate");
    if (button && !article.photos.length) {
      h.show(msg, "La nota no trae fotos: la IA está buscando fotos ilustrativas…", "ok");
      button.click();
    }
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      await save(event.submitter);
      await renderArticle(main, pub, article.id);
      h.show(main.querySelector("#msg"), "Listo, la nota quedó guardada.", "ok");
    } catch (error) {
      h.show(msg, error.message);
    }
  });

  main.querySelectorAll("[data-status]").forEach((button) =>
    button.addEventListener("click", async () => {
      const to = button.dataset.status;
      const pending = [...main.querySelectorAll("#checklist input")].filter((box) => !box.checked).length;
      if (to === "published" && pending && !confirm(`Quedan ${pending} ${pending === 1 ? "cosa" : "cosas"} sin confirmar. ¿Publicar igual?`)) return;
      if (to === "discarded" && !confirm("¿Descartar esta nota?")) return;
      try {
        button.setAttribute("aria-busy", "true");
        if (dirty && main.querySelector("#save")) await save();
        await h.api(`${base}/status`, { method: "POST", body: { status: to } });
        await renderArticle(main, pub, article.id);
        const done = { review: "Listo, la nota quedó para revisar.", published: "Listo, la nota está publicada.", draft: "Listo, la nota volvió a borrador.", discarded: "La nota quedó descartada." };
        h.show(main.querySelector("#msg"), done[to] || "Listo.", "ok");
      } catch (error) {
        button.removeAttribute("aria-busy");
        h.show(msg, error.message);
      }
    })
  );

  main.querySelector("#preview").addEventListener("click", () => openPreview(pub, { ...article, ...collect() }, extras));

  main.querySelector("#copy").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    const current = { ...article, ...collect() };
    try {
      if (window.ClipboardItem && navigator.clipboard?.write) {
        await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([articleHtml(current)], { type: "text/html" }), "text/plain": new Blob([articleText(current)], { type: "text/plain" }) })]);
      } else {
        await navigator.clipboard.writeText(articleText(current));
      }
      button.textContent = "¡Copiada!";
      setTimeout(() => (button.textContent = "Copiar la nota"), 2500);
    } catch {
      h.show(msg, "No pude copiar. Seleccioná el texto a mano.");
    }
  });

  const revise = main.querySelector("#revise");
  if (!revise) return;
  const ask = async (body, button) => {
    if (dirty && !confirm("Hay cambios sin guardar y la IA los va a pisar. ¿Seguir igual?")) return;
    try {
      revise.querySelectorAll("button").forEach((item) => item !== button && (item.disabled = true));
      await h.api(`${base}/revise`, { method: "POST", body, button });
      await renderArticle(main, pub, article.id);
      h.show(main.querySelector("#msg"), "Listo, la IA hizo el cambio. Revisalo.", "ok");
    } catch (error) {
      revise.querySelectorAll("button").forEach((item) => (item.disabled = false));
      h.show(msg, error.message);
    }
  };
  revise.querySelectorAll("[data-quick]").forEach((button) => button.addEventListener("click", () => ask({ quick: button.dataset.quick }, button)));
  revise.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!revise.instruction.value.trim()) return h.show(msg, "Escribí qué cambio querés.");
    ask({ instruction: revise.instruction.value }, event.submitter);
  });
}

/** La nota como se va a ver publicada (el mismo diseño que la página pública), en una ventana encima del editor. */
export function openPreview(pub, article, extras = null) {
  document.querySelector(".preview-overlay")?.remove();
  const overlay = document.createElement("div");
  overlay.className = "preview-overlay";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", "Vista previa");
  overlay.innerHTML = `<div class="preview-bar"><b>Vista previa</b><span class="muted small">Así se ve en la página pública${article.status === "published" ? "" : " cuando se publique"}.</span><span class="spacer"></span><button class="secondary" type="button" data-close>Cerrar</button></div>
    <div class="preview-page">${previewHtml(article, { pub, photoUrl: fileUrl, extras, articleHref: (item) => `/s/${pub.slug}/${item.id}` })}</div>`;
  // Los links de la nota (relacionadas, "Leé también", fuentes) se abren aparte, sin perder el editor.
  overlay.querySelector(".preview-page").addEventListener("click", (event) => {
    const link = event.target.closest("a[href]");
    if (!link) return;
    event.preventDefault();
    window.open(link.href, "_blank", "noopener");
  });
  const close = () => {
    overlay.remove();
    document.removeEventListener("keydown", onKey);
  };
  const onKey = (event) => event.key === "Escape" && close();
  overlay.querySelector("[data-close]").addEventListener("click", close);
  overlay.addEventListener("click", (event) => event.target === overlay && close());
  document.addEventListener("keydown", onKey);
  document.body.append(overlay);
  overlay.querySelector("[data-close]").focus();
}
