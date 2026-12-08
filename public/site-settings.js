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

function docsHtml(origin) {
  const base = h.esc(origin);
  return `<details class="api-docs">
    <summary><b>Cómo se usa</b> (para quien arma la web)</summary>
    <p class="small">Cada pedido lleva la clave en el encabezado <code>Authorization: Bearer rx_…</code>. Pedila desde el servidor de la web, no desde el navegador, así la clave no queda a la vista. Solo devuelve notas publicadas.</p>
    <table class="api-table small">
      <tr><td><code>GET ${base}/api/v1/publication</code></td><td>Nombre, zona y secciones (con su color).</td></tr>
      <tr><td><code>GET ${base}/api/v1/articles</code></td><td>Las notas, las últimas primero. Filtros: <code>?section=</code>, <code>?q=</code>, <code>?page=</code>, <code>?per_page=</code> (hasta 50).</td></tr>
      <tr><td><code>GET ${base}/api/v1/articles/{id}</code></td><td>Una nota completa: el texto, el cuerpo en HTML (fotos en su lugar, frase destacada, ■ final), fotos con crédito, la imagen para compartir, "Leé también" y relacionadas.</td></tr>
    </table>
    <p class="small">Ejemplo:</p>
    <pre class="api-example">curl -H "Authorization: Bearer rx_…" ${base}/api/v1/articles?per_page=5</pre>
    <p class="small">El cuerpo usa las clases de <a href="/article.css" target="_blank" rel="noopener">article.css</a>: se pueden copiar o reemplazar por las de la web.</p>
  </details>`;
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
      ${docsHtml(origin)}
    </div>`;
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
