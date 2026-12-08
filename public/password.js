/**
 * Qué tan fuerte es una contraseña. El mismo archivo lo usan el panel (el indicador mientras se escribe) y el servidor
 * (que no acepta las débiles), así nunca dicen cosas distintas. Sin dependencias ni DOM.
 *
 * La cuenta es simple y honesta: cuántas combinaciones habría que probar según el largo y los tipos de caracteres,
 * menos lo que la vuelve fácil de adivinar (las contraseñas más usadas, el propio nombre o email, repeticiones y
 * secuencias como "1234" o "qwerty"). Una frase larga de palabras comunes es fuerte; "Argentina2026!" no.
 */

export const MIN_LENGTH = 10;
export const MIN_SCORE = 2;
export const LEVELS = ["Muy débil", "Débil", "Aceptable", "Buena", "Muy buena"];

// Las más usadas (en castellano y en general), sin mayúsculas ni números al final.
const COMMON = new Set(
  "password contraseña contrasena clave secreto qwerty asdfgh zxcvbn azerty abc admin administrador root usuario user login bienvenido welcome hola holahola iloveyou teamo tequiero amor amorcito princesa princess dragon monkey master sunshine football futbol soccer baseball superman batman pokemon starwars argentina boca bocajuniors river riverplate racing independiente sanlorenzo talleres belgrano cordoba rosario mendoza buenosaires messi maradona diego lionel mateo santiago martina valentina sofia camila lucas juan maria jose carlos dios jesus cristo familia mama papa casa perro gato futbolista celular internet google facebook instagram whatsapp netflix redactia suban volumen sanos changeme cambiar temporal prueba test testing letmein trustno1 shadow killer hunter ranger buster soccer1 michael jordan charlie donald"
    .split(" ")
);

const SEQUENCES = ["abcdefghijklmnopqrstuvwxyz", "qwertyuiopasdfghjklzxcvbnm", "01234567890", "azertyuiop"];

const normalize = (text) => String(text || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

/** Partes del nombre y del email que no deberían estar en la contraseña (de 3 letras o más). */
function personalWords(inputs = []) {
  return inputs
    .flatMap((value) => normalize(value).split(/[^a-z0-9]+/))
    .filter((word) => word.length >= 3 && !["com", "net", "org", "gmail", "hotmail", "outlook", "yahoo"].includes(word));
}

function hasSequence(text, size = 4) {
  for (const seq of SEQUENCES) {
    for (let i = 0; i + size <= seq.length; i += 1) {
      const part = seq.slice(i, i + size);
      if (text.includes(part) || text.includes([...part].reverse().join(""))) return true;
    }
  }
  return false;
}

/**
 * { score 0-4, label, problems: [], ok } para `password`. `inputs`: nombre, email y otros datos de la persona.
 */
export function passwordStrength(password, inputs = []) {
  const value = String(password || "");
  const problems = [];
  if (!value) return { score: 0, label: LEVELS[0], problems: [`Al menos ${MIN_LENGTH} caracteres.`], ok: false };

  let pool = 0;
  if (/[a-z]/.test(value)) pool += 26;
  if (/[A-Z]/.test(value)) pool += 26;
  if (/[0-9]/.test(value)) pool += 10;
  if (/[^a-zA-Z0-9]/.test(value)) pool += 20;
  // Los caracteres repetidos aportan menos: se cuenta el largo "útil".
  const distinct = new Set(value).size;
  const usefulLength = Math.min(value.length, distinct * 2.5);
  let bits = usefulLength * Math.log2(Math.max(pool, 10));

  const plain = normalize(value);
  const core = plain.replace(/[^a-z]/g, "");
  if (COMMON.has(plain) || COMMON.has(core) || [...COMMON].some((word) => word.length >= 5 && core === word.repeat(Math.max(1, Math.round(core.length / word.length))))) {
    bits = Math.min(bits, 15);
    problems.push("Es de las contraseñas más usadas.");
  } else if (core.length >= 4 && [...COMMON].some((word) => word.length >= 4 && core.includes(word) && core.length - word.length < 4)) {
    bits = Math.min(bits - 30, 40);
    problems.push("Es una palabra muy común con algo agregado.");
  }
  const personal = personalWords(inputs).find((word) => plain.includes(word));
  if (personal) {
    // Si casi toda la contraseña es el nombre (más unos números o signos), es fácil de adivinar.
    bits = core.length - personal.length < 6 ? Math.min(bits, 25) : bits - 20;
    problems.push("No uses tu nombre ni tu email.");
  }
  if (/(.)\1{2,}/.test(value)) {
    bits -= 10;
    problems.push("Evitá repetir el mismo carácter.");
  }
  if (hasSequence(plain)) {
    bits -= 10;
    problems.push('Evitá secuencias como "1234" o "qwerty".');
  }
  if (/^(19|20)\d{2}$/.test(value.slice(-4)) && value.length < 16) bits -= 5;
  if (value.length < MIN_LENGTH) problems.unshift(`Al menos ${MIN_LENGTH} caracteres (llevás ${value.length}).`);

  const score = value.length < MIN_LENGTH ? Math.min(1, bits >= 30 ? 1 : 0) : bits < 30 ? 0 : bits < 45 ? 1 : bits < 60 ? 2 : bits < 80 ? 3 : 4;
  if (!problems.length && score < MIN_SCORE) problems.push("Hacela más larga: una frase de 4 o 5 palabras es fácil de recordar y muy segura.");
  return { score, label: LEVELS[score], problems, ok: value.length >= MIN_LENGTH && value.length <= 200 && score >= MIN_SCORE };
}

// Palabras simples y fáciles de escribir para sugerir frases (sin tildes ni eñes, para cualquier teclado).
const WORDS = (
  "agua aire arbol arena azul barco bosque brisa cafe calle campo canto cielo cine clavo coche color copa costa cubo dedo disco duna faro feria fideo flor foco fuego gato globo grano guante hielo hoja horno isla jarra lago lapiz leche libro limon lluvia luna madera mango manta mapa mar mesa miel mono monte nube nuez ola oro oso pala pan papel parque pasto pato pera perro piano pino pizza playa pluma puente queso radio rama rana reloj rio roca rosa ruta sal selva silla sol sopa taza techo tigre tomate tren trigo uva vaca vela verde viento vino yerba zorro"
).split(" ");

/** Una frase al azar de 5 palabras y un número, por ejemplo "nube-faro-queso-tigre-pala-47". `random(n)` da 0..n-1. */
export function suggestPassword(random) {
  const pick = () => WORDS[random(WORDS.length)];
  return [pick(), pick(), pick(), pick(), pick(), String(10 + random(90))].join("-");
}
