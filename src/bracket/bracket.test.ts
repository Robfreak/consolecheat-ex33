import assert from "node:assert/strict";
import test from "node:test";
import {
  buildDefs,
  cascade,
  champion,
  checkOptions,
  createTournament,
  currentMatch,
  groupMembers,
  groupStandings,
  nextPow2,
  parseNames,
  proposeResult,
  rankRows,
  resolve,
  roundRobin,
  seedOrder,
  staleResults,
  type Options,
  type Row,
  type Tournament,
} from "./bracket.ts";

function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const names = (n: number) => Array.from({ length: n }, (_, i) => "Spieler " + (i + 1));
const opts = (o: Partial<Options>): Options => ({ mode: "single", reset: true, groups: 1, advance: 0, ...o });
const T = (n: number, o: Partial<Options>) => createTournament(names(n), opts(o), false);
const idOf = (m: { p: unknown[] }, i: number) => (m.p[i] as { id: string }).id;

/** Plays until no ready match is left; pick decides the winner slot (or score). Asserts no corrections happen. */
function playOut(t: Tournament, pick: (m: ReturnType<typeof currentMatch> & {}) => string | [number, number]): Tournament {
  for (let i = 0; i < 500; i++) {
    const m = currentMatch(resolve(t));
    if (!m) return t;
    const ch = proposeResult(t, m.def.id, pick(m));
    assert.ok(ch, "result accepted for " + m.def.id);
    assert.deepEqual(ch.resets, [], "a new result never resets anything");
    t = ch.next;
  }
  throw new Error("did not finish");
}

test("standard seeding order puts seed 1 and 2 in opposite halves", () => {
  assert.deepEqual(seedOrder(2), [1, 2]);
  assert.deepEqual(seedOrder(4), [1, 4, 2, 3]);
  assert.deepEqual(seedOrder(8), [1, 8, 4, 5, 2, 7, 3, 6]);
  assert.deepEqual(seedOrder(16), [1, 16, 8, 9, 4, 13, 5, 12, 2, 15, 7, 10, 3, 14, 6, 11]);
  for (const size of [4, 8, 16]) {
    const o = seedOrder(size);
    assert.equal(new Set(o).size, size);
    for (let i = 0; i < size; i += 2) assert.equal(o[i] + o[i + 1], size + 1, "pairs add up to size+1");
    assert.ok(o.indexOf(1) < size / 2 && o.indexOf(2) >= size / 2);
  }
  assert.equal(nextPow2(2), 2);
  assert.equal(nextPow2(3), 4);
  assert.equal(nextPow2(9), 16);
  assert.equal(nextPow2(16), 16);
});

test("byes: for every count 2-16 exactly the top seeds get a bye in round 1", () => {
  for (let n = 2; n <= 16; n++) {
    const t = T(n, {});
    const v = resolve(t);
    const size = nextPow2(n);
    const r1 = v.defs.filter((d) => d.round === 1).map((d) => v.byId.get(d.id)!);
    const autos = r1.filter((m) => m.status === "auto");
    assert.equal(autos.length, size - n, "byes for n=" + n);
    const byeSeeds = autos.map((m) => Number(((m.winner as { id: string }).id).slice(1))).sort((a, b) => a - b);
    assert.deepEqual(byeSeeds, Array.from({ length: size - n }, (_, i) => i + 1), "top seeds get the byes, n=" + n);
    assert.ok(r1.every((m) => !(m.p[0].k === "bye" && m.p[1].k === "bye")), "never bye v bye in round 1");
  }
});

test("single elimination completes for 2-16 with n-1 real matches; top seeds meet late", () => {
  for (let n = 2; n <= 16; n++) {
    for (const seed of [1, 2, 3]) {
      const rng = mulberry32(seed * 100 + n);
      const done = playOut(T(n, {}), (m) => idOf(m, rng() < 0.5 ? 0 : 1));
      const v = resolve(done);
      const real = [...v.byId.values()].filter((m) => m.status === "done");
      assert.equal(real.length, n - 1, "n=" + n);
      assert.ok(champion(done, v));
      assert.deepEqual(staleResults(done, v), []);
    }
    // favourites always win: seeds 1 and 2 meet in the final (n >= 2)
    const fav = playOut(T(n, {}), (m) => (Number(idOf(m, 0).slice(1)) < Number(idOf(m, 1).slice(1)) ? idOf(m, 0) : idOf(m, 1)));
    const k = Math.log2(nextPow2(n));
    const final = resolve(fav).byId.get("W" + k + "-0")!;
    assert.deepEqual([idOf(final, 0), idOf(final, 1)].sort(), ["p1", "p2"], "n=" + n);
    assert.equal(champion(fav), "p1");
  }
});

