/**
 * El panel de RedactIA (etapa 0): entrar, aceptar una invitación, elegir la publicación, su configuración y su equipo.
 * Sin frameworks: cada pantalla arma su HTML (con todo lo que viene de afuera escapado) y engancha sus eventos.
 *
 * Direcciones: /aceptar?token=…  ·  /nueva (superadmin)  ·  /p/{publicación}/{inicio|archivo|configuracion|equipo}
 *             /p/{publicación}/nota/{id}  ·  /p/{publicación}/material/{id}  (la redacción: public/desk.js)
 */

import { renderArchive, setArchiveHelpers } from "./archive.js";
import { renderArticle, renderDesk, renderMaterial, setHelpers } from "./desk.js";
import { renderSite, setHelpers as setSiteHelpers } from "./site-settings.js";
import { renderReaders, setHelpers as setReadersHelpers } from "./readers.js";
import { renderNewsletter, setHelpers as setNewsletterHelpers } from "./newsletter-panel.js";
import { addPasswordEyes, passwordFieldHtml, wirePasswordField } from "./password-field.js";

const app = document.getElementById("app");
const state = { me: null };

const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[char]));

/**
 * Pide algo a la API. Si se le pasa el botón que lo inició, el botón gira mientras trabaja (aria-busy) y no se puede
 * volver a tocar. Si la sesión terminó, vuelve a la pantalla de entrar.
 */
// Cada campo de contraseña que aparece en pantalla recibe su ojito (password-field.js).
new MutationObserver(() => addPasswordEyes(document.body)).observe(document.body, { childList: true, subtree: true });

/** El panel abierto dentro de otro sitio (el modal "Escribir con RedactIA" de Brykko). */
const EMBEDDED = (() => {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
})();
if (EMBEDDED) document.documentElement.classList.add("embedded");

async function api(path, { method = "GET", body, button } = {}) {
  button?.setAttribute("aria-busy", "true");
  try {
    const response = await fetch(path, {
      method,
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "same-origin",
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401 && !path.startsWith("/api/login") && !path.includes("/accept") && !path.startsWith("/api/password/")) {
      state.me = null;
      go("/");
    }
    if (!response.ok) throw new Error(data.error || "Algo falló. Probá de nuevo.");
    return data;
  } finally {
    button?.removeAttribute("aria-busy");
  }
}

function go(path, { replace = false } = {}) {
  if (replace) history.replaceState(null, "", path);
  else history.pushState(null, "", path);
  render();
}

window.addEventListener("popstate", () => render());
document.addEventListener("click", (event) => {
  const link = event.target.closest("a[data-go]");
  if (!link || event.metaKey || event.ctrlKey || event.shiftKey) return;
  event.preventDefault();
  go(link.getAttribute("href"));
});

const show = (box, message, kind = "error") => {
  if (!box) return;
  box.className = `notice ${kind}`;
  box.textContent = message;
};

async function loadMe() {
  const data = await api("/api/me");
  state.me = data.user ? data : null;
  return state.me;
}

async function render() {
  // Otra pantalla: lo que estuviera sin guardar ya no está en pantalla (desk.js avisa de nuevo si hace falta).
  if (EMBEDDED) window.parent.postMessage({ type: "redactia:dirty", dirty: false }, "*");
  const url = new URL(location.href);
  try {
    if (url.pathname === "/aceptar") return renderAccept(url.searchParams.get("token") || "");
    if (url.pathname === "/recuperar") return renderReset(url.searchParams.get("token") || "");
    if (!state.me) await loadMe();
    if (!state.me) return await renderLogin();
    if (url.pathname === "/nueva" && state.me.user.isSuperadmin) return await renderShell(null, "nueva");
    if (url.pathname === "/cuenta") return await renderShell(null, "cuenta");
    const match = url.pathname.match(/^\/p\/([0-9a-f-]{36})(?:\/([a-z]+)(?:\/([0-9a-f-]{36}))?)?\/?$/);
    const pubs = state.me.publications;
    const pub = match ? pubs.find((item) => item.id === match[1]) : null;
    if (!pub) {
      if (pubs.length) return go(`/p/${pubs[0].id}/inicio`, { replace: true });
      return await renderShell(null, "vacio");
    }
    const sub = match[3] && ["nota", "material"].includes(match[2]) ? match[3] : null;
    const tab = sub ? match[2] : ["inicio", "archivo", "lectores", "boletin", "configuracion", "sitio", "equipo"].includes(match[2]) ? match[2] : "inicio";
    if (["configuracion", "sitio", "equipo"].includes(tab) && pub.role !== "admin") return go(`/p/${pub.id}/inicio`, { replace: true });
    if (["lectores", "boletin"].includes(tab) && pub.role === "redactor") return go(`/p/${pub.id}/inicio`, { replace: true });
    return await renderShell(pub, tab, sub);
  } catch (error) {
    app.innerHTML = `<div class="auth"><div class="auth-card"><span class="brand">Redact<b>IA</b></span><div class="notice error">${esc(error.message)}</div><button class="secondary" onclick="location.reload()">Probar de nuevo</button></div></div>`;
  }
}

// ---------- Entrar ----------

async function renderLogin(email = "") {
  // Sin ningún usuario todavía: la pantalla para crear el primero.
  const setup = await api("/api/setup").catch(() => ({ needed: false }));
  if (setup.needed) return renderSetup(setup);
  document.title = "Entrar · RedactIA";
  app.innerHTML = `
    <div class="auth"><form class="auth-card" id="login">
      <span class="brand">Redact<b>IA</b></span>
      <p class="lead">La redacción con IA de tu medio.</p>
      <div id="msg" class="notice"></div>
      <div class="field"><label for="email">Email</label><input id="email" type="email" autocomplete="username" required value="${esc(email)}"></div>
      <div class="field"><label for="password">Contraseña</label><input id="password" type="password" autocomplete="current-password" required></div>
      <button class="primary wide" type="submit">Entrar</button>
      <p class="small center"><button class="link" type="button" id="forgot">¿Te olvidaste la contraseña?</button></p>
      <p class="muted small">¿No tenés cuenta? Pedile una invitación a quien administra tu publicación.</p>
    </form></div>`;
  const form = document.getElementById("login");
  (email ? form.password : form.email).focus();
  document.getElementById("forgot").addEventListener("click", () => renderForgot(form.email.value));
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      // Dentro de otro sitio (el modal de Brykko) la sesión necesita su propia cookie (server/auth.js, sessionCookie).
      await api("/api/login", { method: "POST", body: { email: form.email.value, password: form.password.value, embedded: EMBEDDED }, button: form.querySelector("button") });
      await loadMe();
      // Vuelve a donde se quería ir (el modal abre directo la publicación); desde la portada, a la portada.
      go(location.pathname.startsWith("/p/") ? location.pathname + location.search : "/", { replace: true });
    } catch (error) {
      show(document.getElementById("msg"), error.message);
    }
  });
}

