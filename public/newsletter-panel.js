/**
 * La pestaña "Boletín" (REDACTIA_WORK_PLAN.md, etapa 6), para editores y administradores: cuántos suscriptos hay,
 * armar el número (elegir notas, asunto, entrada escrita por la IA), mandarse una prueba, mandarlo en tandas y ver los
 * anteriores. El administrador elige a qué email llegan las respuestas.
 */

let h; // { api, esc, show }
export const setHelpers = (helpers) => (h = helpers);

const day = (value) => new Date(value).toLocaleDateString("es-AR", { day: "numeric", month: "short", year: "numeric" });
const STATUS = { active: "Suscripto", pending: "Sin confirmar", unsubscribed: "Dado de baja" };

function issueRow(issue) {
  const done = issue.status === "sent";
  return `<li class="issue" data-issue="${h.esc(issue.id)}">
    <span><b>${h.esc(issue.subject)}</b><br><span class="muted small">${day(issue.createdAt)}${issue.createdBy ? ` · ${h.esc(issue.createdBy)}` : ""} · ${issue.sent} de ${issue.recipients} enviados${issue.failed ? ` · <span class="warn">${issue.failed} con error</span>` : ""}</span></span>
    ${done ? `<span class="status st-published">Mandado</span>` : `<button class="primary" type="button" data-continue>Seguir mandando</button>`}
  </li>`;
}

export async function renderNewsletter(main, pub) {
  main.innerHTML = `<p class="loading">Cargando…</p>`;
  const data = await h.api(`/api/publications/${pub.id}/newsletter`);
  const sending = data.issues.find((issue) => issue.status === "sending");
  main.innerHTML = `
    <h1>Boletín</h1>
    <p class="muted">Las notas nuevas, por email, a quien se suscribió en la página pública (o en la web de la publicación) y confirmó.</p>
    <div id="msg" class="notice"></div>
    ${data.emailReady ? "" : `<div class="notice error">${h.esc(data.emailMissing)} Mientras tanto se pueden juntar suscriptos y armar el boletín, pero no mandarlo.</div>`}
    <div class="stat-row">
      <div class="stat"><b>${data.counts.active}</b><span>suscriptos</span></div>
      <div class="stat"><b>${data.counts.pending}</b><span>sin confirmar</span></div>
      <div class="stat"><b>${data.counts.unsubscribed}</b><span>dados de baja</span></div>
    </div>
    ${sending ? `<section class="card"><h2>A medio mandar</h2><p class="muted small">La cuenta de email manda hasta ${data.dailyLimit} por día: lo que falta sale solo mañana, o tocá «Seguir mandando».</p><ul class="issues">${issueRow(sending)}</ul></section>` : ""}
    <form class="card" id="compose">
      <h2>Armar el próximo</h2>
      <p class="muted small">${data.sinceLast ? "Las notas publicadas desde el último boletín." : "Las últimas notas publicadas."} Elegí cuáles van (hasta 10), en este orden.</p>
      ${
        data.candidates.length
          ? `<ul class="pick-notes">${data.candidates.map((article) => `<li><label class="check"><input type="checkbox" data-note="${h.esc(article.id)}" checked> <span>${h.esc(article.title)} <span class="muted small">· ${h.esc(article.section)} · ${day(article.publishedAt)}</span></span></label></li>`).join("")}</ul>`
          : `<p class="muted">Todavía no hay notas publicadas.</p>`
      }
      <div class="field"><label for="subject">Asunto</label><input id="subject" maxlength="150" placeholder="Se arma solo con la primera nota"></div>
      <div class="field"><label for="intro">Entrada<span class="hint">Va arriba de las notas. Párrafos separados por una línea en blanco.</span></label><textarea id="intro" rows="6" maxlength="3000"></textarea></div>
      <div class="actions">
        <button class="secondary" type="button" id="writeintro" ${data.aiEnabled && data.candidates.length ? "" : "disabled"}>Escribir la entrada con la IA</button>
        <button class="secondary" type="button" id="sendtest" ${data.emailReady && data.candidates.length ? "" : "disabled"}>Mandarme una prueba</button>
        <span class="spacer"></span>
        <button class="primary" type="submit" ${data.emailReady && data.candidates.length && data.counts.active && !sending ? "" : "disabled"}>Mandar a ${data.counts.active} ${data.counts.active === 1 ? "suscripto" : "suscriptos"}</button>
      </div>
    </form>
    <section class="card">
      <h2>Cómo se suscribe la gente</h2>
      <p class="small">En la página pública hay una caja para suscribirse (<a href="${h.esc(data.subscribeUrl)}" target="_blank" rel="noopener">verla ↗</a>). La web de la publicación puede sumar la suya con la API (<code>POST /api/v1/newsletter/subscribe</code>). Cada persona confirma por email y se da de baja con un clic.</p>
      ${
        data.canConfigure
          ? `<form id="replyform" class="copy-box"><input id="replyto" type="email" value="${h.esc(data.replyTo)}" placeholder="Email para las respuestas (por ejemplo, redaccion@…)" aria-label="Email para las respuestas"><button class="secondary" type="submit">Guardar</button></form>
             <p class="muted small">Si alguien responde el boletín, la respuesta llega a ese email.</p>`
          : ""
      }
    </section>
    ${data.issues.filter((issue) => issue.status === "sent").length ? `<section class="card"><h2>Mandados</h2><ul class="issues">${data.issues.filter((issue) => issue.status === "sent").map(issueRow).join("")}</ul></section>` : ""}
    <details class="card">
      <summary><b>Suscriptos</b> (los últimos 100)</summary>
      ${
        data.subscribers.length
          ? `<table class="stats"><thead><tr><th>Email</th><th>Estado</th><th>Desde</th><th></th></tr></thead><tbody>${data.subscribers
              .map((item) => `<tr><td>${h.esc(item.email)}</td><td>${STATUS[item.status]}</td><td>${day(item.createdAt)}</td><td>${item.status === "unsubscribed" ? "" : `<button class="link" type="button" data-unsubscribe="${h.esc(item.email)}">Dar de baja</button>`}</td></tr>`)
              .join("")}</tbody></table>`
          : `<p class="muted">Todavía nadie se suscribió.</p>`
      }
    </details>`;
  wire(main, pub, data);
}

