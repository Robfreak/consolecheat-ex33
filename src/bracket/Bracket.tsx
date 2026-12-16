import { useEffect, useMemo, useRef, useState } from "react";
import {
  champion,
  checkOptions,
  createTournament,
  currentMatch,
  groupMembers,
  groupStandings,
  koSize,
  log2,
  nextPow2,
  parseNames,
  progress,
  proposeResult,
  resolve,
  MIN_PLAYERS,
  SCORE_MAX,
  type Change,
  type Mode,
  type Resolved,
  type Side,
  type Tournament,
} from "./bracket.ts";
import { fill, type Copy } from "./messages.ts";
import { keyDir, nextFocus, pollPads, type Dir, type PadLike, type PadsMemory } from "./pad.ts";
import { loadState, parseImport, saveState, serializeState, type Setup, type StoreState } from "./storage.ts";

function store(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function reducedMotion(): boolean {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

function readPads(): (PadLike | null)[] {
  try {
    return Array.from(navigator.getGamepads?.() ?? []) as (PadLike | null)[];
  } catch {
    return [];
  }
}

const sideId = (s: Side) => (s.k === "p" ? s.id : null);

type Pending = { change: Change; label: string } | null;

export function BracketTool({ text, generation }: { text: Copy; lang: string; generation: number }) {
  const dirty = useRef(false);
  const [state, setStateRaw] = useState<StoreState>(() => loadState(store()).state);
  const setState = (u: (s: StoreState) => StoreState) => {
    dirty.current = true;
    setStateRaw(u);
  };
  const [loadNote, setLoadNote] = useState("");
  const [live, setLive] = useState("");
  const [pending, setPending] = useState<Pending>(null);
  const [askNew, setAskNew] = useState(false);
  const [tv, setTv] = useState(false);
  const [ceremony, setCeremony] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, [number, number]>>({});
  const [importState, setImportState] = useState<StoreState | null>(null);
  const [importError, setImportError] = useState("");
  const [pads, setPads] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const padMem = useRef<PadsMemory>({});
  const lastChamp = useRef<string | null>(null);

  useEffect(() => {
    const res = loadState(store());
    dirty.current = false;
    setStateRaw(res.state);
    setLoadNote(res.status === "corrupt" ? text.storageCorrupt : res.status === "blocked" ? text.storageBlocked : res.skipped ? fill(text.storageSkipped, { n: res.skipped }) : "");
    lastChamp.current = res.state.tournament ? champion(res.state.tournament) : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [generation]);

  // Save only after a real change, never because of the load itself.
  useEffect(() => {
    if (!dirty.current) return;
    if (!saveState(store(), state)) setLive(text.saveFailed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  const t = state.tournament;
  const view = useMemo(() => (t ? resolve(t) : null), [t]);
  const champ = t && view ? champion(t, view) : null;
  const cur = view ? currentMatch(view) : null;
  const nameOf = useMemo(() => new Map((t?.players ?? []).map((p) => [p.id, p.name])), [t]);
  const label = (s: Side) => (s.k === "p" ? nameOf.get(s.id) ?? "?" : s.k === "bye" ? text.bye : text.tbd);
  const vs = (m: Resolved) => label(m.p[0]) + " – " + label(m.p[1]);

  // Ceremony when a champion appears through a result entered now.
  useEffect(() => {
    if (champ && champ !== lastChamp.current) {
      setCeremony(champ);
      setLive(fill(text.championIs, { name: nameOf.get(champ) ?? "" }));
    }
    lastChamp.current = champ;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [champ]);

  // ---- setup ----
  const setup = state.setup;
  const names = parseNames(setup.names, setup.mode);
  const optErr = names.error ? null : checkOptions(names.names.length, { mode: setup.mode, reset: setup.reset, groups: setup.groups, advance: setup.advance });
  const setupError = names.error === "few" ? fill(text.errFew, { n: MIN_PLAYERS[setup.mode] }) : names.error === "many" ? text.errMany : names.error === "dup" ? fill(text.errDup, { name: names.dup ?? "" }) : optErr === "groupsSmall" ? text.errGroupsSmall : optErr === "advance" ? text.errAdvance : "";
  const patchSetup = (p: Partial<Setup>) => setState((s) => ({ ...s, setup: { ...s.setup, ...p } }));

  function start() {
    if (setupError) return;
    const rng = () => {
      const a = new Uint32Array(1);
      crypto.getRandomValues(a);
      return a[0] / 4294967296;
    };
    const tour = createTournament(names.names, { mode: setup.mode, reset: setup.reset, groups: setup.groups, advance: setup.mode === "groups" ? setup.advance : 0 }, setup.random, rng);
    lastChamp.current = null;
    setDrafts({});
    setState((s) => ({ ...s, tournament: tour }));
    setLive(text.modes[setup.mode] + ": " + tour.players.map((p, i) => i + 1 + ". " + p.name).join(", "));
  }

  // ---- results ----
  function apply(next: Tournament, msg: string) {
    setState((s) => ({ ...s, tournament: next }));
    setLive(msg);
  }

  function propose(m: Resolved, value: string | [number, number] | null) {
    if (!t) return;
    const ch = proposeResult(t, m.def.id, value);
    if (!ch) return;
    const msg = fill(text.saved, { text: value === null ? text.clear + " (" + vs(m) + ")" : typeof value === "string" ? fill(text.pickWinner, { name: nameOf.get(value) ?? "" }) : vs(m) + " " + value[0] + ":" + value[1] });
    if (ch.resets.length) {
      const v = resolve(t);
      setPending({ change: ch, label: ch.resets.map((id) => matchName(v.byId.get(id)!) + " (" + vs(v.byId.get(id)!) + ")").join("; ") });
      return;
    }
    apply(ch.next, msg);
  }

  function confirmPending() {
    if (!pending) return;
    apply(pending.change.next, fill(text.resetDone, { n: pending.change.resets.length }));
    setPending(null);
  }

  function roundName(m: Resolved): string {
    const d = m.def;
    if (d.bracket === "GF") return d.round === 2 ? text.grandFinal2 : text.grandFinal;
    if (d.bracket === "G") return fill(text.groupName, { g: String.fromCharCode(65 + (d.group ?? 0)) }) + " · " + fill(text.round, { n: d.round });
    if (d.bracket === "L") return fill(text.round, { n: d.round });
    if (!t) return "";
    const k = d.bracket === "K" ? log2(koSize(t)) : log2(nextPow2(t.players.length));
    if (t.options.mode === "double") return fill(text.round, { n: d.round });
    if (d.round === k) return text.final;
    if (d.round === k - 1) return text.semi;
    if (d.round === k - 2) return text.quarter;
    return fill(text.round, { n: d.round });
  }
  function matchName(m: Resolved): string {
    const prefix = m.def.bracket === "L" ? text.losers + " · " : m.def.bracket === "K" ? text.ko + " · " : m.def.bracket === "W" && t?.options.mode === "double" ? text.winners + " · " : "";
    return prefix + roundName(m);
  }

  // ---- navigation (keyboard arrows and pad) ----
  function scope(): HTMLElement | null {
    return (document.querySelector("[data-modal]") as HTMLElement | null) ?? rootRef.current;
  }
  function move(dir: Dir) {
    const sc = scope();
    if (!sc) return;
    const els = Array.from(sc.querySelectorAll<HTMLElement>("[data-nav]")).filter((e) => !(e as HTMLButtonElement).disabled && e.offsetParent !== null);
    if (!els.length) return;
    const rects = els.map((e) => {
      const r = e.getBoundingClientRect();
      return { x: r.left, y: r.top, w: r.width, h: r.height };
    });
    const from = els.indexOf(document.activeElement as HTMLElement);
    const idx = from < 0 ? 0 : nextFocus(rects, from, dir);
    if (idx < 0) return;
    focusEl(els[idx]);
  }
  function focusEl(el: HTMLElement) {
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  const moveRef = useRef(move);
  moveRef.current = move;

  function back() {
    if (pending) setPending(null);
    else if (askNew) setAskNew(false);
    else if (importState) setImportState(null);
    else if (ceremony) setCeremony(null);
    else if (tv) toggleTv(false);
  }
  const backRef = useRef(back);
  backRef.current = back;

  function toggleTv(on: boolean) {
    setTv(on);
    try {
      if (on && rootRef.current && !document.fullscreenElement) void rootRef.current.requestFullscreen?.().catch(() => undefined);
      if (!on && document.fullscreenElement) void document.exitFullscreen?.().catch(() => undefined);
    } catch {
      // fullscreen is optional; the TV layout works without it
    }
  }
  const tvRef = useRef(toggleTv);
  tvRef.current = toggleTv;
  const tvState = useRef(tv);
  tvState.current = tv;

  useEffect(() => {
    const onFs = () => {
      if (!document.fullscreenElement && tvState.current) setTv(false);
    };
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  // Pad polling. First poll per pad (load, reconnect, other pad) only records the state.
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const r = pollPads(readPads(), padMem.current);
      padMem.current = r.memory;
      setPads((p) => (p === r.connected ? p : r.connected));
      for (const it of r.intents) {
        if (it === "ok") {
          const a = document.activeElement as HTMLElement | null;
          if (a && a.closest("[data-nav]") && scope()?.contains(a)) a.click();
          else moveRef.current("down");
        } else if (it === "back") backRef.current();
        else if (it === "tv") tvRef.current(!tvState.current);
        else moveRef.current(it);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && (pending || askNew || importState || ceremony || tv)) {
        e.preventDefault();
        backRef.current();
        return;
      }
      const target = e.target as HTMLElement | null;
      const dir = keyDir(e, target);
      if (!dir || !target?.closest?.("[data-nav]")) return;
      e.preventDefault();
      moveRef.current(dir);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pending, askNew, importState, ceremony, tv]);

  // Focus the first button of a dialog when it opens.
  useEffect(() => {
    const el = document.querySelector<HTMLElement>("[data-modal] [data-nav]");
    el?.focus({ preventScroll: true });
  }, [pending, askNew, importState, ceremony]);

  // ---- export / import ----
  function doExport() {
    const blob = new Blob([serializeState(state, true) + "\n"], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "couch-turnier.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function onFile(file: File | undefined) {
    setImportError("");
    setImportState(null);
    if (!file) return;
    if (file.size > 256 * 1024) return setImportError(text.importErrors.size);
    let body = "";
    try {
      body = await file.text();
    } catch {
      return setImportError(text.importErrors.read);
    }
    const res = parseImport(body, file.size);
    if (!res.ok) return setImportError(text.importErrors[res.error]);
    setImportState(res.state);
  }
  function applyImport() {
    if (!importState) return;
    lastChamp.current = importState.tournament ? champion(importState.tournament) : null;
    setState(() => importState);
    setImportState(null);
    setDrafts({});
    if (fileRef.current) fileRef.current.value = "";
    setLive(text.importDone);
  }

  // ---- rendering helpers ----
  function matchCard(m: Resolved) {
    const isCur = cur?.def.id === m.def.id;
    const playable = m.status === "ready" || m.status === "done";
    return (
      <div key={m.def.id} className={"match" + (isCur ? " is-current" : "") + (m.status === "skip" ? " is-skip" : "")} data-testid="match" data-id={m.def.id} data-status={m.status} aria-current={isCur ? "true" : undefined}>
        <p className="match-label">
          {isCur ? <span className="cur-badge">{text.current}</span> : null}
          {roundName(m)}
          {m.status === "skip" ? " · " + text.skipped : null}
        </p>
        {m.p.map((s, i) => {
          const id = sideId(s);
          const won = m.winner && id !== null && sideId(m.winner) === id;
          return (
            <button
              key={i}
              type="button"
              className={"side" + (won ? " is-winner" : "") + (s.k !== "p" ? " is-empty" : "")}
              data-nav=""
              data-testid="side"
              disabled={!playable || id === null}
              aria-pressed={playable ? !!won : undefined}
              aria-label={id !== null && playable ? fill(text.pickWinner, { name: label(s) }) + (won ? " · " + text.winnerMark : "") : label(s)}
              onClick={() => id !== null && propose(m, id)}
            >
              <span className="side-name">{label(s)}</span>
              {won ? <span className="side-mark" aria-hidden="true">✓</span> : null}
            </button>
          );
        })}
        {m.status === "done" ? (
          <button type="button" className="clear-btn" data-nav="" data-testid="clear" onClick={() => propose(m, null)} aria-label={text.clear + ": " + vs(m)}>
            {text.clear}
          </button>
        ) : null}
      </div>
    );
  }

  function columns(list: Resolved[], testid: string) {
    const rounds = [...new Set(list.map((m) => m.def.round))].sort((a, b) => a - b);
    return (
      <div className="bracket-scroll" data-testid={testid} tabIndex={-1}>
        <div className="bracket-cols">
          {rounds.map((r) => (
            <div key={r} className="bracket-col">
              {list
                .filter((m) => m.def.round === r)
                .sort((a, b) => a.def.index - b.def.index)
                .map((m) => (
                  matchCard(m)
                ))}
            </div>
          ))}
        </div>
      </div>
    );
  }

  function groupMatch(m: Resolved) {
    if (!t) return null;
    const res = t.results[m.def.id];
    const d = drafts[m.def.id] ?? (m.status === "done" && res?.s ? res.s : [0, 0]);
    const setD = (i: 0 | 1, v: number) => {
      const n: [number, number] = [d[0], d[1]];
      n[i] = Math.max(0, Math.min(SCORE_MAX, Number.isFinite(v) ? Math.round(v) : 0));
      setDrafts((x) => ({ ...x, [m.def.id]: n }));
    };
    const isCur = cur?.def.id === m.def.id;
    return (
      <li key={m.def.id} className={"group-match" + (isCur ? " is-current" : "")} data-testid="gmatch" data-id={m.def.id} data-status={m.status}>
        <p className="match-label">
          {isCur ? <span className="cur-badge">{text.current}</span> : null}
          {fill(text.round, { n: m.def.round })}
          {m.status === "done" && res?.s ? " · " + res.s[0] + ":" + res.s[1] + (res.s[0] === res.s[1] ? " (" + text.draw + ")" : "") : null}
        </p>
        <div className="score-row">
          {([0, 1] as const).map((i) => (
            <div key={i} className="score-cell">
              <span className="score-name">{label(m.p[i])}</span>
              <div className="score-ctrl">
                <button type="button" className="step" data-nav="" aria-label={"− " + fill(text.scoreFor, { name: label(m.p[i]) })} onClick={() => setD(i, d[i] - 1)}>
                  −
                </button>
                <input
                  type="number"
                  className="field score-input"
                  min={0}
                  max={SCORE_MAX}
                  inputMode="numeric"
                  aria-label={fill(text.scoreFor, { name: label(m.p[i]) })}
                  value={d[i]}
                  data-testid={"score-" + i}
                  onChange={(e) => setD(i, Number(e.target.value))}
                />
                <button type="button" className="step" data-nav="" aria-label={"+ " + fill(text.scoreFor, { name: label(m.p[i]) })} onClick={() => setD(i, d[i] + 1)}>
                  +
                </button>
              </div>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-primary" data-nav="" data-testid="score-save" onClick={() => propose(m, [d[0], d[1]])}>
            {text.scoreSave}
          </button>
          {m.status === "done" ? (
            <button type="button" className="btn btn-ghost" data-nav="" onClick={() => propose(m, null)}>
              {text.clear}
            </button>
          ) : null}
        </div>
      </li>
    );
  }

  const all = view ? view.defs.map((d) => view.byId.get(d.id)!) : [];
  const by = (b: string) => all.filter((m) => m.def.bracket === b);
  const prog = view ? progress(view) : { done: 0, open: 0 };
  const h2 = "font-display text-xl font-semibold tracking-tight";
  const standings = t && view && t.options.mode === "groups" ? groupStandings(t, view.byId) : null;
  const members = t && t.options.mode === "groups" ? groupMembers(t.players, t.options.groups) : [];
  const rm = reducedMotion();

  return (
    <div ref={rootRef} className={"tool-root flex flex-col gap-8" + (tv ? " tv" : "")} data-testid="bracket-tool" data-tv={tv ? "on" : "off"}>
      <p className="sr-only" aria-live="polite" data-testid="live">
        {live}
      </p>
      {loadNote ? (
        <p className="notice-warn text-sm" role="status" data-testid="load-note">
          {loadNote}
        </p>
      ) : null}

      {!t ? (
        <section className="panel rounded-xl px-4 py-5" aria-labelledby="setup-heading" data-testid="setup">
          <h2 id="setup-heading" className={h2}>
            {text.setupHeading}
          </h2>
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm font-medium">
              {text.namesLabel}
              <textarea className="field names" rows={8} value={setup.names} maxLength={2000} onChange={(e) => patchSetup({ names: e.target.value })} data-testid="names" />
              <span className="text-xs font-normal text-subtle">{fill(text.namesCount, { n: names.names.length })}</span>
            </label>
            <div className="flex flex-col gap-4">
              <fieldset className="flex flex-col gap-1">
                <legend className="mb-1 text-sm font-medium">{text.modeLabel}</legend>
                {(["single", "double", "groups"] as Mode[]).map((mo) => (
                  <label key={mo} className="flex items-center gap-2">
                    <input type="radio" name="mode" checked={setup.mode === mo} onChange={() => patchSetup({ mode: mo })} data-testid={"mode-" + mo} />
                    {text.modes[mo]}
                  </label>
                ))}
              </fieldset>
              <fieldset className="flex flex-col gap-1">
                <legend className="mb-1 text-sm font-medium">{text.seedingLabel}</legend>
                <label className="flex items-center gap-2">
                  <input type="radio" name="seeding" checked={!setup.random} onChange={() => patchSetup({ random: false })} data-testid="seed-order" />
                  {text.seedOrder}
                </label>
                <label className="flex items-center gap-2">
                  <input type="radio" name="seeding" checked={setup.random} onChange={() => patchSetup({ random: true })} data-testid="seed-random" />
                  {text.seedRandom}
                </label>
              </fieldset>
              {setup.mode === "double" ? (
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-1" checked={setup.reset} onChange={(e) => patchSetup({ reset: e.target.checked })} data-testid="reset" />
                  {text.resetLabel}
                </label>
              ) : null}
              {setup.mode === "groups" ? (
                <div className="grid grid-cols-2 gap-3">
                  <label className="flex flex-col gap-1 text-sm font-medium">
                    {text.groupsLabel}
                    <select className="field" value={setup.groups} onChange={(e) => patchSetup({ groups: Number(e.target.value) === 1 ? 1 : Number(e.target.value) === 4 ? 4 : 2 })} data-testid="groups">
                      <option value={1}>1</option>
                      <option value={2}>2</option>
                      <option value={4}>4</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-sm font-medium">
                    {text.advanceLabel}
                    <select className="field" value={setup.advance} onChange={(e) => patchSetup({ advance: Number(e.target.value) })} data-testid="advance">
                      <option value={0}>{text.advanceNone}</option>
                      {[1, 2, 3, 4].map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              ) : null}
            </div>
          </div>
          {setupError && names.names.length ? (
            <p className="notice-bad mt-3 text-sm" role="alert" data-testid="setup-error">
              {setupError}
            </p>
          ) : null}
          <button type="button" className="btn btn-primary mt-4" onClick={start} disabled={!!setupError} data-testid="start">
            {text.start}
          </button>
        </section>
      ) : null}

      {t && view ? (
        <section aria-labelledby="t-heading" data-testid="tournament" className="flex flex-col gap-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 id="t-heading" className={h2}>
                {text.modes[t.options.mode]}
              </h2>
              <p className="text-sm text-muted" data-testid="progress">
                {fill(text.progress, prog)}
                {pads ? " · " + fill(text.padConnected, { n: pads }) : ""}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn btn-primary" data-nav="" onClick={() => toggleTv(!tv)} data-testid="tv">
                {tv ? text.tvOff : text.tvOn}
              </button>
              {champ ? (
                <button type="button" className="btn btn-ghost" data-nav="" onClick={() => setCeremony(champ)} data-testid="show-champion">
                  {text.champion}
                </button>
              ) : null}
              {!tv ? (
                <button type="button" className="btn btn-bad" data-nav="" onClick={() => setAskNew(true)} data-testid="new">
                  {text.newTournament}
                </button>
              ) : null}
            </div>
          </div>
          {tv ? <p className="text-sm text-muted">{text.tvHint}</p> : null}

          <div className="panel now-card rounded-xl px-4 py-4" data-testid="now">
            <p className="text-xs font-semibold uppercase text-steel">{text.current}</p>
            {champ ? (
              <p className="now-text">🏆 {fill(text.championIs, { name: nameOf.get(champ) ?? "" })}</p>
            ) : cur ? (
              <p className="now-text">
                {matchName(cur)}: {vs(cur)}
              </p>
            ) : (
              <p className="now-text">{text.currentNone}</p>
            )}
          </div>

          {t.options.mode === "groups" ? (
            <div className="grid gap-6 lg:grid-cols-2">
              {members.map((ms, g) => (
                <div key={g} className="panel rounded-xl px-4 py-4" data-testid="group">
                  <h3 className="font-semibold">{fill(text.groupName, { g: String.fromCharCode(65 + g) })}</h3>
                  <div className="table-scroll mt-2">
                    <table className="data-table" data-testid="standings">
                      <caption className="sr-only">{fill(text.groupName, { g: String.fromCharCode(65 + g) })}</caption>
                      <thead>
                        <tr>
                          <th scope="col">#</th>
                          <th scope="col">{text.colPlayer}</th>
                          <th scope="col" className="num">{text.colPlayed}</th>
                          <th scope="col" className="num">{text.colW}</th>
                          <th scope="col" className="num">{text.colD}</th>
                          <th scope="col" className="num">{text.colL}</th>
                          <th scope="col" className="num">{text.colScore}</th>
                          <th scope="col" className="num">{text.colDiff}</th>
                          <th scope="col" className="num">{text.colPts}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {standings!.tables[g].map((r, i) => (
                          <tr key={r.id} className={t.options.advance > 0 && i < t.options.advance ? "qualifies" : undefined}>
                            <td>{i + 1}</td>
                            <th scope="row">{nameOf.get(r.id)}</th>
                            <td className="num">{r.played}</td>
                            <td className="num">{r.w}</td>
                            <td className="num">{r.d}</td>
                            <td className="num">{r.l}</td>
                            <td className="num">
                              {r.sf}:{r.sa}
                            </td>
                            <td className="num">{r.diff > 0 ? "+" + r.diff : r.diff}</td>
                            <td className="num">{r.pts}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <ul className="mt-3 flex flex-col gap-2">
                    {by("G")
                      .filter((m) => m.def.group === g)
                      .map((m) => (
                        groupMatch(m)
                      ))}
                  </ul>
                  <span className="sr-only">{ms.length}</span>
                </div>
              ))}
            </div>
          ) : null}

          {t.options.mode === "single" ? columns(by("W"), "bracket-w") : null}
          {t.options.mode === "double" ? (
            <>
              <div>
                <h3 className="mb-2 font-semibold">{text.winners}</h3>
                {columns(by("W"), "bracket-w")}
              </div>
              <div>
                <h3 className="mb-2 font-semibold">{text.losers}</h3>
                {columns(by("L"), "bracket-l")}
              </div>
              <div>
                <h3 className="mb-2 font-semibold">{text.grandFinal}</h3>
                {columns(by("GF"), "bracket-gf")}
              </div>
            </>
          ) : null}
          {t.options.mode === "groups" && t.options.advance > 0 ? (
            <div>
              <h3 className="mb-2 font-semibold">{text.ko}</h3>
              {!view.koSeeds ? <p className="text-sm text-muted" data-testid="ko-waits">{text.koWaits}</p> : null}
              {columns(by("K"), "bracket-k")}
            </div>
          ) : null}

          <section className="panel rounded-xl px-4 py-4" aria-labelledby="rules-heading" data-testid="rules">
            <h3 id="rules-heading" className="font-semibold">
              {text.rulesHeading}
            </h3>
            <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-sm text-muted">
              {t.options.mode === "single" ? <li>{text.rulesSingle}</li> : null}
              {t.options.mode === "double" ? (
                <>
                  <li>{text.rulesSingle}</li>
                  <li>{text.rulesDouble}</li>
                  <li>{t.options.reset ? text.rulesDoubleReset : text.rulesDoubleNoReset}</li>
                </>
              ) : null}
              {t.options.mode === "groups" ? (
                <>
                  <li>{text.rulesGroups}</li>
                  {t.options.advance > 0 ? <li>{fill(text.rulesGroupsKo, { n: t.options.advance })}</li> : null}
                  {t.options.advance > 0 ? <li>{text.rulesSingle}</li> : null}
                </>
              ) : null}
              <li>{text.rulesCorrection}</li>
            </ul>
          </section>
        </section>
      ) : null}

      {!tv ? (
        <section className="panel rounded-xl px-4 py-5" aria-labelledby="io-heading">
          <h2 id="io-heading" className={h2}>
            {text.ioHeading}
          </h2>
          <div className="mt-3 flex flex-col gap-3">
            <div>
              <button type="button" className="btn btn-ghost" onClick={doExport} data-testid="export">
                {text.exportBtn}
              </button>
            </div>
            <label className="flex flex-col gap-1 text-sm font-medium">
              {text.importLabel}
              <input ref={fileRef} type="file" accept="application/json,.json" className="text-sm" onChange={(e) => void onFile(e.target.files?.[0])} data-testid="import-file" />
            </label>
            {importError ? (
              <p className="notice-bad text-sm" role="alert" data-testid="import-error">
                {importError}
              </p>
            ) : null}
          </div>
        </section>
      ) : null}

      {pending ? (
        <div className="modal-backdrop">
          <div role="alertdialog" aria-modal="true" aria-labelledby="reset-ask" className="panel modal rounded-xl px-4 py-4" data-modal="" data-testid="reset-dialog">
            <p id="reset-ask">{fill(text.resetAsk, { n: pending.change.resets.length, list: pending.label })}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className="btn btn-bad" data-nav="" onClick={confirmPending} data-testid="reset-yes">
                {text.resetYes}
              </button>
              <button type="button" className="btn btn-ghost" data-nav="" onClick={() => setPending(null)} data-testid="reset-no">
                {text.cancel}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {askNew ? (
        <div className="modal-backdrop">
          <div role="alertdialog" aria-modal="true" aria-labelledby="new-ask" className="panel modal rounded-xl px-4 py-4" data-modal="">
            <p id="new-ask">{text.newAsk}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                className="btn btn-bad"
                data-nav=""
                data-testid="new-yes"
                onClick={() => {
                  setState((s) => ({ ...s, tournament: null }));
                  setAskNew(false);
                  setCeremony(null);
                }}
              >
                {text.newYes}
              </button>
              <button type="button" className="btn btn-ghost" data-nav="" onClick={() => setAskNew(false)}>
                {text.cancel}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {importState ? (
        <div className="modal-backdrop">
          <div role="alertdialog" aria-modal="true" aria-labelledby="import-ask" className="panel modal rounded-xl px-4 py-4" data-modal="" data-testid="import-dialog">
            <p id="import-ask">{text.importAsk}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className="btn btn-primary" data-nav="" onClick={applyImport} data-testid="import-yes">
                {text.importYes}
              </button>
              <button type="button" className="btn btn-ghost" data-nav="" onClick={() => setImportState(null)}>
                {text.cancel}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {ceremony ? (
        <div className="modal-backdrop ceremony-backdrop">
          {!rm ? (
            <div className="confetti" aria-hidden="true" data-testid="confetti">
              {Array.from({ length: 48 }, (_, i) => (
                <span key={i} className="confetti-piece" style={{ left: (i * 37) % 100 + "%", animationDelay: (i % 12) * 0.12 + "s", background: ["#ff6b6b", "#ffd166", "#06d6a0", "#4cc9f0", "#c77dff"][i % 5] }} />
              ))}
            </div>
          ) : null}
          <div role="dialog" aria-modal="true" aria-labelledby="champ-title" className="panel modal ceremony rounded-xl px-6 py-6" data-modal="" data-testid="ceremony" data-motion={rm ? "reduced" : "full"}>
            <p className="text-5xl" aria-hidden="true">
              🏆
            </p>
            <p className="text-sm font-semibold uppercase text-steel">{text.champion}</p>
            <h3 id="champ-title" className="champ-name" data-testid="champ-name">
              {nameOf.get(ceremony)}
            </h3>
            <button type="button" className="btn btn-primary mt-4" data-nav="" onClick={() => setCeremony(null)} data-testid="ceremony-close">
              {text.close}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
