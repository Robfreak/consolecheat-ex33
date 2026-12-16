import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { copy, fill, initialLang, isLang } from "./messages.ts";

function shape(value: unknown, path = ""): string[] {
  if (typeof value === "string") return [path + ":" + [...value.matchAll(/\{([A-Za-z0-9]+)\}/g)].map((m) => m[1]).sort().join(",")];
  if (Array.isArray(value)) return [path + ":len" + value.length, ...value.flatMap((v, i) => shape(v, path + "[" + i + "]"))];
  if (value && typeof value === "object") return Object.keys(value).sort().flatMap((key) => shape((value as Record<string, unknown>)[key], path + "." + key));
  return [path + ":?"];
}

test("German and English have the same keys and placeholders", () => {
  assert.deepEqual(shape(copy.de), shape(copy.en));
  for (const lang of ["de", "en"] as const) for (const line of shape(copy[lang])) assert.ok(!line.endsWith(":?"), line);
});

test("German is the default language", () => {
  assert.equal(initialLang(null), "de");
  assert.equal(initialLang("fr"), "de");
  assert.equal(initialLang("en"), "en");
  assert.ok(isLang("de"));
  assert.equal(fill("{a} und {b}", { a: 1 }), "1 und {b}");
});

test("rules text names all tiebreakers in order and the storage key", () => {
  assert.match(copy.de.rulesGroups, /1\. Punkte, 2\. direkter Vergleich.*3\. Differenz, 4\. Setzplatz/);
  assert.match(copy.en.rulesGroups, /1\. points, 2\. head-to-head.*3\. difference, 4\. seed/);
  for (const lang of ["de", "en"] as const) assert.match(copy[lang].storageNote, /consolecheat-bracket-v1/);
});

test("the tool wires a11y, pad polling, guards, TV mode, reduced motion and confirms", () => {
  const ui = readFileSync(new URL("./Bracket.tsx", import.meta.url), "utf8");
  assert.match(ui, /aria-live="polite"/);
  assert.match(ui, /pollPads\(readPads\(\), padMem\.current\)/);
  assert.match(ui, /keyDir\(e, target\)/);
  assert.match(ui, /requestFullscreen/);
  assert.match(ui, /prefers-reduced-motion: reduce/);
  assert.match(ui, /role="alertdialog"/);
  assert.match(ui, /ch\.resets\.length/);
  assert.match(ui, /aria-pressed/);
  assert.match(ui, /if \(!dirty\.current\) return;/);
  assert.equal((ui.match(/function [A-Z]\w*\(\{/g) ?? []).length, 1, "only the exported component; no components declared inside the render (would remount and lose focus)");
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /\.bracket-scroll \{\s*overflow-x: auto;/);
  assert.match(css, /\.tool-root\.tv/);
});