function wire(main, pub, data) {
  const msg = main.querySelector("#msg");
  const base = `/api/publications/${pub.id}/newsletter`;
  const form = main.querySelector("#compose");
  const draft = () => ({ articleIds: [...form.querySelectorAll("[data-note]:checked")].map((box) => box.dataset.note), subject: form.subject.value, intro: form.intro.value });
  const done = async (text) => {
    await renderNewsletter(main, pub);
    h.show(main.querySelector("#msg"), text, "ok");
  };
  main.querySelector("#writeintro").addEventListener("click", async (event) => {
    try {
      const result = await h.api(`${base}/intro`, { method: "POST", body: draft(), button: event.currentTarget });
      form.intro.value = result.intro;
      if (!form.subject.value.trim()) form.subject.value = result.subject;
      h.show(msg, "Listo, la IA escribió la entrada. Revisala.", "ok");
    } catch (error) {
      h.show(msg, error.message);
    }
  });
  main.querySelector("#sendtest").addEventListener("click", async (event) => {
    try {
      const result = await h.api(`${base}/test`, { method: "POST", body: draft(), button: event.currentTarget });
      h.show(msg, `Listo, la prueba salió a ${result.to}.`, "ok");
    } catch (error) {
      h.show(msg, error.message);
    }
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const body = draft();
    if (!body.articleIds.length) return h.show(msg, "Elegí al menos una nota.");
    if (!confirm(`¿Mandar el boletín a ${data.counts.active} ${data.counts.active === 1 ? "persona" : "personas"}?`)) return;
    try {
      const result = await h.api(`${base}/send`, { method: "POST", body, button: event.submitter });
      await done(result.batch.remaining ? `Salieron ${result.batch.sent}. Faltan ${result.batch.remaining}: salen solos mañana (límite diario de la cuenta de email).` : `Listo, el boletín salió a ${result.batch.sent} ${result.batch.sent === 1 ? "persona" : "personas"}.`);
    } catch (error) {
      h.show(msg, error.message);
    }
  });
  main.querySelectorAll("[data-continue]").forEach((button) =>
    button.addEventListener("click", async () => {
      try {
        const result = await h.api(`${base}/issues/${button.closest("[data-issue]").dataset.issue}/continue`, { method: "POST", body: {}, button });
        await done(result.batch.remaining ? `Salieron ${result.batch.sent} más. Faltan ${result.batch.remaining}.` : "Listo, el boletín terminó de salir.");
      } catch (error) {
        h.show(msg, error.message);
      }
    })
  );
  main.querySelector("#replyform")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      await h.api(`${base}/settings`, { method: "PUT", body: { replyTo: main.querySelector("#replyto").value }, button: event.submitter });
      h.show(msg, "Listo, las respuestas llegan a ese email.", "ok");
    } catch (error) {
      h.show(msg, error.message);
    }
  });
  main.querySelectorAll("[data-unsubscribe]").forEach((button) =>
    button.addEventListener("click", async () => {
      if (!confirm(`¿Dar de baja a ${button.dataset.unsubscribe}? No le llega más el boletín.`)) return;
      try {
        await h.api(`${base}/unsubscribe`, { method: "POST", body: { email: button.dataset.unsubscribe } });
        await done("Listo, quedó dado de baja.");
      } catch (error) {
        h.show(msg, error.message);
      }
    })
  );
}