// ---------- Me olvidé la contraseña ----------

/** Pide el link por email. La respuesta es la misma tenga o no cuenta ese email (no deja averiguar quién usa RedactIA). */
function renderForgot(email = "") {
  document.title = "Cambiar la contraseña · RedactIA";
  app.innerHTML = `
    <div class="auth"><form class="auth-card" id="forgotform">
      <span class="brand">Redact<b>IA</b></span>
      <p class="lead">Te mandamos un link para elegir una contraseña nueva.</p>
      <div id="msg" class="notice"></div>
      <div class="field"><label for="email">Tu email</label><input id="email" type="email" autocomplete="username" required value="${esc(email)}"></div>
      <button class="primary wide" type="submit">Mandarme el link</button>
      <p class="small center"><button class="link" type="button" id="back">Volver a entrar</button></p>
    </form></div>`;
  const form = document.getElementById("forgotform");
  form.email.focus();
  document.getElementById("back").addEventListener("click", () => renderLogin(form.email?.value || email));
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const sentTo = form.email.value.trim();
      await api("/api/password/forgot", { method: "POST", body: { email: sentTo }, button: form.querySelector("button[type=submit]") });
      form.querySelector(".field").remove();
      form.querySelector("button[type=submit]").remove();
      show(document.getElementById("msg"), `Listo: te mandamos un email a ${sentTo}. Si tiene una cuenta, trae el link para elegir la contraseña nueva (vence en una hora); si no, te explica qué hacer. Llega en unos minutos; mirá también en spam.`, "ok");
    } catch (error) {
      show(document.getElementById("msg"), error.message);
    }
  });
}

/** El link del email: elegir la contraseña nueva (con el indicador de fuerza) y quedar adentro. */
async function renderReset(token) {
  document.title = "Contraseña nueva · RedactIA";
  let info;
  try {
    info = await api(`/api/password/reset/${encodeURIComponent(token)}`);
  } catch (error) {
    app.innerHTML = `<div class="auth"><div class="auth-card"><span class="brand">Redact<b>IA</b></span><div class="notice error">${esc(error.message)}</div><a class="button secondary" href="/" data-go>Ir a entrar</a></div></div>`;
    return;
  }
  app.innerHTML = `
    <div class="auth"><form class="auth-card" id="resetform">
      <span class="brand">Redact<b>IA</b></span>
      <p class="lead">Elegí una contraseña nueva para <b>${esc(info.email)}</b>.</p>
      <div id="msg" class="notice"></div>
      ${passwordFieldHtml({ label: "Contraseña nueva" })}
      <p class="muted small">Al guardarla se cierra tu sesión en las demás computadoras y celulares.</p>
      <button class="primary wide" type="submit">Guardar y entrar</button>
    </form></div>`;
  const form = document.getElementById("resetform");
  form.password.focus();
  const password = wirePasswordField(form, { inputs: () => [info.email] });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!password.isOk()) return show(document.getElementById("msg"), "La contraseña todavía no alcanza: mirá lo que dice debajo.");
    try {
      await api(`/api/password/reset/${encodeURIComponent(token)}`, { method: "POST", body: { password: form.password.value, embedded: EMBEDDED }, button: form.querySelector("button[type=submit]") });
      await loadMe();
      go("/", { replace: true });
    } catch (error) {
      show(document.getElementById("msg"), error.message);
    }
  });
}

