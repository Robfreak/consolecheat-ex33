// Own localStorage key: consolecheat-bracket-v1. Also the JSON export/import format.
import { MAX_PLAYERS, MIN_PLAYERS, cascade, checkOptions, cleanName, validScore, type Mode, type Options, type Result, type Tournament } from "./bracket.ts";

export const STORE_KEY = "consolecheat-bracket-v1";
export const STORE_SCHEMA = "consolecheat-bracket";
export const STORE_VERSION = 1;
export const LANG_KEY = "consolecheat-lang";
export const THEME_KEY = "consolecheat-theme";
export const NAMES_MAX = 2000;
export const IMPORT_MAX_BYTES = 256 * 1024;

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export type Setup = { names: string; mode: Mode; random: boolean; reset: boolean; groups: 1 | 2 | 4; advance: number };
export type StoreState = { setup: Setup; tournament: Tournament | null };
export type LoadStatus = "ok" | "empty" | "corrupt" | "blocked";

export function defaultSetup(): Setup {
  return { names: "", mode: "single", random: false, reset: true, groups: 2, advance: 2 };
}

export function emptyState(): StoreState {
  return { setup: defaultSetup(), tournament: null };
}

const isMode = (v: unknown): v is Mode => v === "single" || v === "double" || v === "groups";
const plain = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function parseSetup(v: unknown): Setup {
  const d = defaultSetup();
  if (!plain(v)) return d;
  return {
    names: typeof v.names === "string" ? v.names.slice(0, NAMES_MAX) : d.names,
    mode: isMode(v.mode) ? v.mode : d.mode,
    random: v.random === true,
    reset: v.reset !== false,
    groups: v.groups === 1 || v.groups === 4 ? v.groups : 2,
    advance: Number.isInteger(v.advance) && (v.advance as number) >= 0 && (v.advance as number) <= 8 ? (v.advance as number) : d.advance,
  };
}

/** Validates a tournament; null if its structure is broken. Single bad results are dropped and counted. */
export function parseTournament(v: unknown): { t: Tournament; skipped: number } | null {
  if (!plain(v) || !Array.isArray(v.players) || !plain(v.options) || !plain(v.results)) return null;
  const o = v.options;
  if (!isMode(o.mode) || typeof o.reset !== "boolean" || !(o.groups === 1 || o.groups === 2 || o.groups === 4) || !Number.isInteger(o.advance)) return null;
  const options: Options = { mode: o.mode, reset: o.reset, groups: o.groups, advance: o.advance as number };
  const players = [];
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const p of v.players) {
    if (!plain(p) || typeof p.id !== "string" || !/^p\d{1,2}$/.test(p.id)) return null;
    const name = cleanName(p.name);
    if (!name || ids.has(p.id) || names.has(name.toLocaleLowerCase("de"))) return null;
    ids.add(p.id);
    names.add(name.toLocaleLowerCase("de"));
    players.push({ id: p.id, name });
  }
  if (players.length < MIN_PLAYERS[options.mode] || players.length > MAX_PLAYERS) return null;
  if (checkOptions(players.length, options)) return null;
  const results: Record<string, Result> = {};
  let skipped = 0;
  for (const [id, r] of Object.entries(v.results)) {
    const ok =
      /^[A-Z]{1,2}\d{0,2}(-\d{1,2}){0,2}$/.test(id) &&
      plain(r) &&
      Array.isArray(r.p) &&
      r.p.length === 2 &&
      typeof r.p[0] === "string" &&
      typeof r.p[1] === "string" &&
      ids.has(r.p[0]) &&
      ids.has(r.p[1]) &&
      r.p[0] !== r.p[1] &&
      (r.w === undefined || r.w === r.p[0] || r.w === r.p[1]) &&
      (r.s === undefined || validScore(r.s)) &&
      (r.w !== undefined || r.s !== undefined);
    if (!ok) {
      skipped++;
      continue;
    }
    const res = r as Record<string, unknown>;
    results[id] = { p: [(res.p as string[])[0], (res.p as string[])[1]], ...(res.w !== undefined ? { w: res.w as string } : {}), ...(res.s !== undefined ? { s: res.s as [number, number] } : {}) };
  }
  const { next, removed } = cascade({ players, options, results });
  return { t: next, skipped: skipped + removed.length };
}

export type ParseError = "json" | "shape" | "schema" | "version" | "tournament";

export function parseState(raw: string): { ok: true; state: StoreState; skipped: number } | { ok: false; error: ParseError } {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, error: "json" };
  }
  if (!plain(data)) return { ok: false, error: "shape" };
  if (data.schema !== STORE_SCHEMA) return { ok: false, error: "schema" };
  if (data.version !== STORE_VERSION) return { ok: false, error: "version" };
  let tournament: Tournament | null = null;
  let skipped = 0;
  if (data.tournament !== null && data.tournament !== undefined) {
    const t = parseTournament(data.tournament);
    if (!t) return { ok: false, error: "tournament" };
    tournament = t.t;
    skipped = t.skipped;
  }
  return { ok: true, state: { setup: parseSetup(data.setup), tournament }, skipped };
}

export function serializeState(state: StoreState, pretty = false): string {
  return JSON.stringify({ schema: STORE_SCHEMA, version: STORE_VERSION, setup: state.setup, tournament: state.tournament }, null, pretty ? 2 : undefined);
}

export function loadState(storage: Pick<Storage, "getItem"> | null): { state: StoreState; status: LoadStatus; skipped: number } {
  if (!storage) return { state: emptyState(), status: "blocked", skipped: 0 };
  let raw: string | null;
  try {
    raw = storage.getItem(STORE_KEY);
  } catch {
    return { state: emptyState(), status: "blocked", skipped: 0 };
  }
  if (raw === null) return { state: emptyState(), status: "empty", skipped: 0 };
  const p = parseState(raw);
  return p.ok ? { state: p.state, status: "ok", skipped: p.skipped } : { state: emptyState(), status: "corrupt", skipped: 0 };
}

export function saveState(storage: Pick<Storage, "setItem"> | null, state: StoreState): boolean {
  if (!storage) return false;
  try {
    storage.setItem(STORE_KEY, serializeState(state));
    return true;
  } catch {
    return false;
  }
}

/** Removes only consolecheat-bracket-v1. */
export function resetStore(storage: Pick<Storage, "removeItem">): boolean {
  try {
    storage.removeItem(STORE_KEY);
    return true;
  } catch {
    return false;
  }
}

export type ImportError = ParseError | "size" | "empty";

export function parseImport(text: string, size?: number): { ok: true; state: StoreState; skipped: number } | { ok: false; error: ImportError } {
  try {
    if ((size ?? new TextEncoder().encode(text).length) > IMPORT_MAX_BYTES) return { ok: false, error: "size" };
    const body = text.replace(/^\uFEFF/, "");
    if (!body.trim()) return { ok: false, error: "empty" };
    return parseState(body);
  } catch {
    return { ok: false, error: "shape" };
  }
}
