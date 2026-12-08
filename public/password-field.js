/**
 * El campo para elegir una contraseña: indicador de fuerza mientras se escribe (con la misma regla que el servidor,
 * public/password.js), "Mostrar" y "Sugerir una" (una frase al azar, fácil de recordar y muy segura). Sin la validación
 * del navegador: su globito taparía nuestra explicación de qué le falta.
 */
import { MIN_LENGTH, passwordStrength, suggestPassword } from "./password.js";

const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[char]));

export function passwordFieldHtml({ id = "password", label = "Elegí una contraseña" } = {}) {
  return `<div class="field pw-field">
    <label for="${id}">${esc(label)}<span class="hint">Al menos ${MIN_LENGTH} caracteres. Una frase de varias palabras es fácil de recordar y muy segura.</span></label>
    <div class="pw-row">
      <input id="${id}" type="password" autocomplete="new-password" maxlength="200" required aria-describedby="${id}-meter">
      <button class="secondary" type="button" data-pw-toggle aria-controls="${id}">Mostrar</button>
    </div>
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
  toggle.addEventListener("click", () => {
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    toggle.textContent = show ? "Ocultar" : "Mostrar";
  });
  field.querySelector("[data-pw-suggest]").addEventListener("click", () => {
    const value = suggestPassword(random);
    input.value = value;
    input.type = "text";
    toggle.textContent = "Ocultar";
    suggestion.hidden = false;
    suggestion.innerHTML = `Anotala o guardala en tu gestor de contraseñas: <b>${esc(value)}</b>`;
    update();
    input.focus();
  });
  return { isOk: () => update().ok };
}