// ---------- El primer usuario ----------

function renderSetup(setup) {
  document.title = "Primer usuario · RedactIA";
  if (!setup.enabled) {
    app.innerHTML = `<div class="auth"><div class="auth-card">
      <span class="brand">Redact<b>IA</b></span>
      <p class="lead">Todavía no hay ningún usuario.</p>
      <p>Para crear el primero, cargá en Vercel la variable <b>SETUP_CODE</b> con una frase que solo vos sepas, hacé Redeploy y volvé a esta página.</p>
      <p class="muted small">El código evita que alguien que llegue antes a esta dirección se quede con el sistema. Después de crear tu usuario, esta pantalla no aparece más.</p>
    </div></div>`;
    return;
  }
  app.innerHTML = `
    <div class="auth"><form class="auth-card" id="setup">
      <span class="brand">Redact<b>IA</b></span>
      <p class="lead">Creá el primer usuario. Va a ser el superadmin: crea las publicaciones e invita a la gente.</p>
      <div id="msg" class="notice"></div>
      <div class="field"><label for="code">Código de instalación<span class="hint">El SETUP_CODE que cargaste en Vercel.</span></label><input id="code" autocomplete="off" required></div>
      <div class="field"><label for="name">Tu nombre</label><input id="name" autocomplete="name" required maxlength="80"></div>
      <div class="field"><label for="email">Tu email</label><input id="email" type="email" autocomplete="username" required></div>
      ${passwordFieldHtml()}
      <button class="primary wide" type="submit">Crear mi usuario</button>
    </form></div>`;
  const form = document.getElementById("setup");
  form.code.focus();
  const password = wirePasswordField(form, { inputs: () => [form.name.value, form.email.value] });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!password.isOk()) return show(document.getElementById("msg"), "La contraseña todavía no alcanza: mirá lo que dice debajo.");
    try {
      await api("/api/setup", { method: "POST", body: { code: form.code.value, name: form.name.value, email: form.email.value, password: form.password.value }, button: event.submitter });
      await loadMe();
      go("/", { replace: true });
    } catch (error) {
      show(document.getElementById("msg"), error.message);
    }
  });
}

// ---------- Aceptar una invitación ----------

async function renderAccept(token) {
  document.title = "Invitación · RedactIA";
  let invitation;
  try {
    invitation = await api(`/api/invitations/${encodeURIComponent(token)}`);
  } catch (error) {
    app.innerHTML = `<div class="auth"><div class="auth-card"><span class="brand">Redact<b>IA</b></span><div class="notice error">${esc(error.message)}</div><a class="button secondary" href="/" data-go>Ir a entrar</a></div></div>`;
    return;
  }
  app.innerHTML = `
    <div class="auth"><form class="auth-card" id="accept">
      <span class="brand">Redact<b>IA</b></span>
      <p class="lead">Te invitaron a <b>${esc(invitation.publication)}</b> como <b>${esc(invitation.roleLabel.toLowerCase())}</b>.</p>
      <div id="msg" class="notice"></div>
      <div class="field"><label>Email</label><input value="${esc(invitation.email)}" disabled></div>
      ${
        invitation.hasAccount
          ? `<p class="muted small">Ya tenés una cuenta en RedactIA con este email. Escribí tu contraseña para sumarte.</p>
             <div class="field"><label for="password">Tu contraseña</label><input id="password" type="password" autocomplete="current-password" required></div>`
          : `<div class="field"><label for="name">Tu nombre</label><input id="name" autocomplete="name" required maxlength="80"></div>
             ${passwordFieldHtml()}`
      }
      <button class="primary wide" type="submit">Sumarme</button>
    </form></div>`;
  const form = document.getElementById("accept");
  (form.name || form.password).focus();
  const password = invitation.hasAccount ? null : wirePasswordField(form, { inputs: () => [form.name.value, invitation.email] });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (password && !password.isOk()) return show(document.getElementById("msg"), "La contraseña todavía no alcanza: mirá lo que dice debajo.");
    try {
      const result = await api(`/api/invitations/${encodeURIComponent(token)}/accept`, {
        method: "POST",
        body: { name: form.name?.value, password: form.password.value },
        button: form.querySelector("button[type=submit]"),
      });
      await loadMe();
      go(`/p/${result.publicationId}/inicio`, { replace: true });
    } catch (error) {
      show(document.getElementById("msg"), error.message);
    }
  });
}

// ---------- El panel ----------

