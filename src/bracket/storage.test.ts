import assert from "node:assert/strict";
import test from "node:test";
import { createTournament, proposeResult, resolve, champion, type Options } from "./bracket.ts";
import { STORE_KEY, defaultSetup, emptyState, loadState, parseImport, parseState, resetStore, saveState, serializeState } from "./storage.ts";

class Mem {
  data = new Map<string, string>();
  writes: string[] = [];
  getItem(k: string) {
    return this.data.has(k) ? (this.data.get(k) as string) : null;
  }
  setItem(k: string, v: string) {
    this.writes.push(k);
    this.data.set(k, String(v));
  }
  removeItem(k: string) {
    this.writes.push("-" + k);
    this.data.delete(k);
  }
}
const O = (o: Partial<Options> = {}): Options => ({ mode: "single", reset: true, groups: 1, advance: 0, ...o });
const names = ["Anna", "Ben", "Carla", "Dana", "Emil"];

test("round trip: setup and tournament with results, only its own key written", () => {
  let t = createTournament(names, O({ mode: "double" }), false);
  t = proposeResult(t, "W1-1", "p4")!.next;
  const state = { setup: { ...defaultSetup(), names: names.join("\n"), mode: "double" as const }, tournament: t };
  const m = new Mem();
  assert.ok(saveState(m, state));
  const raw = JSON.parse(m.getItem(STORE_KEY)!);
  assert.equal(raw.schema, "consolecheat-bracket");
  assert.equal(raw.version, 1);
  const back = loadState(m);
  assert.equal(back.status, "ok");
  assert.deepEqual(back.state, state);
  assert.deepEqual(m.writes, [STORE_KEY]);
});

test("missing, corrupt, other schema/version, broken tournament or blocked storage fall back to defaults", () => {
  assert.deepEqual(loadState(new Mem()), { state: emptyState(), status: "empty", skipped: 0 });
  const good = createTournament(names, O(), false);
  const variants = [
    "{",
    "null",
    "[]",
    JSON.stringify({ schema: "consolecheat-bracket", version: 2, setup: {}, tournament: null }),
    JSON.stringify({ schema: "consolecheat-snake", version: 1 }),
    JSON.stringify({ schema: "consolecheat-bracket", version: 1, tournament: { ...good, players: good.players.slice(0, 1) } }),
    JSON.stringify({ schema: "consolecheat-bracket", version: 1, tournament: { ...good, players: [...good.players, { id: "p9", name: "anna" }] } }),
    JSON.stringify({ schema: "consolecheat-bracket", version: 1, tournament: { ...good, options: { ...good.options, mode: "swiss" } } }),
    JSON.stringify({ schema: "consolecheat-bracket", version: 1, tournament: { ...good, options: { mode: "groups", reset: true, groups: 4, advance: 1 } } }),
    JSON.stringify({ schema: "consolecheat-bracket", version: 1, tournament: { ...good, results: [] } }),
  ];
  for (const raw of variants) {
    const m = new Mem();
    m.data.set(STORE_KEY, raw);
    const r = loadState(m);
    assert.equal(r.status, "corrupt", raw.slice(0, 80));
    assert.deepEqual(r.state, emptyState());
    assert.equal(m.getItem(STORE_KEY), raw, "loading never overwrites");
    assert.deepEqual(m.writes, []);
  }
  assert.equal(loadState({ getItem() { throw new Error("x"); } }).status, "blocked");
  assert.equal(loadState(null).status, "blocked");
  assert.equal(saveState({ setItem() { throw new Error("quota"); } }, emptyState()), false);
});

test("bad setup fields fall back one by one; bad or stale results are dropped and counted", () => {
  let t = createTournament(names.slice(0, 4), O(), false);
  t = proposeResult(t, "W1-0", "p1")!.next;
  t = proposeResult(t, "W1-1", "p2")!.next;
  t = proposeResult(t, "W2-0", "p1")!.next;
  const tampered = {
    ...t,
    results: {
      ...t.results,
      "W1-0": { p: ["p1", "p4"], w: "p4" }, // changes W1-0 -> W2-0 becomes stale
      "X1-0": { p: ["p1", "p2"], w: "p9" },
      "bad id!": { p: ["p1", "p2"], w: "p1" },
    },
  };
  const raw = JSON.stringify({ schema: "consolecheat-bracket", version: 1, setup: { names: 5, mode: "x", random: "yes", groups: 3, advance: 99 }, tournament: tampered });
  const p = parseState(raw);
  assert.ok(p.ok);
  if (!p.ok) return;
  assert.deepEqual(p.state.setup, { ...defaultSetup() });
  assert.equal(p.skipped, 3, "two invalid entries plus the stale final");
  assert.equal(p.state.tournament!.results["W2-0"], undefined);
  assert.equal(p.state.tournament!.results["W1-0"].w, "p4");
  assert.equal(champion(p.state.tournament!), null);
  assert.ok(resolve(p.state.tournament!));
});

test("reset removes only consolecheat-bracket-v1", () => {
  const m = new Mem();
  for (const k of [STORE_KEY, "consolecheat-theme", "consolecheat-lang", "consolecheat-avatar-v1", "consolecheat-diary-v1"]) m.data.set(k, "x");
  assert.ok(resetStore(m));
  assert.deepEqual([...m.data.keys()].sort(), ["consolecheat-avatar-v1", "consolecheat-diary-v1", "consolecheat-lang", "consolecheat-theme"]);
  assert.deepEqual(m.writes, ["-" + STORE_KEY]);
  assert.equal(resetStore({ removeItem() { throw new Error("x"); } }), false);
});

test("JSON import: version and validation, never throws", () => {
  const state = { setup: defaultSetup(), tournament: createTournament(names, O({ mode: "groups", groups: 1, advance: 2 }), false) };
  const json = serializeState(state, true);
  const ok = parseImport(json);
  assert.ok(ok.ok && ok.state.tournament?.players.length === 5);
  assert.ok(parseImport("\uFEFF" + json).ok);
  assert.deepEqual(parseImport(""), { ok: false, error: "empty" });
  assert.deepEqual(parseImport("{x"), { ok: false, error: "json" });
  assert.deepEqual(parseImport("[]"), { ok: false, error: "shape" });
  assert.deepEqual(parseImport(JSON.stringify({ schema: "consolecheat-bracket", version: 3 })), { ok: false, error: "version" });
  assert.deepEqual(parseImport(JSON.stringify({ schema: "x", version: 1 })), { ok: false, error: "schema" });
  assert.deepEqual(parseImport(JSON.stringify({ schema: "consolecheat-bracket", version: 1, tournament: { players: "x" } })), { ok: false, error: "tournament" });
  assert.deepEqual(parseImport("{}", 300 * 1024), { ok: false, error: "size" });
  const proto = parseImport('{"schema":"consolecheat-bracket","version":1,"__proto__":{"polluted":1},"tournament":null}');
  assert.ok(proto.ok);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});
