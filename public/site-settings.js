/**
 * La pestaña "Sitio" (REDACTIA_WORK_PLAN.md, etapa 3b), solo para administradores: la página pública de la
 * publicación y las claves de la API para que su web muestre las notas. La clave entera se ve una sola vez, al crearla.
 */

let h; // { api, esc, show }
export const setHelpers = (helpers) => (h = helpers);

const when = (value) => (value ? new Date(value).toLocaleDateString("es-AR", { day: "numeric", month: "short", year: "numeric" }) : "nunca");

function keysHtml(keys) {
  if (!keys.length) return `<p class="muted small" id="nokeys">Todavía no hay claves.</p>`;
  return `<ul class="api-keys" id="keys">${keys
    .map(
      (key) => `<li data-key="${h.esc(key.id)}">
        <span><b>${h.esc(key.name)}</b> <code>${h.esc(key.prefix)}…</code><br><span class="muted small">Creada el ${when(key.createdAt)}${key.createdBy ? ` por ${h.esc(key.createdBy)}` : ""} · usada por última vez: ${when(key.lastUsedAt)}</span></span>
        <button class="danger" type="button" data-revoke="${h.esc(key.id)}">Borrar</button>
      </li>`
    )
    .join("")}</ul>`;
}

function docsHtml() {
  return `<p class="small api-help">Para quien arma la web: <a href="/ayuda-api.html" target="_blank" rel="noopener"><b>la ayuda de la API</b> ↗</a>. Qué se puede pedir, cómo llegan las notas al instante y ejemplos para copiar.</p>`;
}

/** Los sitios que pueden abrir RedactIA adentro (como el modal "Escribir con RedactIA" de Brykko). */
function embedHtml(pub) {
  const origins = pub.embedOrigins || [];
  return `<form class="card" id="embedform">
    <h3>Abrir RedactIA dentro de tu sistema</h3>
    <p class="small">Si tu panel muestra RedactIA adentro (en una ventana o un recuadro), escribí acá su dirección, una por renglón. Por seguridad, el navegador no deja abrir RedactIA dentro de ningún otro sitio.</p>
    <div id="embedmsg" class="notice"></div>
    <textarea id="embedorigins" rows="3" placeholder="https://www.tusitio.com" spellcheck="false" aria-label="Sitios que pueden abrir RedactIA adentro">${h.esc(origins.join("\n"))}</textarea>
    ${pub.connectedOrigin && !origins.includes(pub.connectedOrigin) ? `<p class="muted small">También puede, sin cargarlo: <b>${h.esc(pub.connectedOrigin)}</b> (se conectó con una clave de la API para recibir las notas al instante).</p>` : ""}
    <div class="actions"><button class="secondary" type="submit">Guardar los sitios</button></div>
  </form>`;
}

export async function renderSite(main, pub) {
  main.innerHTML = `<p class="loading">Cargando…</p>`;
  const { keys, origin } = await h.api(`/api/publications/${pub.id}/api-keys`);
  const publicUrl = `${origin}/s/${pub.slug}`;
  main.innerHTML = `
    <h1>Sitio</h1>
    <p class="muted">Dónde se ven las notas publicadas.</p>
    <div id="msg" class="notice"></div>
    <div class="card">
      <h3>Página pública</h3>
      <p class="small">Las notas publicadas de ${h.esc(pub.name)}, con buscador y secciones: <a href="${h.esc(publicUrl)}" target="_blank" rel="noopener">${h.esc(publicUrl)} ↗</a></p>
      <p class="muted small">Por ahora Google no la muestra, para que no compita con la web que ya tiene la publicación. Al compartir una nota, WhatsApp y las redes muestran su título y su foto.</p>
    </div>
    <div class="card">
      <h3>API para tu web</h3>
      <p class="small">Con una clave, la web de la publicación pide las notas y las muestra con su propio diseño. Hacé una clave por cada sitio que las use: si una se filtra, se borra esa sola.</p>
      ${keysHtml(keys)}
      <form id="newkey" class="copy-box">
        <input id="keyname" maxlength="60" placeholder="Para qué sitio es (por ejemplo, la web nueva)" aria-label="Nombre de la clave">
        <button class="primary" type="submit">Crear una clave</button>
      </form>
      <div id="newkeybox" class="new-key" hidden>
        <p class="small"><b>Copiá la clave ahora:</b> por seguridad no se vuelve a mostrar. Si se pierde, se borra y se hace otra.</p>
        <div class="copy-box"><input id="newkeyvalue" readonly aria-label="La clave nueva"><button class="secondary" type="button" id="copykey">Copiar</button></div>
      </div>
      ${docsHtml()}
    </div>
    ${embedHtml(pub)}`;
  main.querySelector("#embedform").addEventListener("submit", async (event) => {
    event.preventDefault();
    const box = main.querySelector("#embedmsg");
    try {
      const { publication } = await h.api(`/api/publications/${pub.id}/embed`, { method: "PUT", body: { origins: main.querySelector("#embedorigins").value }, button: event.submitter });
      pub.embedOrigins = publication.embedOrigins;
      main.querySelector("#embedorigins").value = publication.embedOrigins.join("\n");
      h.show(box, publication.embedOrigins.length ? `Listo: RedactIA se puede abrir dentro de ${publication.embedOrigins.join(", ")} (tarda hasta un minuto).` : "Listo: no se carga ningún sitio.", "ok");
    } catch (error) {
      h.show(box, error.message);
    }
  });
  const msg = main.querySelector("#msg");
  const form = main.querySelector("#newkey");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const result = await h.api(`/api/publications/${pub.id}/api-keys`, { method: "POST", body: { name: form.keyname.value }, button: event.submitter });
      await renderSite(main, pub);
      main.querySelector("#newkeybox").hidden = false;
      main.querySelector("#newkeyvalue").value = result.key;
      main.querySelector("#newkeyvalue").select();
      h.show(main.querySelector("#msg"), `Listo, la clave "${result.apiKey.name}" está creada.`, "ok");
    } catch (error) {
      h.show(msg, error.message);
    }
  });
  main.querySelector("#copykey").addEventListener("click", async (event) => {
    const input = main.querySelector("#newkeyvalue");
    try {
      await navigator.clipboard.writeText(input.value);
      event.currentTarget.textContent = "¡Copiada!";
    } catch {
      input.select();
    }
  });
  main.querySelectorAll("[data-revoke]").forEach((button) =>
    button.addEventListener("click", async () => {
      if (!confirm("¿Borrar esta clave? El sitio que la usa deja de recibir las notas.")) return;
      try {
        await h.api(`/api/publications/${pub.id}/api-keys/${button.dataset.revoke}`, { method: "DELETE", button });
        await renderSite(main, pub);
        h.show(main.querySelector("#msg"), "La clave quedó borrada.", "ok");
      } catch (error) {
        h.show(msg, error.message);
      }
    })
  );
}