function renderShell(pub, tab, sub = null) {
  const { user, publications } = state.me;
  document.title = `${pub ? pub.name : "RedactIA"} · RedactIA`;
  const options = publications.map((item) => `<option value="${item.id}"${item.id === pub?.id ? " selected" : ""}>${esc(item.name)}</option>`).join("");
  const tabs = pub
    ? [["inicio", "Redacción"], ["archivo", "Archivo"], ...(pub.role !== "redactor" ? [["lectores", "Lectores"], ["boletin", "Boletín"]] : []), ...(pub.role === "admin" ? [["configuracion", "Configuración"], ["sitio", "Sitio"], ["equipo", "Equipo"]] : [])]
        .map(([id, label]) => `<a href="/p/${pub.id}/${id}" data-go${id === tab || (id === "inicio" && sub) ? ' aria-current="page"' : ""}>${label}</a>`)
        .join("")
    : "";
  app.innerHTML = `
    <header class="top">
      <a class="brand" href="/" data-go>Redact<b>IA</b></a>
      ${publications.length ? `<select id="pub" aria-label="Publicación">${pub ? "" : "<option>Elegí una publicación</option>"}${options}</select>` : ""}
      ${user.isSuperadmin ? `<a class="button secondary" href="/nueva" data-go>+ Nueva publicación</a>` : ""}
      <span class="spacer"></span>
      <a class="who" href="/cuenta" data-go title="Mi cuenta">${esc(user.name || user.email)}</a>
      <button class="secondary" id="logout" type="button">Salir</button>
    </header>
    ${pub ? `<nav class="tabs" aria-label="Secciones">${tabs}</nav>` : ""}
    <main id="main"></main>`;
  document.getElementById("pub")?.addEventListener("change", (event) => go(`/p/${event.target.value}/inicio`));
  document.getElementById("logout").addEventListener("click", async (event) => {
    await api("/api/logout", { method: "POST", body: {}, button: event.currentTarget }).catch(() => {});
    state.me = null;
    go("/");
  });
  const main = document.getElementById("main");
  if (tab === "nueva") return renderPublicationForm(main, null);
  if (tab === "cuenta") return renderAccount(main, user);
  if (tab === "vacio") return renderEmpty(main, user);
  if (tab === "configuracion") return renderPublicationForm(main, pub);
  if (tab === "equipo") return renderTeam(main, pub);
  if (tab === "sitio") return renderSite(main, pub);
  if (tab === "lectores") return renderReaders(main, pub);
  if (tab === "boletin") return renderNewsletter(main, pub);
  if (tab === "archivo") return renderArchive(main, pub);
  if (tab === "nota") return renderArticle(main, pub, sub);
  if (tab === "material") return renderMaterial(main, pub, sub);
  return renderDesk(main, pub);
}

// ---------- Mi cuenta ----------

function renderAccount(main, user) {
  document.title = "Mi cuenta · RedactIA";
  main.innerHTML = `
    <h1>Mi cuenta</h1>
    <p class="muted">${esc(user.email)}</p>
    <div id="msg" class="notice"></div>
    <form class="card" id="nameform">
      <h2>Tu nombre</h2>
      <p class="muted small">Es el que ve tu equipo en las notas que escribís o publicás.</p>
      <div class="copy-box"><input id="name" required maxlength="80" value="${esc(user.name)}" aria-label="Tu nombre"><button class="primary" type="submit">Guardar</button></div>
    </form>
    <form class="card" id="pwform">
      <h2>Cambiar la contraseña</h2>
      <div class="field"><label for="current">Contraseña actual</label><input id="current" type="password" autocomplete="current-password" required></div>
      ${passwordFieldHtml({ label: "Contraseña nueva" })}
      <p class="muted small">Al cambiarla se cierra tu sesión en las demás computadoras y celulares.</p>
      <button class="primary" type="submit">Cambiar la contraseña</button>
    </form>
    ${
      user.isSuperadmin
        ? `<form class="card" id="mailcheck">
      <h2>Emails de RedactIA</h2>
      <p class="small" id="mailfrom">Revisando…</p>
      <div id="mailmsg" class="notice"></div>
      <p class="muted small">Invitaciones, cambiar la contraseña y boletines salen desde esta dirección (EMAIL_FROM en Vercel). Para que lleguen a cualquiera, su dominio tiene que estar verificado en Resend.</p>
      <button class="secondary" type="submit">Mandarme un email de prueba</button>
    </form>`
        : ""
    }`;
  const mailCheck = main.querySelector("#mailcheck");
  if (mailCheck) {
    api("/api/me/email-check")
      .then((info) => (main.querySelector("#mailfrom").innerHTML = info.ready ? `Salen desde <b>${esc(info.from)}</b>.` : esc(info.missing)))
      .catch(() => {});
    mailCheck.addEventListener("submit", async (event) => {
      event.preventDefault();
      try {
        const result = await api("/api/me/email-check", { method: "POST", body: {}, button: event.submitter });
        show(main.querySelector("#mailmsg"), `Listo: Resend lo aceptó y lo mandó a ${result.to}. Si no llega en unos minutos, mirá en spam.`, "ok");
      } catch (error) {
        show(main.querySelector("#mailmsg"), error.message);
      }
    });
  }
  const msg = main.querySelector("#msg");
  const nameForm = main.querySelector("#nameform");
  nameForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      await api("/api/me", { method: "PUT", body: { name: nameForm.name.value }, button: event.submitter });
      await loadMe();
      renderShell(null, "cuenta");
      show(document.getElementById("msg"), "Listo, tu nombre quedó guardado.", "ok");
    } catch (error) {
      show(msg, error.message);
    }
  });
  const pwForm = main.querySelector("#pwform");
  const password = wirePasswordField(pwForm, { inputs: () => [nameForm.name.value, user.email] });
  pwForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!password.isOk()) return show(msg, "La contraseña nueva todavía no alcanza: mirá lo que dice debajo.");
    try {
      await api("/api/me/password", { method: "POST", body: { current: pwForm.current.value, password: pwForm.password.value }, button: event.submitter });
      pwForm.reset();
      pwForm.querySelector(".pw-meter").dataset.score = "";
      pwForm.querySelector(".pw-label").textContent = "";
      pwForm.querySelector(".pw-problems").innerHTML = "";
      pwForm.querySelector(".pw-suggestion").hidden = true;
      show(msg, "Listo, tu contraseña cambió.", "ok");
      msg.scrollIntoView({ block: "center" });
    } catch (error) {
      show(msg, error.message);
    }
  });
}

