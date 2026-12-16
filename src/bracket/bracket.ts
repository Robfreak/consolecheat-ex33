// Couch-Turnier-Bracket: pure tournament model (no DOM). Testable in node.
//
// Choices (also in the README):
// - Seeds are 1-based positions in the player list. "Reihenfolge" keeps the entered order,
//   "Auslosen" shuffles once when the tournament starts (Fisher-Yates).
// - KO brackets have size = next power of two. Round 1 uses the standard seeding order
//   (1 v 16, 8 v 9, 4 v 13, ...), so the missing seeds n+1 ... size are byes and they meet the
//   TOP seeds; seed 1 and 2 can only meet in the final.
// - Byes resolve automatically ("Freilos"); a bye never counts as a played match.
// - Double elimination: losers of winners' round 1 meet in losers' round 1; losers of winners'
//   round r+1 drop into losers' round 2r, in reversed order on every second drop round to avoid
//   early rematches. Grand final: winners'-bracket winner v losers'-bracket winner. With "reset"
//   on, a second final is played if the losers'-bracket winner wins the first one.
// - Group stage: snake distribution by seed, round robin via the circle method. Win 3, draw 1,
//   loss 0. Ranking: points, then head-to-head points among all players tied on points, then
//   the overall difference, then the seed (lower first; with "Auslosen" the seed is the lot).
// - Optionally the top N per group advance into a single-elimination KO: group winners first
//   (A1, B1, ...), then runners-up (A2, B2, ...), placed by the standard seeding order, so
//   players from the same group do not meet in KO round 1 (for 2 or 4 groups).
// - Results are stored with the two participants they were entered for. A result whose match
//   now has different (or not yet known) participants is stale; corrections remove stale
//   results only after a confirm (see cascade()).

export type Mode = "single" | "double" | "groups";
export type Player = { id: string; name: string };
export type Options = { mode: Mode; reset: boolean; groups: 1 | 2 | 4; advance: number };
export type Result = { p: [string, string]; w?: string; s?: [number, number] };
export type Tournament = { players: Player[]; options: Options; results: Record<string, Result> };

export type Source =
  | { t: "seed"; seed: number }
  | { t: "win"; m: string }
  | { t: "lose"; m: string }
  | { t: "player"; id: string }
  | { t: "gf1"; slot: 0 | 1 };
export type Bracket = "W" | "L" | "GF" | "K" | "G";
export type MatchDef = { id: string; bracket: Bracket; round: number; index: number; src: [Source, Source]; group?: number };

export type Side = { k: "p"; id: string } | { k: "bye" } | { k: "wait" };
export type Status = "wait" | "ready" | "done" | "auto" | "skip";
export type Resolved = { def: MatchDef; p: [Side, Side]; status: Status; winner: Side | null; loser: Side | null; draw: boolean };

export const MIN_PLAYERS: Record<Mode, number> = { single: 2, double: 3, groups: 3 };
export const MAX_PLAYERS = 16;
export const NAME_MAX = 24;
export const SCORE_MAX = 99;

// ---- helpers -------------------------------------------------------------------

export function nextPow2(n: number): number {
  let s = 1;
  while (s < n) s *= 2;
  return Math.max(2, s);
}

export function log2(n: number): number {
  return Math.round(Math.log2(n));
}

/** Standard seeding order: [1, 2] -> [1, 4, 2, 3] -> [1, 8, 4, 5, 2, 7, 3, 6] -> ... */
export function seedOrder(size: number): number[] {
  let order = [1, 2];
  while (order.length < size) {
    const n = order.length * 2;
    order = order.flatMap((s) => [s, n + 1 - s]);
  }
  return size === 1 ? [1] : order;
}

export function cleanName(v: unknown): string {
  if (typeof v !== "string") return "";
  return Array.from(v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim()).slice(0, NAME_MAX).join("").trim();
}

export type NameCheck = { names: string[]; error: null | "few" | "many" | "dup"; dup?: string };

/** One name per line; trimmed, max 24 characters, empty lines ignored, duplicates (case-insensitive) rejected. */
export function parseNames(text: string, mode: Mode): NameCheck {
  const names = text.split(/\r?\n/).map(cleanName).filter(Boolean);
  const seen = new Set<string>();
  for (const n of names) {
    const k = n.toLocaleLowerCase("de");
    if (seen.has(k)) return { names, error: "dup", dup: n };
    seen.add(k);
  }
  if (names.length < MIN_PLAYERS[mode]) return { names, error: "few" };
  if (names.length > MAX_PLAYERS) return { names, error: "many" };
  return { names, error: null };
}

