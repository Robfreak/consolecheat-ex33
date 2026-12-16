import assert from "node:assert/strict";
import test from "node:test";
import { isFormControl, keyDir, nextFocus, pollPads, type PadLike, type PadsMemory } from "./pad.ts";

const pad = (id: string, pressed: number[] = [], axes: number[] = [0, 0], index = 0): PadLike => ({ index, id, connected: true, axes, buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i), value: pressed.includes(i) ? 1 : 0 })) });

test("first poll per pad, after a reconnect and on a pad change is inert", () => {
  let mem: PadsMemory = {};
  let r = pollPads([pad("A", [0, 12])], mem);
  assert.deepEqual(r.intents, [], "held on load");
  assert.equal(r.connected, 1);
  r = pollPads([pad("A", [0, 12])], r.memory);
  assert.deepEqual(r.intents, [], "still held: no repeat");
  mem = pollPads([pad("A")], r.memory).memory;
  r = pollPads([pad("A", [0])], mem);
  assert.deepEqual(r.intents, ["ok"]);
  mem = pollPads([null], r.memory).memory;
  r = pollPads([pad("A", [0])], mem);
  assert.deepEqual(r.intents, [], "first poll after reconnect");
  r = pollPads([pad("B", [0, 13])], r.memory);
  assert.deepEqual(r.intents, [], "different pad in the slot");
  r = pollPads([pad("B", [0, 13, 15])], r.memory);
  assert.deepEqual(r.intents, ["right"]);
  // a second pad joining while the first holds a button: the new pad's first poll is inert too
  r = pollPads([pad("B", [0, 13, 15]), pad("C", [0], [0, 0], 1)], r.memory);
  assert.deepEqual(r.intents, []);
  r = pollPads([pad("B"), pad("C", [0, 9], [0, 0], 1)], r.memory);
  assert.deepEqual(r.intents, ["tv"]);
  assert.deepEqual(pollPads(null, {}).intents, []);
  assert.deepEqual(pollPads([{ ...pad("Z", [0]), connected: false }], {}).connected, 0);
});

test("buttons map to intents; left stick with hysteresis", () => {
  let mem = pollPads([pad("A")], {}).memory;
  let r = pollPads([pad("A", [0, 1, 2, 3, 9, 12, 13, 14, 15])], mem);
  assert.deepEqual(r.intents, ["ok", "back", "tv", "up", "down", "left", "right"]);
  mem = pollPads([pad("A")], r.memory).memory;
  r = pollPads([pad("A", [], [0, -0.5])], mem);
  assert.deepEqual(r.intents, []);
  r = pollPads([pad("A", [], [0, -0.9])], r.memory);
  assert.deepEqual(r.intents, ["up"]);
  r = pollPads([pad("A", [], [0, -0.4])], r.memory);
  assert.deepEqual(r.intents, [], "held above 0.3");
  r = pollPads([pad("A", [], [0, 0])], r.memory);
  r = pollPads([pad("A", [], [0.95, Number.NaN])], r.memory);
  assert.deepEqual(r.intents, ["right"]);
});

test("spatial navigation picks the nearest element in the direction", () => {
  // two columns of two buttons
  const rects = [
    { x: 0, y: 0, w: 100, h: 40 },
    { x: 0, y: 60, w: 100, h: 40 },
    { x: 200, y: 30, w: 100, h: 40 },
    { x: 200, y: 200, w: 100, h: 40 },
  ];
  assert.equal(nextFocus(rects, 0, "down"), 1);
  assert.equal(nextFocus(rects, 1, "up"), 0);
  assert.equal(nextFocus(rects, 0, "right"), 2);
  assert.equal(nextFocus(rects, 2, "left"), 0);
  assert.equal(nextFocus(rects, 2, "down"), 3);
  assert.equal(nextFocus(rects, 0, "up"), -1, "nothing above");
  assert.equal(nextFocus(rects, 0, "left"), -1);
  assert.equal(nextFocus(rects, -1, "down"), 0, "no focus yet: first element");
  assert.equal(nextFocus([], 0, "down"), -1);
});

test("shortcut guards: arrows never act in text fields, number fields or selects", () => {
  const btn = { tagName: "BUTTON" };
  assert.equal(keyDir({ key: "ArrowDown" }, btn), "down");
  assert.equal(keyDir({ key: "ArrowLeft" }, btn), "left");
  assert.equal(keyDir({ key: "ArrowDown", altKey: true }, btn), null);
  assert.equal(keyDir({ key: "a" }, btn), null);
  for (const target of [{ tagName: "INPUT", type: "text" }, { tagName: "INPUT", type: "number" }, { tagName: "INPUT" }, { tagName: "TEXTAREA" }, { tagName: "SELECT" }, { tagName: "DIV", isContentEditable: true }]) {
    assert.equal(isFormControl(target), true, JSON.stringify(target));
    assert.equal(keyDir({ key: "ArrowDown" }, target), null);
  }
  assert.equal(isFormControl({ tagName: "INPUT", type: "radio" }), false);
  assert.equal(isFormControl(null), false);
});
