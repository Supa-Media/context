import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const html = readFileSync(new URL("../app/src/meeting-panel.html", import.meta.url), "utf8");

// Exercise the script embedded in the Mac app with a recording WebKit bridge.
function widget() {
  const nodes = new Map(), events = [];
  const get = (key) => {
    if (!nodes.has(key)) nodes.set(key, {
      setAttribute() {}, classList: { toggle() {} }, blur() {},
      setPointerCapture() {}, insertAdjacentHTML() {}, getBoundingClientRect: () => ({ height: 130 }),
      addEventListener(type, fn) { this["on" + type] = fn; },
    });
    return nodes.get(key);
  };
  const env = {
    document: { querySelector: get },
    window: { webkit: { messageHandlers: { panel: { postMessage: e => events.push(e) } } } },
    ResizeObserver: class { observe() {} },
  };
  runInNewContext(html.split("<script>")[1].split("</script>")[0], env);
  env.render({ key: "call", id: "" });
  return { get, events, render: env.render };
}

test("dragging the compact controls moves the panel without firing a button", () => {
  const { get, events } = widget();
  const rail = get(".rail");
  const down = { button: 0, pointerId: 1, screenX: 60, screenY: 100, target: get("#action") };
  rail.onpointerdown(down);
  rail.onpointermove({ ...down, screenX: 62 });
  assert.equal(events.some(e => e.drag), false);
  rail.onpointermove({ ...down, screenX: 45, screenY: 123 });
  rail.onpointerup(down);
  assert.ok(events.some(e => e.drag === "move" && e.dx === -15 && e.dy === 23));
  let stopped = false;
  rail.onclick({ detail: 1, stopImmediatePropagation() { stopped = true; }, preventDefault() {} });
  assert.ok(stopped);
  assert.ok(!events.some(e => e.action));
});

test("starting immediately explains setup and opening Context doesn't start twice", () => {
  const { get, events, render } = widget();
  get("#action").onclick();
  assert.equal(get("aside").hidden, false);
  assert.match(get("#hint").textContent, /permission/i);
  get("#open").onclick();
  assert.deepEqual(events.filter(e => e.action).map(e => e.action), ["start", "open"]);
  render({ key: "call", id: "", denied: true });
  assert.match(get("#hint").textContent, /microphone/i);
  render({ key: "live:abc", id: "abc", paused: false });
  assert.ok(get("aside").hidden);
  get("#action").onclick();
  assert.equal(events.at(-1).action, "pause");
});

test("a visible grip sits between the controls and explains how to move them", () => {
  assert.match(html, /id="mark"[\s\S]*class="grip" title="Drag to move"[\s\S]*id="action"/);
});

test("missing call audio opens the card once, with the fix beside the words", () => {
  const { get, events, render } = widget();
  const live = { key: "live:a", id: "a", limited: "system", paused: false, title: "Crew", words: "Hello" };
  render(live);
  assert.equal(get(".tray").hidden, false);
  assert.ok(get(".rail").hidden, "the strip is not beside its own card");
  assert.equal(get(".limit").hidden, false);
  assert.match(get(".limit span").textContent, /Only you are recorded/);
  assert.equal(get("strong").textContent, "Crew");
  assert.equal(get("bdi").textContent, "Hello");
  get("#allow").onclick();
  assert.equal(events.at(-1).action, "settings");
  get("#close").onclick();
  render({ ...live, words: "Hello there" });
  assert.ok(get(".tray").hidden, "closed, it stays closed");
  assert.equal(get(".rail").hidden, false);
  render({ ...live, limited: undefined });
  assert.ok(get(".limit").hidden);
});

test("the open card moves by its top line, pauses and ends", () => {
  const { get, events, render } = widget();
  render({ key: "live:a", id: "a", paused: false });
  get("#mark").onclick();
  const down = { button: 0, pointerId: 1, screenX: 60, screenY: 100, target: get("strong") };
  get(".line").onpointerdown(down);
  get(".line").onpointermove({ ...down, screenX: 90 });
  get(".line").onpointerup(down);
  assert.ok(events.some(e => e.drag === "move" && e.dx === 30));
  get("#pause").onclick();
  assert.equal(events.at(-1).action, "pause");
  get("#end").onclick();
  assert.equal(events.at(-1).action, "stop");
  assert.match(html, />End<\/button>/);
});

test("a refused start can be put away to try again", () => {
  const { get, events } = widget();
  get("#action").onclick();
  assert.ok(get(".rail").hidden);
  get("#back").onclick();
  assert.ok(get("aside").hidden);
  assert.equal(get(".rail").hidden, false);
  get("#action").onclick();
  assert.equal(events.at(-1).action, "start");
});

test("denied mic still forwards a scheduled join", () => {
  const { get, events, render } = widget();
  render({ key: "scheduled", id: "", denied: true });
  get("#action").onclick();
  assert.equal(events.at(-1).action, "start");
  assert.match(get("#hint").textContent, /microphone/i);
  get("#open").onclick();
  assert.equal(events.at(-1).action, "settings");
});

test("meter follows actual capture and falls silent without fresh audio", () => {
  const { get, render } = widget();
  get("#action").style = { setProperty(key, value) { this[key] = value; } };
  render({ key: "live:x", id: "x", level: 0.85 });
  assert.equal(get("#action").style["--level"], "0.85");
  render({ key: "live:x", id: "x", level: 0 });
  assert.equal(get("#action").style["--level"], "0");
  assert.doesNotMatch(html, /@keyframes beat/);
});

test("Tex keeps the question through a refresh until delivery is acknowledged", () => {
  const { get, render } = widget();
  const live = { key: "live:x", id: "x" };
  render(live);
  get("input").value = "What changed?";
  get("form").onsubmit({ preventDefault() {} });
  render({ ...live, busy: true, submission: "1", answer: "Asking Tex…" });
  assert.equal(get("input").value, "What changed?");
  render({ ...live, busy: true, submission: "1", accepted: "1" });
  assert.equal(get("input").value, "");
  render({ ...live, submission: "1", accepted: "1", answer: "Reply" });
  get("input").value = "What changed?";
  get("form").onsubmit({ preventDefault() {} });
  render({ ...live, submission: "1", accepted: "1", answer: "Reply" });
  assert.equal(get("input").value, "What changed?");
});
