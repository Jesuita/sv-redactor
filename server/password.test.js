import test from "node:test";
import assert from "node:assert/strict";
import { passwordStrength, suggestPassword } from "../public/password.js";
import { passwordProblem } from "./auth.js";

const inputs = ["Gustavo Pérez", "gperez@gmail.com"];
const ok = (password) => passwordStrength(password, inputs).ok;

test("common, short, personal and repeated passwords are rejected", () => {
  for (const password of ["123456", "contraseña", "Argentina2026!", "bocajuniors12", "Password123!", "qwerty12345", "Mendoza#1987", "aaaaaaaaaaaa", "gustavo2026!!", "Suban2025vol", "gperez12345"]) {
    assert.equal(ok(password), false, password);
  }
});

test("long phrases and random strings are accepted", () => {
  for (const password of ["mi perro come fideos", "x7#Kq9!mPz2v", "elsolsaledenoche", "Tr3s-Gat0s-Azul3s"]) assert.equal(ok(password), true, password);
});

test("the strength explains what is wrong", () => {
  const result = passwordStrength("gustavo2026!!", inputs);
  assert.equal(result.label, "Muy débil");
  assert.match(result.problems.join(" "), /nombre/);
  assert.match(passwordStrength("corta", inputs).problems[0], /llevás 5/);
});

test("suggestions are five words and a number, and always strong", () => {
  let seed = 0;
  const random = (n) => (seed = (seed * 31 + 7) % 1000) % n;
  for (let i = 0; i < 50; i += 1) {
    const password = suggestPassword(random);
    assert.match(password, /^([a-z]+-){5}\d{2}$/);
    assert.equal(ok(password), true, password);
  }
});

test("the server uses the same rule and says why", () => {
  assert.match(passwordProblem("Argentina2026!", inputs), /muy débil: Es de las contraseñas más usadas/);
  assert.equal(passwordProblem("mi perro come fideos", inputs), "");
});