function checkDouble(n: number, reset: boolean, rng: () => number) {
  const t0 = T(n, { mode: "double", reset });
  const done = playOut(t0, (m) => idOf(m, rng() < 0.5 ? 0 : 1));
  const v = resolve(done);
  const champ = champion(done, v);
  assert.ok(champ, "champion n=" + n);
  const losses = new Map<string, number>(done.players.map((p) => [p.id, 0]));
  const playedIn = new Map<string, number>();
  const roundSeen = new Set<string>();
  for (const m of v.byId.values()) {
    assert.ok(["done", "auto", "skip"].includes(m.status), "every match finished: " + m.def.id + " " + m.status);
    if (m.status !== "done") continue;
    const a = idOf(m, 0);
    const b = idOf(m, 1);
    assert.notEqual(a, b);
    for (const id of [a, b]) {
      const key = m.def.bracket + m.def.round + ":" + id;
      assert.ok(!roundSeen.has(key), "twice in one round: " + key);
      roundSeen.add(key);
      // nobody plays after being eliminated
      assert.ok((losses.get(id) ?? 0) < 2 || false, id + " plays after 2 losses");
      playedIn.set(id, (playedIn.get(id) ?? 0) + 1);
    }
    const loser = (m.loser as { id: string }).id;
    losses.set(loser, losses.get(loser)! + 1);
  }
  const g1 = v.byId.get("GF1")!;
  const wbChamp = idOf(g1, 0);
  const lbChamp = idOf(g1, 1);
  const lbWonGf1 = (g1.winner as { id: string }).id === lbChamp;
  const real = [...v.byId.values()].filter((m) => m.status === "done").length;
  for (const p of done.players) {
    const l = losses.get(p.id)!;
    if (p.id === champ) assert.ok(l <= 1, "champion has at most 1 loss");
    else if (p.id === wbChamp && lbWonGf1 && !reset) assert.equal(l, 1, "no reset: WB winner out after 1 loss");
    else assert.equal(l, 2, p.id + " eliminated after exactly 2 losses (n=" + n + ")");
  }
  // real matches = total losses: 2 per eliminated player, plus 1 for each finalist with a single loss
  assert.equal(real, lbWonGf1 && reset ? 2 * n - 1 : 2 * n - 2, "real matches n=" + n);
  assert.equal(v.byId.has("GF2"), reset);
  if (reset) assert.equal(v.byId.get("GF2")!.status, lbWonGf1 ? "done" : "skip");
  // routing: every real winners'-bracket loser plays exactly one losers'-bracket match right after
  for (const m of v.byId.values()) {
    if (m.def.bracket !== "W" || m.status !== "done") continue;
    const loser = (m.loser as { id: string }).id;
    const fed = [...v.byId.values()].filter((x) => x.def.bracket === "L" && x.def.src.some((s) => s.t === "lose" && s.m === m.def.id));
    assert.equal(fed.length, 1, "loser of " + m.def.id + " is fed into one L match");
    assert.ok(fed[0].p.some((s) => s.k === "p" && s.id === loser), "and appears there");
  }
  void wbChamp;
  void playedIn;
}

test("double elimination: structure, routing and completion for every count 3-16, with and without reset", () => {
  for (let n = 3; n <= 16; n++) {
    for (const reset of [true, false]) for (let s = 1; s <= 6; s++) checkDouble(n, reset, mulberry32(n * 1000 + s * 7 + (reset ? 1 : 0)));
    const size = nextPow2(n);
    const k = Math.log2(size);
    const defs = buildDefs(T(n, { mode: "double", reset: true }));
    assert.equal(defs.filter((d) => d.bracket === "W").length, size - 1);
    assert.equal(defs.filter((d) => d.bracket === "L").length, size - 2, "losers' bracket has size-2 matches");
    assert.equal(Math.max(...defs.filter((d) => d.bracket === "L").map((d) => d.round)), 2 * (k - 1));
    // every L source refers to an existing earlier match
    const seen = new Set<string>();
    for (const d of defs) {
      for (const s of d.src) if (s.t === "win" || s.t === "lose") assert.ok(seen.has(s.m), d.id + " uses later " + s.m);
      seen.add(d.id);
    }
    // each W match's loser is used exactly once (W final loser goes to the last L round)
    for (const d of defs.filter((x) => x.bracket === "W")) {
      const uses = defs.flatMap((x) => x.src).filter((s) => s.t === "lose" && s.m === d.id).length;
      assert.equal(uses, 1, d.id);
    }
  }
});

