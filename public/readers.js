/**
 * La pestaña "Lectores" (REDACTIA_WORK_PLAN.md, etapa 6), para editores y administradores: los comentarios que esperan
 * revisión (aprobar o esconder), los últimos revisados y lo que dijeron los lectores de cada nota (♥ y "¿Te sirvió?").
 */

let h; // { api, esc, show }
export const setHelpers = (helpers) => (h = helpers);

const when = (value) => new Date(value).toLocaleString("es-AR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const STATUS = { approved: "Publicado", hidden: "Escondido", pending: "Para revisar" };

function commentHtml(pub, comment, { pending }) {
  return `<li class="comment" data-comment="${h.esc(comment.id)}">
    <div class="comment-top"><b>${h.esc(comment.name)}</b> <span class="muted small">en <a href="/p/${pub.id}/nota/${h.esc(comment.articleId)}" data-go>${h.esc(comment.articleTitle)}</a> · ${when(comment.createdAt)}${pending ? "" : ` · ${STATUS[comment.status]}${comment.reviewer ? ` por ${h.esc(comment.reviewer)}` : ""}`}</span></div>
    <p>${h.esc(comment.text).replace(/\n/g, "<br>")}</p>
    <div class="actions">${
      pending
        ? `<button class="primary" type="button" data-set="approved">Publicar</button><button class="secondary" type="button" data-set="hidden">Esconder</button>`
        : comment.status === "approved"
          ? `<button class="link" type="button" data-set="hidden">Esconder</button>`
          : `<button class="link" type="button" data-set="approved">Publicar</button>`
    }</div>
  </li>`;
}

const useful = (item) => {
  const total = item.useful.yes + item.useful.no;
  return total ? `${Math.round((item.useful.yes / total) * 100)}% de ${total}` : "—";
};

export async function renderReaders(main, pub) {
  main.innerHTML = `<p class="loading">Cargando…</p>`;
  const data = await h.api(`/api/publications/${pub.id}/opinions`);
  main.innerHTML = `
    <h1>Lectores</h1>
    <p class="muted">Lo que dicen de las notas en la página pública: los comentarios salen recién cuando alguien de la redacción los publica.</p>
    <div id="msg" class="notice"></div>
    <section class="card">
      <h2>Comentarios para revisar <span class="count">${data.pending.length}</span></h2>
      ${data.pending.length ? `<ul class="comments" id="pending">${data.pending.map((comment) => commentHtml(pub, comment, { pending: true })).join("")}</ul>` : `<p class="muted" id="nopending">No hay comentarios esperando.</p>`}
    </section>
    <section class="card">
      <h2>Qué dijeron de cada nota</h2>
      <p class="muted small">Las notas publicadas en los últimos 60 días, las más queridas primero.</p>
      ${
        data.stats.length
          ? `<table class="stats"><thead><tr><th>Nota</th><th title="Me gusta">♥</th><th>Le sirvió a</th><th>Comentarios</th></tr></thead><tbody>${data.stats
              .map((item) => `<tr><td><a href="/p/${pub.id}/nota/${h.esc(item.id)}" data-go>${h.esc(item.title)}</a></td><td>${item.likes}</td><td>${useful(item)}</td><td>${item.comments}</td></tr>`)
              .join("")}</tbody></table>`
          : `<p class="muted">Todavía no hay notas publicadas en estos días.</p>`
      }
    </section>
    ${data.reviewed.length ? `<section class="card"><h2>Revisados hace poco</h2><ul class="comments">${data.reviewed.map((comment) => commentHtml(pub, comment, { pending: false })).join("")}</ul></section>` : ""}`;
  main.querySelectorAll("[data-set]").forEach((button) =>
    button.addEventListener("click", async () => {
      const id = button.closest("[data-comment]").dataset.comment;
      try {
        await h.api(`/api/publications/${pub.id}/comments/${id}`, { method: "POST", body: { status: button.dataset.set }, button });
        await renderReaders(main, pub);
        h.show(main.querySelector("#msg"), button.dataset.set === "approved" ? "Listo, el comentario está publicado." : "Listo, el comentario quedó escondido.", "ok");
      } catch (error) {
        h.show(main.querySelector("#msg"), error.message);
      }
    })
  );
}
