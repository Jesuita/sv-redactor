import test from "node:test";
import assert from "node:assert/strict";
import { createLoginLimiter, hashPassword, hashToken, newToken, passwordProblem, readCookie, sessionCookie, verifyPassword } from "./auth.js";

test("passwords are hashed with a salt and verified", async () => {
  const stored = await hashPassword("una clave larga");
  assert.match(stored, /^scrypt\$/);
  assert.notEqual(stored, await hashPassword("una clave larga"));
  assert.equal(await verifyPassword("una clave larga", stored), true);
  assert.equal(await verifyPassword("otra clave", stored), false);
  assert.equal(await verifyPassword("x", "basura"), false);
});

test("short passwords are rejected", () => {
  assert.match(passwordProblem("corta"), /10/);
  assert.equal(passwordProblem("suficientemente larga"), "");
});

test("tokens are random and only their hash is stored", () => {
  const a = newToken();
  const b = newToken();
  assert.notEqual(a.token, b.token);
  assert.equal(a.hash, hashToken(a.token));
  assert.notEqual(a.hash, a.token);
});

test("session cookie is HttpOnly, Lax and Secure on https", () => {
  const cookie = sessionCookie("abc", { secure: true });
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  assert.match(cookie, /Secure/);
  assert.doesNotMatch(sessionCookie("abc", { secure: false }), /Secure/);
  assert.equal(readCookie("x=1; rx_session=abc%20d", "rx_session"), "abc d");
});

test("login limiter blocks after too many failures and resets", () => {
  let clock = 0;
  const limiter = createLoginLimiter({ max: 3, windowMs: 1000, now: () => clock });
  for (let i = 0; i < 3; i += 1) limiter.fail("a@b.com");
  assert.equal(limiter.blocked("a@b.com"), true);
  clock = 2000;
  assert.equal(limiter.blocked("a@b.com"), false);
  limiter.fail("a@b.com");
  limiter.reset("a@b.com");
  assert.equal(limiter.blocked("a@b.com"), false);
});