test("grand final reset: second final only when the losers'-bracket winner wins the first", () => {
  for (const reset of [true, false]) {
    let t = T(4, { mode: "double", reset });
    // seed favourites win everything until GF1, then the LB winner wins GF1
    t = playOut(t, (m) => {
      if (m.def.id === "GF1") return idOf(m, 1);
      if (m.def.id === "GF2") return idOf(m, 0);
      return Number(idOf(m, 0).slice(1)) < Number(idOf(m, 1).slice(1)) ? idOf(m, 0) : idOf(m, 1);
    });
    const v = resolve(t);
    if (reset) {
      assert.equal(v.byId.get("GF2")!.status, "done");
      assert.equal(champion(t, v), "p1", "WB winner wins the reset");
    } else assert.equal(champion(t, v), idOf(v.byId.get("GF1")!, 1), "no reset: GF1 decides");
  }
  // WB winner wins GF1: GF2 is skipped and its stale result would be removed
  let t = T(4, { mode: "double", reset: true });
  t = playOut(t, (m) => (m.def.id === "GF1" ? idOf(m, 1) : Number(idOf(m, 0).slice(1)) < Number(idOf(m, 1).slice(1)) ? idOf(m, 0) : idOf(m, 1)));
  const ch = proposeResult(t, "GF1", "p1")!;
  assert.deepEqual(ch.resets, ["GF2"], "correcting GF1 resets the played GF2 (after confirm)");
  assert.equal(resolve(ch.next).byId.get("GF2")!.status, "skip");
  assert.equal(champion(ch.next), "p1");
});

test("correction cascade: dependent later results are reset only when the participants change", () => {
  let t = T(4, {});
  t = proposeResult(t, "W1-0", "p1")!.next;
  t = proposeResult(t, "W1-1", "p2")!.next;
  t = proposeResult(t, "W2-0", "p1")!.next;
  assert.equal(champion(t), "p1");
  const same = proposeResult(t, "W1-1", "p2")!;
  assert.deepEqual(same.resets, []);
  const flip = proposeResult(t, "W1-0", "p4")!;
  assert.deepEqual(flip.resets, ["W2-0"]);
  assert.equal(flip.next.results["W2-0"], undefined);
  assert.equal(champion(flip.next), null);
  assert.ok(t.results["W2-0"], "the original is untouched until the UI applies next");
  const cleared = proposeResult(t, "W1-1", null)!;
  assert.deepEqual(cleared.resets, ["W2-0"]);
  // invalid inputs
  assert.equal(proposeResult(t, "W1-0", "p3"), null, "not a participant");
  assert.equal(proposeResult(T(4, {}), "W2-0", "p1"), null, "match not ready");
  assert.equal(proposeResult(t, "nope", "p1"), null);
  // deep cascade in double elimination
  let d = T(8, { mode: "double", reset: true });
  d = playOut(d, (m) => idOf(m, 0));
  const deep = proposeResult(d, "W1-0", idOf(resolve(d).byId.get("W1-0")!, 1))!;
  assert.ok(deep.resets.length >= 4, "resets " + deep.resets.join(","));
  assert.deepEqual(staleResults(deep.next), []);
  // cascade() on a tampered state removes results for wrong participants
  const bad = { ...t, results: { ...t.results, "W2-0": { p: ["p3", "p2"] as [string, string], w: "p3" } } };
  assert.deepEqual(cascade(bad).removed, ["W2-0"]);
});

test("round robin (circle method): every pair once, nobody twice per round", () => {
  for (let n = 2; n <= 9; n++) {
    const ids = Array.from({ length: n }, (_, i) => i);
    const rounds = roundRobin(ids);
    assert.equal(rounds.length, n % 2 === 0 ? n - 1 : n);
    const pairs = new Set<string>();
    for (const r of rounds) {
      const used = new Set<number>();
      for (const [a, b] of r) {
        assert.ok(!used.has(a) && !used.has(b));
        used.add(a);
        used.add(b);
        const k = Math.min(a, b) + "-" + Math.max(a, b);
        assert.ok(!pairs.has(k));
        pairs.add(k);
      }
    }
    assert.equal(pairs.size, (n * (n - 1)) / 2);
  }
});