function renderEmpty(main, user) {
  main.innerHTML = user.isSuperadmin
    ? `<div class="card empty"><h2>Todavía no hay publicaciones</h2><p class="muted">Creá la primera: un medio, un blog o cualquier sitio que publique notas.</p><a class="button primary" href="/nueva" data-go>Crear una publicación</a></div>`
    : `<div class="card empty"><h2>Todavía no estás en ninguna publicación</h2><p class="muted">Pedile a quien administra tu publicación que te invite.</p></div>`;
}

// ---------- Configuración (y nueva publicación) ----------

function sectionRow(section = { name: "", color: "#57606a", stockPhotos: true }) {
  return `<div class="section-row">
    <input type="text" data-name value="${esc(section.name)}" aria-label="Nombre de la sección" maxlength="40" placeholder="Nombre de la sección">
    <input type="color" value="${esc(section.color)}" aria-label="Color de la sección">
    <input type="text" class="hex" data-hex value="${esc(section.color)}" maxlength="7" spellcheck="false" aria-label="Código del color (por ejemplo, #c2410c)">
    <label class="check" title="Si el material no trae fotos, la IA puede buscar fotos de banco (salen como «Imagen ilustrativa»)"><input type="checkbox" data-stock ${section.stockPhotos === false ? "" : "checked"}> Fotos ilustrativas</label>
    <button class="secondary" type="button" data-remove aria-label="Quitar la sección">✕</button>
  </div>`;
}