export function shuffle<T>(list: readonly T[], rng: () => number): T[] {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Sizes of the groups for n players in g groups (snake distribution). */
export function groupSizes(n: number, g: number): number[] {
  return Array.from({ length: g }, (_, i) => Math.floor(n / g) + (i < n % g ? 1 : 0));
}

export type OptionError = null | "groupsSmall" | "advance";

export function checkOptions(n: number, o: Options): OptionError {
  if (o.mode !== "groups") return null;
  const min = Math.min(...groupSizes(n, o.groups));
  if (min < 2) return "groupsSmall";
  if (o.advance === 0) return null;
  if (!Number.isInteger(o.advance) || o.advance < 1 || o.advance > min - 1 || o.advance * o.groups < 2) return "advance";
  return null;
}

export function createTournament(names: readonly string[], options: Options, random: boolean, rng: () => number = Math.random): Tournament {
  const order = random ? shuffle(names, rng) : names.slice();
  return { players: order.map((name, i) => ({ id: "p" + (i + 1), name })), options: { ...options }, results: {} };
}

// ---- structure ------------------------------------------------------------------

function koDefs(size: number, prefix: "W" | "K"): MatchDef[] {
  const defs: MatchDef[] = [];
  const k = log2(size);
  const order = seedOrder(size);
  for (let i = 0; i < size / 2; i++) defs.push({ id: prefix + "1-" + i, bracket: prefix, round: 1, index: i, src: [{ t: "seed", seed: order[2 * i] }, { t: "seed", seed: order[2 * i + 1] }] });
  for (let r = 2; r <= k; r++) {
    const count = size / 2 ** r;
    for (let i = 0; i < count; i++)
      defs.push({ id: prefix + r + "-" + i, bracket: prefix, round: r, index: i, src: [{ t: "win", m: prefix + (r - 1) + "-" + 2 * i }, { t: "win", m: prefix + (r - 1) + "-" + (2 * i + 1) }] });
  }
  return defs;
}

/** Losers' bracket for a winners' bracket of the given size (size >= 4). 2(k-1) rounds. */
function loserDefs(size: number): MatchDef[] {
  const k = log2(size);
  const defs: MatchDef[] = [];
  for (let i = 0; i < size / 4; i++) defs.push({ id: "L1-" + i, bracket: "L", round: 1, index: i, src: [{ t: "lose", m: "W1-" + 2 * i }, { t: "lose", m: "W1-" + (2 * i + 1) }] });
  for (let j = 1; j <= k - 1; j++) {
    // drop round 2j: winners of L(2j-1) v losers of W(j+1)
    const r = 2 * j;
    const count = size / 2 ** (j + 1);
    const reverse = j % 2 === 1;
    for (let i = 0; i < count; i++) {
      const wi = reverse ? count - 1 - i : i;
      const prev: Source = j === 1 && size === 4 ? { t: "win", m: "L1-0" } : { t: "win", m: "L" + (r - 1) + "-" + i };
      defs.push({ id: "L" + r + "-" + i, bracket: "L", round: r, index: i, src: [prev, { t: "lose", m: "W" + (j + 1) + "-" + wi }] });
    }
    if (j === k - 1) break;
    // pairing round 2j+1: winners of L(2j) among themselves
    const r2 = r + 1;
    for (let i = 0; i < count / 2; i++)
      defs.push({ id: "L" + r2 + "-" + i, bracket: "L", round: r2, index: i, src: [{ t: "win", m: "L" + r + "-" + 2 * i }, { t: "win", m: "L" + r + "-" + (2 * i + 1) }] });
  }
  return defs;
}

/** Group of each seed (0-based seed index) by snake distribution. */
export function groupOf(seedIndex: number, groups: number): number {
  const row = Math.floor(seedIndex / groups);
  const col = seedIndex % groups;
  return row % 2 === 0 ? col : groups - 1 - col;
}

export function groupMembers(players: readonly Player[], groups: number): Player[][] {
  const out: Player[][] = Array.from({ length: groups }, () => []);
  players.forEach((p, i) => out[groupOf(i, groups)].push(p));
  return out;
}

/** Circle method: first entry fixed, the others rotate. Odd counts get a bye (null), whose pairs are skipped. */
export function roundRobin<T>(items: readonly T[]): [T, T][][] {
  const arr: (T | null)[] = items.slice();
  if (arr.length % 2 === 1) arr.push(null);
  const n = arr.length;
  const rounds: [T, T][][] = [];
  let cur = arr;
  for (let r = 0; r < n - 1; r++) {
    const pairs: [T, T][] = [];
    for (let i = 0; i < n / 2; i++) {
      let a = cur[i];
      let b = cur[n - 1 - i];
      if (a === null || b === null) continue;
      if (i === 0 && r % 2 === 1) [a, b] = [b, a];
      pairs.push([a, b]);
    }
    rounds.push(pairs);
    cur = [cur[0], cur[n - 1], ...cur.slice(1, n - 1)];
  }
  return rounds;
}

export function koSize(t: Tournament): number {
  if (t.options.mode === "groups") return t.options.advance > 0 ? nextPow2(t.options.advance * t.options.groups) : 0;
  return nextPow2(t.players.length);
}

export function buildDefs(t: Tournament): MatchDef[] {
  const o = t.options;
  if (o.mode === "single") return koDefs(nextPow2(t.players.length), "W");
  if (o.mode === "double") {
    const size = nextPow2(t.players.length);
    const k = log2(size);
    const defs = [...koDefs(size, "W"), ...loserDefs(size)];
    const lastL = "L" + 2 * (k - 1) + "-0";
    defs.push({ id: "GF1", bracket: "GF", round: 1, index: 0, src: [{ t: "win", m: "W" + k + "-0" }, { t: "win", m: lastL }] });
    if (o.reset) defs.push({ id: "GF2", bracket: "GF", round: 2, index: 0, src: [{ t: "gf1", slot: 0 }, { t: "gf1", slot: 1 }] });
    return defs;
  }
  const defs: MatchDef[] = [];
  groupMembers(t.players, o.groups).forEach((members, g) => {
    roundRobin(members.map((m) => m.id)).forEach((pairs, r) =>
      pairs.forEach(([a, b], i) => defs.push({ id: "G" + g + "-" + (r + 1) + "-" + i, bracket: "G", group: g, round: r + 1, index: i, src: [{ t: "player", id: a }, { t: "player", id: b }] })),
    );
  });
  if (o.advance > 0) defs.push(...koDefs(koSize(t), "K"));
  return defs;
}

// ---- resolution -------------------------------------------------------------------

const WAIT: Side = { k: "wait" };
const BYE: Side = { k: "bye" };
const P = (id: string): Side => ({ k: "p", id });

export function sameSide(a: Side | null, b: Side | null): boolean {
  if (!a || !b) return false;
  if (a.k !== b.k) return false;
  return a.k !== "p" || a.id === (b as { id: string }).id;
}

export type View = { defs: MatchDef[]; byId: Map<string, Resolved>; koSeeds: string[] | null };

export function resolve(t: Tournament): View {
  const defs = buildDefs(t);
  const byId = new Map<string, Resolved>();
  const ids = new Set(t.players.map((p) => p.id));
  let koSeeds: string[] | null = t.options.mode === "groups" ? null : t.players.map((p) => p.id);
  let groupsDone = false;

  const side = (s: Source): Side => {
    if (s.t === "player") return ids.has(s.id) ? P(s.id) : BYE;
    if (s.t === "seed") {
      if (!koSeeds) return WAIT;
      return s.seed <= koSeeds.length ? P(koSeeds[s.seed - 1]) : BYE;
    }
    if (s.t === "gf1") {
      const g = byId.get("GF1");
      return g && g.status === "done" ? g.p[s.slot] : WAIT;
    }
    const m = byId.get(s.m);
    if (!m || (m.status !== "done" && m.status !== "auto")) return WAIT;
    return (s.t === "win" ? m.winner : m.loser) ?? WAIT;
  };

  for (const def of defs) {
    if (def.bracket === "K" && !groupsDone) {
      groupsDone = true;
      const st = groupStandings(t, byId);
      koSeeds = st.complete ? qualifiers(st.tables, t.options.advance) : null;
    }
    const p: [Side, Side] = [side(def.src[0]), side(def.src[1])];
    const r: Resolved = { def, p, status: "wait", winner: null, loser: null, draw: false };
    if (def.id === "GF2") {
      const g = byId.get("GF1");
      if (g && g.status === "done" && sameSide(g.winner, g.p[0])) {
        r.status = "skip";
        byId.set(def.id, r);
        continue;
      }
    }
    if (p[0].k === "wait" || p[1].k === "wait") r.status = "wait";
    else if (p[0].k === "bye" || p[1].k === "bye") {
      r.status = "auto";
      r.winner = p[0].k === "p" ? p[0] : p[1];
      r.loser = BYE;
    } else {
      const a = (p[0] as { id: string }).id;
      const b = (p[1] as { id: string }).id;
      const res = t.results[def.id];
      if (res && res.p[0] === a && res.p[1] === b) {
        if (def.bracket === "G") {
          if (res.s && validScore(res.s)) {
            r.status = "done";
            if (res.s[0] === res.s[1]) r.draw = true;
            else {
              r.winner = res.s[0] > res.s[1] ? p[0] : p[1];
              r.loser = res.s[0] > res.s[1] ? p[1] : p[0];
            }
          } else r.status = "ready";
        } else if (res.w === a || res.w === b) {
          r.status = "done";
          r.winner = res.w === a ? p[0] : p[1];
          r.loser = res.w === a ? p[1] : p[0];
        } else r.status = "ready";
      } else r.status = "ready";
    }
    byId.set(def.id, r);
  }
  return { defs, byId, koSeeds };
}

export function validScore(s: unknown): s is [number, number] {
  return Array.isArray(s) && s.length === 2 && s.every((v) => Number.isInteger(v) && v >= 0 && v <= SCORE_MAX);
}

// ---- groups -------------------------------------------------------------------------

export type Row = { id: string; seed: number; played: number; w: number; d: number; l: number; sf: number; sa: number; diff: number; pts: number; h2h: number };
export type GroupStandings = { tables: Row[][]; complete: boolean };

export function rankRows(rows: Row[], matches: { a: string; b: string; s: [number, number] }[]): Row[] {
  const byPts = new Map<number, Row[]>();
  for (const r of rows) byPts.set(r.pts, [...(byPts.get(r.pts) ?? []), r]);
  for (const tied of byPts.values()) {
    const set = new Set(tied.map((r) => r.id));
    for (const r of tied) r.h2h = 0;
    if (tied.length < 2) continue;
    for (const m of matches) {
      if (!set.has(m.a) || !set.has(m.b)) continue;
      const ra = tied.find((r) => r.id === m.a)!;
      const rb = tied.find((r) => r.id === m.b)!;
      if (m.s[0] > m.s[1]) ra.h2h += 3;
      else if (m.s[1] > m.s[0]) rb.h2h += 3;
      else {
        ra.h2h += 1;
        rb.h2h += 1;
      }
    }
  }
  return rows.slice().sort((x, y) => y.pts - x.pts || y.h2h - x.h2h || y.diff - x.diff || x.seed - y.seed);
}

export function groupStandings(t: Tournament, byId: Map<string, Resolved>): GroupStandings {
  const seedOf = new Map(t.players.map((p, i) => [p.id, i + 1]));
  const members = groupMembers(t.players, t.options.groups);
  let complete = true;
  const tables = members.map((ms, g) => {
    const rows = new Map<string, Row>(ms.map((m) => [m.id, { id: m.id, seed: seedOf.get(m.id)!, played: 0, w: 0, d: 0, l: 0, sf: 0, sa: 0, diff: 0, pts: 0, h2h: 0 }]));
    const done: { a: string; b: string; s: [number, number] }[] = [];
    for (const r of byId.values()) {
      if (r.def.bracket !== "G" || r.def.group !== g) continue;
      if (r.status !== "done") {
        complete = false;
        continue;
      }
      const a = (r.p[0] as { id: string }).id;
      const b = (r.p[1] as { id: string }).id;
      const s = t.results[r.def.id].s as [number, number];
      done.push({ a, b, s });
      const ra = rows.get(a)!;
      const rb = rows.get(b)!;
      ra.played++;
      rb.played++;
      ra.sf += s[0];
      ra.sa += s[1];
      rb.sf += s[1];
      rb.sa += s[0];
      if (s[0] > s[1]) {
        ra.w++;
        rb.l++;
        ra.pts += 3;
      } else if (s[1] > s[0]) {
        rb.w++;
        ra.l++;
        rb.pts += 3;
      } else {
        ra.d++;
        rb.d++;
        ra.pts++;
        rb.pts++;
      }
    }
    for (const r of rows.values()) r.diff = r.sf - r.sa;
    return rankRows([...rows.values()], done);
  });
  return { tables, complete };
}

/** KO seeds from group tables: all group winners (A1, B1, ...), then all runners-up, ... */
export function qualifiers(tables: Row[][], advance: number): string[] {
  const out: string[] = [];
  for (let r = 0; r < advance; r++) for (const t of tables) if (t[r]) out.push(t[r].id);
  return out;
}

// ---- results, corrections ----------------------------------------------------------

/** Results whose match is not "done" any more (participants changed, unknown, bye, skipped, or match gone). */
export function staleResults(t: Tournament, view = resolve(t)): string[] {
  return Object.keys(t.results).filter((id) => view.byId.get(id)?.status !== "done");
}

/** Removes stale results until none are left. Returns the cleaned tournament and the removed ids. */
export function cascade(t: Tournament): { next: Tournament; removed: string[] } {
  let cur = t;
  const removed: string[] = [];
  for (let i = 0; i < 200; i++) {
    const stale = staleResults(cur);
    if (!stale.length) break;
    const results = { ...cur.results };
    for (const id of stale) delete results[id];
    removed.push(...stale);
    cur = { ...cur, results };
  }
  return { next: cur, removed };
}

export type Change = { next: Tournament; resets: string[] };

/**
 * Proposes a result change. "next" already has the dependent stale results removed; "resets"
 * lists them. The UI applies "next" directly when resets is empty and asks first otherwise.
 * KO: winner id; group: score pair. null clears the result.
 */
export function proposeResult(t: Tournament, matchId: string, value: string | [number, number] | null): Change | null {
  const view = resolve(t);
  const m = view.byId.get(matchId);
  if (!m || (m.status !== "ready" && m.status !== "done")) return null;
  const a = (m.p[0] as { id: string }).id;
  const b = (m.p[1] as { id: string }).id;
  const results = { ...t.results };
  if (value === null) delete results[matchId];
  else if (typeof value === "string") {
    if (m.def.bracket === "G" || (value !== a && value !== b)) return null;
    results[matchId] = { p: [a, b], w: value };
  } else {
    if (m.def.bracket !== "G" || !validScore(value)) return null;
    results[matchId] = { p: [a, b], s: [value[0], value[1]] };
  }
  const { next, removed } = cascade({ ...t, results });
  return { next, resets: removed.filter((id) => id !== matchId) };
}

// ---- progress ------------------------------------------------------------------------

export function champion(t: Tournament, view = resolve(t)): string | null {
  const o = t.options;
  const win = (id: string) => {
    const m = view.byId.get(id);
    return m && (m.status === "done" || m.status === "auto") && m.winner?.k === "p" ? m.winner.id : null;
  };
  if (o.mode === "single") return win("W" + log2(nextPow2(t.players.length)) + "-0");
  if (o.mode === "double") {
    const g1 = view.byId.get("GF1");
    if (!g1 || g1.status !== "done") return null;
    if (sameSide(g1.winner, g1.p[0]) || !o.reset) return win("GF1");
    return win("GF2");
  }
  if (o.advance > 0) return win("K" + log2(koSize(t)) + "-0");
  if (o.groups !== 1) return null;
  const st = groupStandings(t, view.byId);
  return st.complete ? st.tables[0][0].id : null;
}

/** Play order: by dependency depth, then bracket (G, W/K, L, GF), then round and index. */
export function playOrder(view: View): Resolved[] {
  const depth = new Map<string, number>();
  const rank: Record<Bracket, number> = { G: 0, W: 1, K: 1, L: 2, GF: 3 };
  for (const d of view.defs) {
    let dep = 0;
    for (const s of d.src) if (s.t === "win" || s.t === "lose") dep = Math.max(dep, (depth.get(s.m) ?? 0) + 1);
    if (s0(d)) dep = Math.max(dep, (depth.get("GF1") ?? 0) + 1);
    if (d.bracket === "K") dep += 1000;
    if (d.bracket === "G") dep = d.round;
    depth.set(d.id, dep);
  }
  return view.defs
    .map((d) => view.byId.get(d.id)!)
    .sort((a, b) => depth.get(a.def.id)! - depth.get(b.def.id)! || rank[a.def.bracket] - rank[b.def.bracket] || (a.def.group ?? 0) - (b.def.group ?? 0) || a.def.round - b.def.round || a.def.index - b.def.index);
}
function s0(d: MatchDef) {
  return d.src[0].t === "gf1";
}

/** The next match to play: first ready match in play order. */
export function currentMatch(view: View): Resolved | null {
  return playOrder(view).find((m) => m.status === "ready") ?? null;
}

/** Real (not bye, not skipped) matches finished / total known so far. */
export function progress(view: View): { done: number; open: number } {
  let done = 0;
  let open = 0;
  for (const m of view.byId.values()) {
    if (m.status === "done") done++;
    else if (m.status === "ready" || m.status === "wait") open++;
  }
  return { done, open };
}