test("groups: snake distribution by seed", () => {
  const t = T(8, { mode: "groups", groups: 2, advance: 2 });
  assert.deepEqual(groupMembers(t.players, 2).map((g) => g.map((p) => p.id)), [["p1", "p4", "p5", "p8"], ["p2", "p3", "p6", "p7"]]);
  const t4 = T(16, { mode: "groups", groups: 4, advance: 1 });
  assert.deepEqual(groupMembers(t4.players, 4)[0].map((p) => p.id), ["p1", "p8", "p9", "p16"]);
  assert.deepEqual(groupMembers(T(5, { mode: "groups", groups: 2 }).players, 2).map((g) => g.length), [3, 2]);
});

const row = (id: string, seed: number, pts: number, diff: number): Row => ({ id, seed, played: 0, w: 0, d: 0, l: 0, sf: 0, sa: 0, diff, pts, h2h: 0 });

test("tiebreakers: points, head-to-head, difference, seed", () => {
  // A and B tied on points: B beat A -> B first even with worse difference
  let r = rankRows([row("A", 1, 6, 5), row("B", 2, 6, 1), row("C", 3, 3, 0)], [{ a: "A", b: "B", s: [0, 1] }]);
  assert.deepEqual(r.map((x) => x.id), ["B", "A", "C"]);
  // head-to-head drawn -> difference decides
  r = rankRows([row("A", 1, 4, 1), row("B", 2, 4, 3)], [{ a: "A", b: "B", s: [2, 2] }]);
  assert.deepEqual(r.map((x) => x.id), ["B", "A"]);
  // all equal -> seed (lot)
  r = rankRows([row("B", 2, 4, 0), row("A", 1, 4, 0)], [{ a: "A", b: "B", s: [1, 1] }]);
  assert.deepEqual(r.map((x) => x.id), ["A", "B"]);
  // three-way tie on points, mini table among the three
  r = rankRows(
    [row("A", 1, 3, 0), row("B", 2, 3, 0), row("C", 3, 3, 0)],
    [{ a: "A", b: "B", s: [1, 0] }, { a: "B", b: "C", s: [1, 0] }, { a: "C", b: "A", s: [1, 0] }],
  );
  assert.deepEqual(r.map((x) => x.id), ["A", "B", "C"], "circular h2h -> difference equal -> seed");
  // head-to-head only counts matches among the tied players
  r = rankRows([row("A", 1, 3, -1), row("B", 2, 3, 2), row("C", 3, 6, 0)], [{ a: "A", b: "C", s: [3, 0] }, { a: "B", b: "C", s: [0, 1] }]);
  assert.deepEqual(r.map((x) => x.id), ["C", "B", "A"]);
});