function renderPublicationForm(main, pub) {
  const isNew = !pub;
  const data = pub || { name: "", slug: "", domain: "", language: "es-AR", voice: "", audience: "", zone: "", styleRules: "", sections: null, inNetwork: false, defaultFormat: "" };
  const formats = { "": "Que elija la IA según el material", breve: "Breve (120 a 250 palabras)", noticia: "Noticia (350 a 700 palabras)", nota: "Nota (800 a 1.300 palabras, con subtítulos)" };
  const languages = Object.entries(state.me.languages).map(([id, label]) => `<option value="${id}"${id === data.language ? " selected" : ""}>${esc(label)}</option>`).join("");
  const sections = data.sections || [
    { name: "Locales", color: "#d23a2f" }, { name: "Política", color: "#1f6feb" }, { name: "Economía", color: "#1a7f37" }, { name: "Sociedad", color: "#9a6700" },
    { name: "Policiales", color: "#8250df", stockPhotos: false }, { name: "Deportes", color: "#bf3989" }, { name: "Cultura", color: "#0a7ea4" }, { name: "Opinión", color: "#57606a" },
  ];
  main.innerHTML = `
    <h1>${isNew ? "Nueva publicación" : "Configuración"}</h1>
    <p class="muted">${isNew ? "Un medio, un blog o cualquier sitio que publique notas. Todo se puede cambiar después." : "Esto es lo que la IA sabe de la publicación cuando escribe."}</p>
    <form id="pubform">
      <div id="msg" class="notice"></div>
      <div class="card">
        <h3>Datos</h3>
        <div class="row">
          <div class="field"><label for="name">Nombre</label><input id="name" required maxlength="80" value="${esc(data.name)}"></div>
          <div class="field"><label for="slug">Dirección corta<span class="hint">Se arma sola con el nombre.</span></label><input id="slug" maxlength="60" value="${esc(data.slug)}" placeholder="mi-medio"></div>
        </div>
        <div class="row">
          <div class="field"><label for="domain">Dominio<span class="hint">Donde se publica. Opcional.</span></label><input id="domain" value="${esc(data.domain)}" placeholder="www.mimedio.com"></div>
          <div class="field"><label for="language">Idioma</label><select id="language">${languages}</select></div>
        </div>
      </div>
      <div class="card">
        <h3>Cómo escribe</h3>
        <div class="field"><label for="zone">Zona<span class="hint">La ciudad o región que cubre. La búsqueda web mira primero ahí.</span></label><input id="zone" maxlength="120" value="${esc(data.zone)}" placeholder="Alta Gracia, Córdoba"></div>
        <div class="field"><label for="audience">A quién le habla</label><textarea id="audience" maxlength="1000" placeholder="Vecinos de la ciudad y de la región: gente común, no especialistas.">${esc(data.audience)}</textarea></div>
        <div class="field"><label for="voice">La voz<span class="hint">Cómo suena la publicación: tono, registro, qué la distingue.</span></label><textarea id="voice" maxlength="2000" placeholder="Directa y cercana, sin solemnidad. Frases cortas.">${esc(data.voice)}</textarea></div>
        <div class="field"><label for="defaultFormat">Formato<span class="hint">El largo con el que escribe la IA si no se elige otro al pedir la nota.</span></label><select id="defaultFormat">${Object.entries(formats).map(([id, label]) => `<option value="${id}"${id === (data.defaultFormat || "") ? " selected" : ""}>${label}</option>`).join("")}</select></div>
        <div class="field"><label for="styleRules">Reglas de estilo<span class="hint">Una por línea. La IA las cumple siempre.</span></label><textarea id="styleRules" maxlength="3000" placeholder="No adjetivar.&#10;Atribuir siempre: quién lo dijo y dónde.&#10;Cifras en números.">${esc(data.styleRules)}</textarea></div>
      </div>
      <div class="card">
        <h3>Secciones</h3>
        <p class="muted small">«Fotos ilustrativas»: si el material no trae fotos, la IA busca en un banco y salen marcadas como ilustrativas. Conviene apagarlo en Policiales.</p>
        <div class="sections" id="sections">${sections.map(sectionRow).join("")}</div>
        <button class="secondary" type="button" id="addsection">+ Agregar sección</button>
      </div>
      <div class="card">
        <h3>La red</h3>
        <label class="check"><input type="checkbox" id="inNetwork" ${data.inNetwork ? "checked" : ""}> Está en la red</label>
        <p class="muted small">Las publicaciones de la red ven las notas que publican las demás y pueden escribir su propia versión: la IA la escribe de nuevo, con su voz y para su público, y cita la original. Sus notas publicadas también las ven las otras.</p>
      </div>
      <button class="primary" type="submit">${isNew ? "Crear la publicación" : "Guardar los cambios"}</button>
    </form>
    ${isNew ? "" : aiLimitCard(data)}`;
  if (!isNew) wireAiLimit(main, pub);
  const form = document.getElementById("pubform");
  const list = document.getElementById("sections");
  let slugTouched = Boolean(data.slug);
  form.slug.addEventListener("input", () => (slugTouched = true));
  form.name.addEventListener("input", () => {
    if (!slugTouched) form.slug.value = form.name.value.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  });
  document.getElementById("addsection").addEventListener("click", () => {
    const palette = ["#d23a2f", "#1f6feb", "#1a7f37", "#9a6700", "#8250df", "#bf3989", "#0a7ea4", "#57606a"];
    const used = new Set([...list.querySelectorAll("input[type=color]")].map((input) => input.value));
    const color = palette.find((item) => !used.has(item)) || palette[list.children.length % palette.length];
    list.insertAdjacentHTML("beforeend", sectionRow({ name: "", color }));
    list.lastElementChild.querySelector("input").focus();
  });
  list.addEventListener("click", (event) => {
    if (event.target.closest("[data-remove]")) event.target.closest(".section-row").remove();
  });
  // El color se elige en el cuadrito o pegando su código: los dos quedan iguales.
  list.addEventListener("input", (event) => {
    const row = event.target.closest(".section-row");
    if (!row) return;
    const picker = row.querySelector("input[type=color]");
    const hex = row.querySelector("[data-hex]");
    if (event.target === picker) hex.value = picker.value;
    if (event.target === hex) {
      const code = hex.value.trim().replace(/^#?/, "#").toLowerCase();
      if (/^#[0-9a-f]{6}$/.test(code)) picker.value = code;
    }
  });
  list.addEventListener("change", (event) => {
    if (event.target.matches("[data-hex]")) event.target.value = event.target.closest(".section-row").querySelector("input[type=color]").value;
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const body = {
      name: form.name.value,
      slug: form.slug.value,
      domain: form.domain.value,
      language: form.language.value,
      zone: form.zone.value,
      audience: form.audience.value,
      voice: form.voice.value,
      styleRules: form.styleRules.value,
      inNetwork: form.inNetwork.checked,
      defaultFormat: form.defaultFormat.value,
      sections: [...list.querySelectorAll(".section-row")].map((row) => ({ name: row.querySelector("[data-name]").value, color: row.querySelector("input[type=color]").value, stockPhotos: row.querySelector("[data-stock]").checked })),
    };
    try {
      const result = await api(isNew ? "/api/publications" : `/api/publications/${pub.id}`, { method: isNew ? "POST" : "PUT", body, button: event.submitter });
      await loadMe();
      if (isNew) return go(`/p/${result.publication.id}/configuracion`);
      renderShell(state.me.publications.find((item) => item.id === pub.id), "configuracion");
      show(document.getElementById("msg"), "Listo, los cambios quedaron guardados.", "ok");
    } catch (error) {
      show(document.getElementById("msg"), error.message);
      document.getElementById("msg").scrollIntoView({ block: "center" });
    }
  });
}

/**
 * El tope mensual de IA: lo ve el administrador de la publicación y solo lo cambia el superadmin de RedactIA (quien paga
 * la IA). Al llegar, la IA no escribe más hasta el mes siguiente.
 */
function aiLimitCard(pub) {
  const limit = Number(pub.aiLimitUsd) || 0;
  const editable = state.me.user.isSuperadmin;
  return `<form class="card" id="ailimit">
    <h3>Tope de IA por mes</h3>
    <div id="limitmsg" class="notice"></div>
    <p class="small">${limit ? `La IA de ${esc(pub.name)} puede gastar hasta <b>USD ${limit.toFixed(2)}</b> por mes. Al llegar, deja de escribir hasta el 1° del mes siguiente.` : `${esc(pub.name)} no tiene tope: la IA escribe todo lo que se le pida.`}</p>
    ${
      editable
        ? `<div class="copy-box"><input id="limitusd" inputmode="decimal" value="${limit ? limit.toFixed(2) : "0"}" aria-label="Tope en dólares por mes (0 = sin tope)"><button class="secondary" type="submit">Guardar el tope</button></div>
           <p class="muted small">En dólares por mes; 0 = sin tope. Solo lo ve editable el superadmin de RedactIA.</p>`
        : `<p class="muted small">Lo cambia quien administra RedactIA.</p>`
    }
  </form>`;
}

function wireAiLimit(main, pub) {
  const form = main.querySelector("#ailimit");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.limitusd) return;
    try {
      const { publication } = await api(`/api/publications/${pub.id}/ai-limit`, { method: "PUT", body: { usd: form.limitusd.value }, button: event.submitter });
      await loadMe();
      form.outerHTML = aiLimitCard({ ...pub, ...publication });
      wireAiLimit(main, { ...pub, ...publication });
      show(main.querySelector("#limitmsg"), publication.aiLimitUsd ? `Listo: tope de USD ${publication.aiLimitUsd.toFixed(2)} por mes.` : "Listo: sin tope.", "ok");
    } catch (error) {
      show(main.querySelector("#limitmsg"), error.message);
    }
  });
}

