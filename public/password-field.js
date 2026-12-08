/**
 * El campo para elegir una contraseña: indicador de fuerza mientras se escribe (con la misma regla que el servidor,
 * public/password.js), "Mostrar" y "Sugerir una" (una frase al azar, fácil de recordar y muy segura). Sin la validación
 * del navegador: su globito taparía nuestra explicación de qué le falta.
 */
import { MIN_LENGTH, passwordStrength, suggestPassword } from "./password.js";

const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[char]));

// El ojito dentro del campo: muestra u oculta la contraseña.
const EYE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5c5 0 8.7 3.4 10 7-1.3 3.6-5 7-10 7S3.3 15.6 2 12c1.3-3.6 5-7 10-7Zm0 2c-3.6 0-6.5 2.2-7.8 5 1.3 2.8 4.2 5 7.8 5s6.5-2.2 7.8-5c-1.3-2.8-4.2-5-7.8-5Zm0 2a3 3 0 1 1 0 6 3 3 0 0 1 0-6Z"/></svg>';
const EYE_OFF = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3.7 2.3 18 18-1.4 1.4-3.1-3.1A11 11 0 0 1 12 19c-5 0-8.7-3.4-10-7a11.6 11.6 0 0 1 3.6-4.9L2.3 3.7l1.4-1.4ZM7 8.5A9.4 9.4 0 0 0 4.2 12c1.3 2.8 4.2 5 7.8 5 1.2 0 2.4-.3 3.5-.7l-1.7-1.7A3 3 0 0 1 9.4 10.2L7 8.5ZM12 5c5 0 8.7 3.4 10 7-.6 1.6-1.6 3.1-2.9 4.3l-1.4-1.4c.9-.8 1.6-1.8 2.1-2.9-1.3-2.8-4.2-5-7.8-5-.6 0-1.2.1-1.8.2L8.6 5.6C9.7 5.2 10.8 5 12 5Z"/></svg>';

export const eyeButtonHtml = (id) => `<button class="pw-eye" type="button" data-pw-toggle aria-controls="${esc(id)}" aria-label="Mostrar la contraseña" aria-pressed="false">${EYE}</button>`;

export function setShown(button, input, show) {
  input.type = show ? "text" : "password";
  button.innerHTML = show ? EYE_OFF : EYE;
  button.setAttribute("aria-label", show ? "Ocultar la contraseña" : "Mostrar la contraseña");
  button.setAttribute("aria-pressed", String(show));
}

/** Le pone el ojito a cada campo de contraseña de `root` que todavía no lo tiene (entrar, contraseña actual, etc.). */
export function addPasswordEyes(root) {
  root.querySelectorAll('input[type="password"]').forEach((input) => {
    if (input.closest(".pw-wrap")) return;
    const wrap = document.createElement("span");
    wrap.className = "pw-wrap";
    input.replaceWith(wrap);
    wrap.append(input);
    wrap.insertAdjacentHTML("beforeend", eyeButtonHtml(input.id || ""));
    const button = wrap.querySelector(".pw-eye");
    button.addEventListener("click", () => setShown(button, input, input.type === "password"));
  });
}

export function passwordFieldHtml({ id = "password", label = "Elegí una contraseña" } = {}) {
  return `<div class="field pw-field">
    <label for="${id}">${esc(label)}<span class="hint">Al menos ${MIN_LENGTH} caracteres. Una frase de varias palabras es fácil de recordar y muy segura.</span></label>
    <span class="pw-wrap">
      <input id="${id}" type="password" autocomplete="new-password" maxlength="200" required aria-describedby="${id}-meter">
      ${eyeButtonHtml(id)}
    </span>
    <div class="pw-meter" id="${id}-meter" aria-live="polite">
      <div class="pw-bars" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
      <span class="pw-label"></span>
    </div>
    <ul class="pw-problems"></ul>
    <button class="link pw-suggest" type="button" data-pw-suggest>Sugerir una contraseña</button>
    <p class="pw-suggestion" hidden></p>
  </div>`;
}

const random = (n) => {
  // Sin sesgo: se descartan los valores que no reparten parejo.
  const limit = Math.floor(0x100000000 / n) * n;
  const buffer = new Uint32Array(1);
  do crypto.getRandomValues(buffer);
  while (buffer[0] >= limit);
  return buffer[0] % n;
};

/**
 * Engancha el campo. `inputs()`: nombre y email de la persona (la contraseña no debería tenerlos).
 * Devuelve `isOk()` para revisar antes de mandar.
 */
export function wirePasswordField(root, { id = "password", inputs = () => [] } = {}) {
  const input = root.querySelector(`#${id}`);
  const field = input.closest(".pw-field");
  const meter = field.querySelector(".pw-meter");
  const label = field.querySelector(".pw-label");
  const problems = field.querySelector(".pw-problems");
  const toggle = field.querySelector("[data-pw-toggle]");
  const suggestion = field.querySelector(".pw-suggestion");
  const update = () => {
    const value = input.value;
    const result = passwordStrength(value, inputs());
    meter.dataset.score = value ? String(result.score) : "";
    label.textContent = value ? `${result.label}${result.ok ? "" : " · todavía no alcanza"}` : "";
    problems.innerHTML = value ? result.problems.map((text) => `<li>${esc(text)}</li>`).join("") : "";
    // Si ya alcanza, el aviso de "todavía no alcanza" sobra.
    if (result.ok) {
      input.form?.querySelectorAll(".notice.error").forEach((notice) => {
        if (/no alcanza/.test(notice.textContent)) {
          notice.className = "notice";
          notice.textContent = "";
        }
      });
    }
    return result;
  };
  input.addEventListener("input", update);
  toggle.addEventListener("click", () => setShown(toggle, input, input.type === "password"));
  field.querySelector("[data-pw-suggest]").addEventListener("click", () => {
    const value = suggestPassword(random);
    input.value = value;
    setShown(toggle, input, true);
    suggestion.hidden = false;
    suggestion.innerHTML = `Anotala o guardala en tu gestor de contraseñas: <b>${esc(value)}</b>`;
    update();
    input.focus();
  });
  return { isOk: () => update().ok };
}
