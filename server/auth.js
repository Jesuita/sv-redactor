/**
 * Contraseñas, sesiones e invitaciones (REDACTIA_WORK_PLAN.md, etapa 0). Sin base de datos: lo que se guarda en la base
 * es siempre el hash del token, nunca el token, así una copia de la base no sirve para entrar.
 */
import { randomBytes, scrypt as scryptCallback, timingSafeEqual, createHash } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCallback);
const KEY_LENGTH = 64;
const COST = { N: 16384, r: 8, p: 1 };

import { MIN_LENGTH, passwordStrength } from "../public/password.js";

export const MIN_PASSWORD = MIN_LENGTH;
export const SESSION_COOKIE = "rx_session";
export const SESSION_DAYS = 30;
export const INVITATION_DAYS = 7;

/** "" si la contraseña sirve; si no, qué le falta. `inputs`: nombre y email de la persona (no deben estar adentro). */
export function passwordProblem(password, inputs = []) {
  const value = String(password || "");
  if (value.length < MIN_PASSWORD) return `La contraseña necesita al menos ${MIN_PASSWORD} caracteres.`;
  if (value.length > 200) return "La contraseña es demasiado larga.";
  const strength = passwordStrength(value, inputs);
  return strength.ok ? "" : `La contraseña es ${strength.label.toLowerCase()}: ${strength.problems[0] || "hacela más larga."}`;
}

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scrypt(String(password), salt, KEY_LENGTH, COST);
  return `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(password, stored) {
  const [kind, salt, hash] = String(stored || "").split("$");
  if (kind !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64");
  const key = await scrypt(String(password || ""), Buffer.from(salt, "base64"), expected.length, COST);
  return key.length === expected.length && timingSafeEqual(key, expected);
}

/** Un token al azar para mandar (cookie o link) y su hash para guardar. */
export function newToken() {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token) };
}

export const hashToken = (token) => createHash("sha256").update(String(token || "")).digest("hex");

export function readCookie(header, name) {
  for (const part of String(header || "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return "";
}

/** La cookie de la sesión: solo para el servidor (HttpOnly), y Secure cuando la dirección es https. */
export function sessionCookie(token, { secure, maxAgeDays = SESSION_DAYS } = {}) {
  const parts = [`${SESSION_COOKIE}=${encodeURIComponent(token)}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${Math.round(maxAgeDays * 86400)}`];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export const clearSessionCookie = ({ secure } = {}) => sessionCookie("", { secure, maxAgeDays: 0 });

/**
 * Freno simple para quien prueba contraseñas: 8 intentos fallidos por email en 15 minutos. Vive en la memoria de cada
 * instancia del servidor; alcanza para frenar a un script, no reemplaza a un firewall.
 */
export function createLoginLimiter({ max = 8, windowMs = 15 * 60 * 1000, now = () => Date.now() } = {}) {
  const failures = new Map();
  const recent = (key) => (failures.get(key) || []).filter((at) => now() - at < windowMs);
  return {
    blocked: (key) => recent(key).length >= max,
    fail: (key) => failures.set(key, [...recent(key), now()]),
    reset: (key) => failures.delete(key),
  };
}