test("group stage: standings, draws, champion, and top N into a KO bracket with cross pairings", () => {
  let t = T(8, { mode: "groups", groups: 2, advance: 2 });
  // lower seed number wins 2:1 everywhere; one draw in group A
  t = playOut(t, (m) => {
    const a = Number(idOf(m, 0).slice(1));
    const b = Number(idOf(m, 1).slice(1));
    if (m.def.bracket === "G") return (a === 5 && b === 8) || (a === 8 && b === 5) ? [1, 1] : a < b ? [2, 1] : [1, 2];
    return a < b ? idOf(m, 0) : idOf(m, 1);
  });
  const v = resolve(t);
  const st = groupStandings(t, v.byId);
  assert.ok(st.complete);
  assert.deepEqual(st.tables[0].map((r) => r.id), ["p1", "p4", "p5", "p8"]);
  assert.deepEqual(st.tables[0].map((r) => r.pts), [9, 6, 1, 1]);
  assert.deepEqual(v.koSeeds, ["p1", "p2", "p4", "p3"], "A1, B1, A2, B2");
  const k1 = v.byId.get("K1-0")!;
  const k2 = v.byId.get("K1-1")!;
  assert.deepEqual([idOf(k1, 0), idOf(k1, 1)], ["p1", "p3"], "A1 v B2");
  assert.deepEqual([idOf(k2, 0), idOf(k2, 1)], ["p2", "p4"], "B1 v A2");
  assert.equal(champion(t, v), "p1");
  // correcting a group result after the KO started resets the KO (after confirm)
  const gid = v.defs.find((d) => d.bracket === "G" && d.group === 0 && [idOf(v.byId.get(d.id)!, 0), idOf(v.byId.get(d.id)!, 1)].sort().join() === "p1,p4")!.id;
  const swap = v.byId.get(gid)!;
  const ch = proposeResult(t, gid, idOf(swap, 0) === "p4" ? [5, 0] : [0, 5])!;
  ch.next.results = { ...ch.next.results };
  assert.ok(ch.resets.some((id) => id.startsWith("K")), "KO results reset: " + ch.resets.join(","));
  // groups without KO: one group gives a champion, several groups do not
  const one = playOut(T(4, { mode: "groups", groups: 1, advance: 0 }), (m) => (Number(idOf(m, 0).slice(1)) < Number(idOf(m, 1).slice(1)) ? [3, 0] : [0, 3]));
  assert.equal(champion(one), "p1");
  const two = playOut(T(6, { mode: "groups", groups: 2, advance: 0 }), () => [1, 0]);
  assert.equal(champion(two), null);
  // KO from 4 groups, 1 each: four group winners, A1 v D1? -> seeds 1..4 by group order
  const four = playOut(T(12, { mode: "groups", groups: 4, advance: 1 }), (m) => (m.def.bracket === "G" ? (Number(idOf(m, 0).slice(1)) < Number(idOf(m, 1).slice(1)) ? [1, 0] : [0, 1]) : idOf(m, 0)));
  assert.deepEqual(resolve(four).koSeeds, ["p1", "p2", "p3", "p4"]);
  assert.ok(champion(four));
});

test("group results: scores validated, draws allowed, KO needs a winner", () => {
  const t = T(3, { mode: "groups", groups: 1, advance: 0 });
  const m = currentMatch(resolve(t))!;
  assert.equal(proposeResult(t, m.def.id, [100, 0]), null);
  assert.equal(proposeResult(t, m.def.id, [-1, 0]), null);
  assert.equal(proposeResult(t, m.def.id, [1.5, 0]), null);
  assert.equal(proposeResult(t, m.def.id, idOf(m, 0)), null, "group match needs a score");
  const ok = proposeResult(t, m.def.id, [2, 2])!;
  assert.equal(resolve(ok.next).byId.get(m.def.id)!.draw, true);
  const k = T(4, {});
  assert.equal(proposeResult(k, "W1-0", [1, 0]), null, "KO match needs a winner");
});

test("setup: names, limits per mode, options, random draw", () => {
  assert.deepEqual(parseNames(" Anna \n\nBen\n  Carla   Maria ", "single"), { names: ["Anna", "Ben", "Carla Maria"], error: null });
  assert.equal(parseNames("A\na", "single").error, "dup");
  assert.equal(parseNames("A", "single").error, "few");
  assert.equal(parseNames("A\nB", "single").error, null);
  assert.equal(parseNames("A\nB", "double").error, "few");
  assert.equal(parseNames("A\nB", "groups").error, "few");
  assert.equal(parseNames(names(17).join("\n"), "single").error, "many");
  assert.equal(parseNames("x".repeat(40), "single").names[0].length, 24);
  assert.equal(checkOptions(8, opts({ mode: "groups", groups: 2, advance: 2 })), null);
  assert.equal(checkOptions(8, opts({ mode: "groups", groups: 2, advance: 4 })), "advance");
  assert.equal(checkOptions(3, opts({ mode: "groups", groups: 2, advance: 0 })), "groupsSmall");
  assert.equal(checkOptions(4, opts({ mode: "groups", groups: 1, advance: 1 })), "advance", "1 group needs at least 2 advancing");
  assert.equal(checkOptions(16, opts({ mode: "groups", groups: 4, advance: 3 })), null);
  assert.equal(checkOptions(5, opts({ mode: "single" })), null);
  const a = createTournament(names(8), opts({}), true, mulberry32(1));
  const b = createTournament(names(8), opts({}), true, mulberry32(1));
  assert.deepEqual(a.players, b.players, "same rng, same draw");
  assert.notDeepEqual(a.players.map((p) => p.name), names(8));
  assert.deepEqual(a.players.map((p) => p.id), names(8).map((_, i) => "p" + (i + 1)), "ids follow the seed");
  assert.deepEqual(createTournament(names(3), opts({}), false).players.map((p) => p.name), names(3));
});