// ---------- Equipo ----------

async function renderTeam(main, pub) {
  main.innerHTML = `<h1>Equipo</h1><p class="loading">Cargando…</p>`;
  const { members, invitations } = await api(`/api/publications/${pub.id}/team`);
  const roleOptions = (current) => state.me.roles.map((role) => `<option value="${role.id}"${role.id === current ? " selected" : ""}>${role.label}</option>`).join("");
  const date = (value) => (value ? new Date(value).toLocaleDateString("es-AR", { day: "numeric", month: "short" }) : "Nunca");
  main.innerHTML = `
    <h1>Equipo</h1>
    <p class="muted">Redactor: carga material y escribe borradores. Editor: además revisa y publica. Administrador: además configura la publicación y maneja el equipo.</p>
    <div id="msg" class="notice"></div>
    <form class="card" id="invite">
      <h3>Invitar a alguien</h3>
      <div class="row">
        <div class="field"><label for="invemail">Email</label><input id="invemail" type="email" required></div>
        <div class="field" style="flex:0 1 180px"><label for="invrole">Rol</label><select id="invrole">${roleOptions("redactor")}</select></div>
        <div class="field" style="flex:0 0 auto"><button class="primary" type="submit">Crear la invitación</button></div>
      </div>
      <div id="invlink"></div>
    </form>
    <div class="card">
      <h3>En el equipo (${members.length})</h3>
      ${
        members.length
          ? `<table><thead><tr><th>Persona</th><th>Última vez</th><th>Rol</th><th></th></tr></thead><tbody>${members
              .map(
                (member) => `<tr data-user="${member.id}">
                  <td><b>${esc(member.name || "—")}</b><br><span class="muted small">${esc(member.email)}</span></td>
                  <td class="muted small">${date(member.lastLoginAt)}</td>
                  <td><select data-role aria-label="Rol de ${esc(member.name || member.email)}">${roleOptions(member.role)}</select></td>
                  <td><button class="danger" type="button" data-removeuser>Sacar</button></td>
                </tr>`
              )
              .join("")}</tbody></table>`
          : `<p class="muted">Todavía no hay nadie. Invitá a la primera persona arriba.</p>`
      }
    </div>
    ${
      invitations.length
        ? `<div class="card"><h3>Invitaciones sin aceptar</h3><table><tbody>${invitations
            .map((item) => `<tr data-email="${esc(item.email)}"><td>${esc(item.email)}</td><td class="muted small">vence el ${date(item.expiresAt)}</td><td>${esc(state.me.roles.find((role) => role.id === item.role)?.label || item.role)}</td><td><button class="link" type="button" data-cancel>Cancelar</button></td></tr>`)
            .join("")}</tbody></table></div>`
        : ""
    }`;
  const msg = document.getElementById("msg");
  const reload = async (notice) => {
    await renderTeam(main, pub);
    if (notice) show(document.getElementById("msg"), notice, "ok");
  };
  const invite = document.getElementById("invite");
  invite.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const result = await api(`/api/publications/${pub.id}/invitations`, { method: "POST", body: { email: invite.invemail.value, role: invite.invrole.value }, button: event.submitter });
      const email = invite.invemail.value;
      await reload();
      // Por WhatsApp: abre WhatsApp con el mensaje escrito, para elegir a quién mandárselo.
      const whatsapp = `https://wa.me/?text=${encodeURIComponent(`Te invité a ${pub.name} en RedactIA. Entrá con este link para sumarte (sirve una sola vez y vence en ${result.days} días): ${result.link}`)}`;
      document.getElementById("invlink").innerHTML = `
        <div class="notice ok">${result.emailed ? `Listo: le mandamos la invitación por email a <b>${esc(email)}</b>. Si no le llega, mandale el link por WhatsApp o copialo.` : `Listo. Mandale este link a <b>${esc(email)}</b> por WhatsApp o copialo.`} Sirve una sola vez y vence en ${result.days} días.</div>
        <div class="copy-box"><input id="link" readonly value="${esc(result.link)}" aria-label="Link de la invitación"><button class="secondary" type="button" id="copy">Copiar</button><a class="button whatsapp" id="wa" href="${esc(whatsapp)}" target="_blank" rel="noopener">WhatsApp</a></div>`;
      const copy = document.getElementById("copy");
      copy.addEventListener("click", async () => {
        const input = document.getElementById("link");
        input.select();
        await (navigator.clipboard ? navigator.clipboard.writeText(input.value) : Promise.reject()).catch(() => document.execCommand("copy"));
        copy.textContent = "¡Copiado!";
      });
    } catch (error) {
      show(msg, error.message);
    }
  });
  main.querySelectorAll("select[data-role]").forEach((select) =>
    select.addEventListener("change", async () => {
      const userId = select.closest("tr").dataset.user;
      const before = members.find((member) => member.id === userId)?.role;
      select.disabled = true;
      try {
        await api(`/api/publications/${pub.id}/team/${userId}`, { method: "PUT", body: { role: select.value } });
        await loadMe();
        if (state.me.publications.find((item) => item.id === pub.id)?.role !== "admin") return go(`/p/${pub.id}/inicio`);
        await reload("Listo, cambió el rol.");
      } catch (error) {
        select.value = before;
        select.disabled = false;
        show(msg, error.message);
      }
    })
  );
  main.querySelectorAll("[data-removeuser]").forEach((button) =>
    button.addEventListener("click", async () => {
      const row = button.closest("tr");
      const who = row.querySelector("b").textContent;
      if (!confirm(`¿Sacar a ${who} del equipo de ${pub.name}?`)) return;
      try {
        await api(`/api/publications/${pub.id}/team/${row.dataset.user}`, { method: "DELETE", button });
        await reload(`Listo, ${who} ya no es del equipo.`);
      } catch (error) {
        show(msg, error.message);
      }
    })
  );
  main.querySelectorAll("[data-cancel]").forEach((button) =>
    button.addEventListener("click", async () => {
      const email = button.closest("tr").dataset.email;
      try {
        await api(`/api/publications/${pub.id}/invitations?email=${encodeURIComponent(email)}`, { method: "DELETE", button });
        await reload("Listo, la invitación quedó cancelada.");
      } catch (error) {
        show(msg, error.message);
      }
    })
  );
}

setHelpers({ api, esc, go, show });
setSiteHelpers({ api, esc, show });
setReadersHelpers({ api, esc, show });
setNewsletterHelpers({ api, esc, show });
setArchiveHelpers({ api, esc, go, show });
// Dentro del modal de Brykko: avisa cuando la primera pantalla ya está dibujada, para que el modal saque su carga recién ahí.
render().finally(() => EMBEDDED && window.parent.postMessage({ type: "redactia:ready" }, "*"));
