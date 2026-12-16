// Gamepad input (pollPad pattern of consolecheat-ex15, per pad) and spatial focus navigation.

export type Intent = "up" | "down" | "left" | "right" | "ok" | "back" | "tv";

export const PAD_BUTTONS = 17;
export const STICK_ON = 0.6;
export const STICK_OFF = 0.3;

export type PadLike = { connected?: boolean; index?: number; id?: string; buttons: readonly { pressed: boolean; value?: number }[]; axes?: readonly number[] };
/** Per slot: pad key (index:id) and pressed state of buttons 0..16 (D-pad merged with the left stick). */
export type PadsMemory = Record<number, { key: string; down: boolean[] }>;

/** Standard mapping: × (0) = choose, ○ (1) = back/close, D-pad 12-15 (left stick too), Options (9) = TV mode. */
export function intentFor(button: number): Intent | null {
  if (button === 0) return "ok";
  if (button === 1) return "back";
  if (button === 9) return "tv";
  if (button === 12) return "up";
  if (button === 13) return "down";
  if (button === 14) return "left";
  if (button === 15) return "right";
  return null;
}

function state(pad: PadLike, prev: boolean[] | undefined): boolean[] {
  const down = Array.from({ length: PAD_BUTTONS }, (_, i) => {
    const b = pad.buttons[i];
    return !!b && (b.pressed || (b.value ?? 0) > 0.5);
  });
  const ax = pad.axes ?? [];
  const x = Number.isFinite(ax[0]) ? ax[0] : 0;
  const y = Number.isFinite(ax[1]) ? ax[1] : 0;
  const was = (i: number) => !!prev?.[i];
  const stick = (i: number, v: number) => (was(i) ? v > STICK_OFF : v > STICK_ON);
  down[12] = down[12] || stick(12, -y);
  down[13] = down[13] || stick(13, y);
  down[14] = down[14] || stick(14, -x);
  down[15] = down[15] || stick(15, x);
  return down;
}

/**
 * Polls all pads. Returns intents on press edges only. The first poll of a pad, the first poll
 * after a reconnect and the first poll after a different pad appears in a slot only record the
 * state, so a button held on load or connect never triggers anything.
 */
export function pollPads(pads: readonly (PadLike | null | undefined)[] | null | undefined, memory: PadsMemory): { intents: Intent[]; memory: PadsMemory; connected: number } {
  const next: PadsMemory = {};
  const intents: Intent[] = [];
  let connected = 0;
  (pads ?? []).forEach((pad, slot) => {
    if (!pad || pad.connected === false) return;
    const index = pad.index ?? slot;
    const key = index + ":" + (pad.id ?? "");
    const prev = memory[index];
    const same = !!prev && prev.key === key;
    const down = state(pad, same ? prev.down : undefined);
    next[index] = { key, down };
    connected++;
    if (!same) return;
    down.forEach((d, b) => {
      if (!d || prev.down[b]) return;
      const it = intentFor(b);
      if (it) intents.push(it);
    });
  });
  return { intents, memory: next, connected };
}

export type Rect = { x: number; y: number; w: number; h: number };
export type Dir = "up" | "down" | "left" | "right";

/**
 * Spatial navigation: the nearest element whose centre lies in the given direction.
 * Distance along the direction plus twice the sideways offset. -1 if there is none.
 */
export function nextFocus(rects: readonly Rect[], from: number, dir: Dir): number {
  if (!rects.length) return -1;
  if (from < 0 || from >= rects.length) return 0;
  const c = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
  const o = c(rects[from]);
  let best = -1;
  let bestScore = Infinity;
  rects.forEach((r, i) => {
    if (i === from) return;
    const p = c(r);
    const dx = p.x - o.x;
    const dy = p.y - o.y;
    let main: number;
    let side: number;
    if (dir === "right") [main, side] = [dx, dy];
    else if (dir === "left") [main, side] = [-dx, dy];
    else if (dir === "down") [main, side] = [dy, dx];
    else [main, side] = [-dy, dx];
    if (main <= 1) return;
    const score = main + 2 * Math.abs(side);
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  });
  return best;
}

export type KeyLike = { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean };
export type TargetLike = { tagName?: string; isContentEditable?: boolean; type?: string } | null;

/** No shortcuts in text fields, number fields, text areas or selects. */
export function isFormControl(target: TargetLike): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = (target.tagName ?? "").toUpperCase();
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") return !["button", "submit", "reset", "checkbox", "radio"].includes((target.type ?? "text").toLowerCase());
  return false;
}

/** Arrow keys move focus inside the bracket (only on bracket buttons, never in form controls). */
export function keyDir(e: KeyLike, target: TargetLike): Dir | null {
  if (e.ctrlKey || e.metaKey || e.altKey || isFormControl(target)) return null;
  if (e.key === "ArrowUp") return "up";
  if (e.key === "ArrowDown") return "down";
  if (e.key === "ArrowLeft") return "left";
  if (e.key === "ArrowRight") return "right";
  return null;
}
