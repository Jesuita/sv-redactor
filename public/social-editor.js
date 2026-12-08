/**
 * "Para redes" en el editor de la nota (REDACTIA_WORK_PLAN.md, etapa 6): la IA prepara el texto para cada red y el
 * titular de la imagen; la persona los cambia, copia el texto (con el link de la nota ya puesto), descarga la imagen
 * o, en el celular, la comparte directo.
 */
import { SOCIAL_FORMATS, canvasBlob, drawSocialImage, fillLink, loadImage } from "./social-image.js";

export function socialCardHtml(h, { article, desk, publicUrl }) {
  const social = article.social;
  const channels = desk.socialChannels || {};
  const first = Object.keys(channels)[0];
  return `<div class="card" id="social">
    <div class="card-head"><h2>Para redes</h2><button class="secondary" type="button" id="socialmake" ${desk.aiEnabled ? "" : "disabled"}>${social ? "Volver a escribir con la IA" : "Preparar los posteos con la IA"}</button></div>
    <p class="muted small">El texto para cada red y una imagen con la portada, la sección y el nombre de la publicación. Solo con lo que dice la nota.${publicUrl ? "" : " El link a la nota se completa cuando esté publicada."}</p>
    <div id="socialmsg" class="notice"></div>
    ${
      social
        ? `<div class="social-grid">
            <div class="social-image">
              <canvas id="socialcanvas" aria-label="La imagen para redes"></canvas>
              <div class="row">
                <div class="field"><label for="socialformat">Formato</label><select id="socialformat">${Object.entries(SOCIAL_FORMATS).map(([id, item]) => `<option value="${id}">${h.esc(item.label)}</option>`).join("")}</select></div>
              </div>
              <div class="field"><label for="socialheadline">Titular de la imagen</label><input id="socialheadline" maxlength="90" value="${h.esc(social.headline)}"></div>
              <div class="field"><label for="socialsubline">Bajada</label><input id="socialsubline" maxlength="140" value="${h.esc(social.subline)}"></div>
              <div class="actions"><button class="primary" type="button" id="socialdownload">Descargar la imagen</button><button class="secondary" type="button" id="socialshare" hidden>Compartir</button></div>
            </div>
            <div class="social-texts">
              <div class="social-tabs" role="tablist">${Object.entries(channels).map(([id, label]) => `<button type="button" role="tab" data-channel="${id}" aria-selected="${id === first}">${h.esc(label)}</button>`).join("")}</div>
              ${Object.keys(channels).map((id) => `<textarea class="social-text" data-text="${id}" rows="12" ${id === first ? "" : "hidden"} aria-label="Texto para ${h.esc(channels[id])}">${h.esc(social.texts?.[id] || "")}</textarea>`).join("")}
              <p class="muted small" id="socialcount"></p>
              <div class="actions"><button class="primary" type="button" id="socialcopy">Copiar el texto</button><button class="secondary" type="button" id="socialsave">Guardar los cambios</button></div>
            </div>
          </div>`
        : ""
    }
  </div>`;
}

export function wireSocial(h, { main, pub, article, publicUrl, reload }) {
  const card = main.querySelector("#social");
  if (!card) return;
  const msg = card.querySelector("#socialmsg");
  const base = `/api/publications/${pub.id}/articles/${article.id}/social`;
  const url = publicUrl ? new URL(publicUrl, location.origin).toString() : "";
  card.querySelector("#socialmake").addEventListener("click", async (event) => {
    if (article.social?.edited && !confirm("La IA va a escribir todo de nuevo y se pierden los cambios. ¿Seguir?")) return;
    try {
      h.show(msg, "La IA está preparando los posteos…", "ok");
      await h.api(base, { method: "POST", body: {}, button: event.currentTarget });
      await reload("Listo, los posteos están preparados. Revisalos antes de publicar.");
    } catch (error) {
      h.show(msg, error.message);
    }
  });
  if (!article.social) return;

  // La imagen: se vuelve a dibujar al cambiar el formato o el titular.
  const canvas = card.querySelector("#socialcanvas");
  const color = pub.sections.find((section) => section.name === article.section)?.color || "#57606a";
  let photo = null;
  const draw = () =>
    drawSocialImage(canvas, {
      format: card.querySelector("#socialformat").value,
      photo,
      headline: card.querySelector("#socialheadline").value,
      subline: card.querySelector("#socialsubline").value,
      section: article.section,
      color,
      publication: pub.name,
    });
  draw();
  loadImage(article.photos[0] ? `/api/files/${article.photos[0].fileId}` : "").then((image) => {
    photo = image;
    draw();
  });
  ["#socialformat", "#socialheadline", "#socialsubline"].forEach((selector) => card.querySelector(selector).addEventListener("input", draw));
  const fileName = () => `${(article.title || "nota").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").slice(0, 50)}-${card.querySelector("#socialformat").value}.jpg`;
  card.querySelector("#socialdownload").addEventListener("click", async () => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(await canvasBlob(canvas));
    link.download = fileName();
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  });
  // En el celular: compartir la imagen con el texto de la red elegida (Instagram, WhatsApp…).
  const share = card.querySelector("#socialshare");
  const probe = new File([new Blob()], "x.jpg", { type: "image/jpeg" });
  if (navigator.canShare?.({ files: [probe] })) {
    share.hidden = false;
    share.addEventListener("click", async () => {
      const file = new File([await canvasBlob(canvas)], fileName(), { type: "image/jpeg" });
      await navigator.share({ files: [file], text: currentText() }).catch(() => {});
    });
  }

  // Los textos: una pestaña por red.
  let channel = card.querySelector("[data-channel]").dataset.channel;
  const area = () => card.querySelector(`[data-text="${channel}"]`);
  const currentText = () => fillLink(area().value, url, channel);
  const count = () => (card.querySelector("#socialcount").textContent = `${area().value.length} letras`);
  count();
  card.querySelectorAll("[data-channel]").forEach((tab) =>
    tab.addEventListener("click", () => {
      channel = tab.dataset.channel;
      card.querySelectorAll("[data-channel]").forEach((item) => item.setAttribute("aria-selected", String(item === tab)));
      card.querySelectorAll("[data-text]").forEach((item) => (item.hidden = item.dataset.text !== channel));
      count();
    })
  );
  card.querySelectorAll("[data-text]").forEach((item) => item.addEventListener("input", count));
  card.querySelector("#socialcopy").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    try {
      await navigator.clipboard.writeText(currentText());
      button.textContent = "¡Copiado!";
      setTimeout(() => (button.textContent = "Copiar el texto"), 2500);
    } catch {
      area().select();
    }
  });
  card.querySelector("#socialsave").addEventListener("click", async (event) => {
    try {
      await h.api(base, {
        method: "PUT",
        body: { headline: card.querySelector("#socialheadline").value, subline: card.querySelector("#socialsubline").value, texts: Object.fromEntries([...card.querySelectorAll("[data-text]")].map((item) => [item.dataset.text, item.value])) },
        button: event.currentTarget,
      });
      article.social = { ...article.social, edited: true };
      h.show(msg, "Listo, los textos quedaron guardados.", "ok");
    } catch (error) {
      h.show(msg, error.message);
    }
  });
}
