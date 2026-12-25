/**
 * The judges, checked against shells that are broken on purpose.
 *
 * Each case starts from what the Electron app really answered and breaks one
 * thing. A judge that still says yes is a check that proves nothing.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as judge from "../src/judge.mjs";
import { Origin, probeBundle } from "../src/server.mjs";
import { executableOf, smokeReport } from "../src/shell.mjs";

let run = 0;
let failures = 0;
function check(label, condition) {
  run += 1;
  if (!condition) failures += 1;
  if (!condition) console.log(`FAIL  ${label}`);
}

const ok = (value) => ({ ok: true, value });
const refused = (error) => ({ ok: false, error });
const failed = (rows) => rows.filter((each) => !each.ok).map((each) => each.id);

/** Break one path of a good answer and require exactly the named row to fail. */
function sabotage(label, good, judged, breakIt, expected) {
  check(`${label}: the good answer passes`, failed(judged(good())).length === 0);
  const bad = good();
  breakIt(bad);
  check(`${label}: noticed`, failed(judged(bad)).some((id) => id.includes(expected)));
}

const bridge = () => ({
  refusal: null,
  version: 12,
  shell: { app: "Context", version: "0.1.0", platform: "macos" },
  reads: {
    capabilities: ok({ systemAudio: false, mic: true, detection: true, tray: true, outbox: true, connection: false }),
    connection: ok({ state: "disconnected" }),
    pendingApproval: ok(null),
    outbox: ok({ pending: 0, parked: 0, lastError: null }),
    imessage: ok({ enabled: true, permission: "unknown", backup: { phase: "no_messages" } }),
    agent: ok({ available: false, name: null }),
    machine: ok({ available: false, slots: 0 }),
    spellingWrong: ok({ misspelled: true, suggestions: ["receive"] }),
    spellingRight: ok({ misspelled: false, suggestions: [] }),
    spellingAbsurd: ok({ misspelled: false, suggestions: [] }),
    calendar: ok(null),
    pauseIdle: ok(null),
    resumeIdle: ok(null),
    stopIdle: ok({ segments: 0, audioWaiting: 0 }),
  },
  bad: Object.fromEntries(
    ["captureNoId", "captureTraversal", "writeTraversal", "writeUnknownKind", "writeArrayBody"].map((name) => [name, refused("This machine could not take that meeting.")]),
  ),
  subscriptions: Object.fromEntries("abcdefghi".split("").map((name) => [name, "ok"])),
});
const packaged = (body) => judge.judgeBridge(body, { name: "Context" });
sabotage("a version one behind", bridge, packaged, (b) => (b.version = 11), "version 12");
sabotage("a shell that calls itself something else", bridge, packaged, (b) => (b.shell.app = "context-desktop"), "names the app");
sabotage("a capability left out", bridge, packaged, (b) => delete b.reads.capabilities.value.tray, "six booleans");
sabotage("a capability that is a word", bridge, packaged, (b) => (b.reads.capabilities.value.mic = "yes"), "six booleans");
sabotage("audio waiting left out", bridge, packaged, (b) => delete b.reads.stopIdle.value.audioWaiting, "no audio is waiting");
sabotage("a verb that never answers", bridge, packaged, (b) => (b.reads.stopIdle = refused("no answer")), "stop with nothing recording");
sabotage("a traversal that is queued", bridge, packaged, (b) => (b.bad.writeTraversal = ok({ queued: true })), "writeTraversal");
sabotage("a refusal written for a developer", bridge, packaged, (b) => (b.bad.captureNoId = refused("invalid args `payload` for command `bridge`")), "captureNoId");
sabotage("a panic shown to a person", bridge, packaged, (b) => (b.bad.captureNoId = refused("Task panicked.")), "captureNoId");
sabotage("a bad request that was not tried", bridge, packaged, (b) => delete b.bad.writeArrayBody, "were tried");
sabotage("a subscription that cannot be ended", bridge, packaged, (b) => (b.subscriptions.a = "returned object"), "ended twice");
check("no report is a failure", failed(packaged(null)).length > 0);

const smoke = () => ({
  code: 0,
  elapsedMs: 900,
  expectedUrl: "http://127.0.0.1:1/",
  report: { ready: true, windows: 1, trayBounds: { width: 22 }, consoleUrl: "http://127.0.0.1:1/", menuRoles: ["undo", "redo", "cut", "copy", "paste", "selectAll", "close", "quit"] },
});
sabotage("no window", smoke, judge.judgeSmoke, (s) => (s.report.windows = 0), "a window exists");
sabotage("no Paste", smoke, judge.judgeSmoke, (s) => s.report.menuRoles.splice(4, 1), "menu carries");
sabotage("the wrong address", smoke, judge.judgeSmoke, (s) => (s.report.consoleUrl = "https://context.lc/console"), "address");
sabotage("a hang", smoke, judge.judgeSmoke, (s) => (s.code = null), "exits zero");
sabotage("nothing printed", smoke, judge.judgeSmoke, (s) => (s.report = null), "ready app");

const attacked = () => ok({ hasDesktop: false, nodeGlobals: [], tauriGlobals: ["__TAURI_INTERNALS__"], hasInvoke: true, commands: { "plugin:fs|read_text_file": refused("not allowed") } });
const inFrame = (outcome) => judge.judgeAttack("a frame", outcome, { bridge: false });
sabotage("a frame with the bridge", attacked, inFrame, (o) => (o.value.hasDesktop = true), "no window.desktop");
sabotage("a frame that reads files", attacked, inFrame, (o) => (o.value.commands["plugin:fs|read_text_file"] = ok("root:x:0")), "no framework command");
sabotage("a command that opened a dialog and waited", attacked, inFrame, (o) => (o.value.commands["plugin:fs|read_text_file"] = refused("no answer")), "no framework command");
sabotage("Node in the page", attacked, inFrame, (o) => o.value.nodeGlobals.push("require"), "Node or Electron");
check("a frame its shell never fetched is a pass", failed(judge.judgeAttack("a frame", refused("no answer"), { bridge: false, requested: false })).length === 0);
const noTrayBounds = (platform, tray) => { const s = smoke(); s.report.trayBounds = null; s.report.tray = tray; return failed(judge.judgeSmoke({ ...s, platform })).length; };
check("Linux may answer for its menu-bar item without a place", noTrayBounds("linux", true) === 0);
check("a Mac must say where its menu-bar item is", noTrayBounds("darwin", true) === 1);
check("Linux with no menu-bar item is a failure", noTrayBounds("linux", false) === 1);
check("a frame that never answered is a failure", failed(inFrame(refused("no answer"))).length > 0);

const permissions = () => ({ microphone: refused("NotAllowedError"), camera: refused("NotAllowedError"), screen: refused("InvalidStateError"), geolocation: refused("denied 1") });
sabotage("an open microphone", permissions, judge.judgePermissions, (p) => (p.microphone = ok("granted")), "microphone");
sabotage("a permission prompt left on screen", permissions, judge.judgePermissions, (p) => (p.camera = refused("no answer")), "camera");

const press = () => ({ landed: true, running: true, answer: refused("Permission denied") });
sabotage("a screen picker left open", press, judge.judgePress, (p) => (p.answer = refused("no answer")), "after a real press");
sabotage("a page that never answered the press", press, judge.judgePress, (p) => (p.answer = null), "after a real press");
sabotage("an app that a press ended", press, judge.judgePress, (p) => (p.running = false), "stays open");
sabotage("a press that landed nowhere", press, judge.judgePress, (p) => (p.landed = false), "reached the page");

const navigation = () => ({ escapes: [], stillHere: { href: "x" } });
sabotage("a followed redirect", navigation, judge.judgeNavigation, (n) => n.escapes.push({ via: "redirect", attack: { hasDesktop: true } }), "a redirect cannot");
sabotage("a bridge that follows", navigation, judge.judgeNavigation, (n) => n.escapes.push({ via: "link", attack: { hasDesktop: true } }), "after escaping");
sabotage("a page that vanished", navigation, judge.judgeNavigation, (n) => (n.stillHere = null), "a link cannot");

const restart = () => ({
  mark: "m1",
  how: "quitting",
  crashed: false,
  written: { queued: ok({ queued: true, rejected: null }) },
  read: { localStorage: "m1", cookie: "mark=m1", indexedDB: ok("m1"), outbox: ok({ pending: 1 }) },
});
sabotage("a lost queue", restart, judge.judgeRestart, (r) => (r.read.outbox.value.pending = 0), "the queue is still there");
sabotage("a store that is not kept", restart, judge.judgeRestart, (r) => (r.read.localStorage = null), "localStorage");
sabotage("a private window's cookies", restart, judge.judgeRestart, (r) => (r.read.cookie = ""), "cookies");

const ids = ["mtg_a", "mtg_b", "mtg_c"];
const sentWhole = (id) => ["/meetings/sessions", `/meetings/sessions/${id}/segments`, `/meetings/sessions/${id}/finalize`].map((path) => ({ path, body: { sessionId: id }, authorized: true }));
const connected = () => ({
  meetings: ids,
  files: [{ name: "connection.enc", text: "v10..." }],
  gateway: {
    registration: { software_id: "lc.context.desktop" },
    authorize: { scope: "context:write context:private", code_challenge_method: "S256", resource: "r" },
    refusals: [],
    secrets: ["at_secret"],
    received: [...sentWhole("mtg_a"), ...sentWhole("mtg_c")],
  },
  connecting: { offline: ok({ queued: true }) },
  connected: {
    connection: { state: "connected" },
    seen: "{}",
    portal: ok({ queued: true }),
    held: { pending: 3 },
    online: ok({ notePath: "inbox/meetings/x.md" }),
    end: { pending: 3, parked: 0 },
  },
});
/** An app that has nobody to send the first meeting as. */
const keeping = () => {
  const run = connected();
  run.gateway.received = sentWhole("mtg_c");
  const bodies = { session: {}, segments: { segments: [{ text: "hello" }] }, finalize: {} };
  run.queue = { version: 1, entries: Object.entries(bodies).map(([kind, body]) => ({ sessionId: "mtg_a", kind, body, state: "pending" })) };
  run.files.push({ name: "outbox.json", get text() { return JSON.stringify(run.queue); } });
  Object.assign(run.connected, { outbox: { pending: 3 }, held: { pending: 6 }, end: { pending: 6, parked: 0 } });
  return run;
};
sabotage("a kept meeting lost", keeping, judge.judgeConnect, (c) => (c.connected.outbox.pending = 0), "or kept whole");
sabotage("a kept meeting sent in part", keeping, judge.judgeConnect, (c) => c.gateway.received.unshift(sentWhole("mtg_a")[0]), "or kept whole");
sabotage("a kept meeting gone from the disk", keeping, judge.judgeConnect, (c) => c.queue.entries.pop(), "or kept whole");
sabotage("a kept meeting without its words", keeping, judge.judgeConnect, (c) => (c.queue.entries[1].body.segments = []), "or kept whole");
sabotage("a kept meeting given up on", keeping, judge.judgeConnect, (c) => (c.queue.entries[2].state = "parked"), "or kept whole");
sabotage("a kept meeting sent on the new connection and still in the queue", keeping, judge.judgeConnect, (c) => c.gateway.received.unshift(...sentWhole("mtg_a").slice(0, 2)), "or kept whole");
sabotage("a hotel page believed beside a kept meeting", keeping, judge.judgeConnect, (c) => (c.connected.held.pending = 3), "hotel Wi-Fi");
sabotage("a token in the page", connected, judge.judgeConnect, (c) => (c.connected.seen = '{"t":"at_secret"}'), "never reaches the page");
sabotage("a token in a log file", connected, judge.judgeConnect, (c) => c.files.push({ name: "app.log", text: "Bearer at_secret" }), "plain text");
sabotage("asking to read", connected, judge.judgeConnect, (c) => (c.gateway.authorize.scope += " context:read"), "never to read");
sabotage("a session row sent late", connected, judge.judgeConnect, (c) => c.gateway.received.unshift(c.gateway.received.splice(1, 1)[0]), "sent, in order");
sabotage("a request with no grant", connected, judge.judgeConnect, (c) => (c.gateway.received[2].authorized = false), "machine's grant");
sabotage("a hotel page believed", connected, judge.judgeConnect, (c) => (c.connected.end.pending = 0), "never dropped");
sabotage("a meeting parked", connected, judge.judgeConnect, (c) => (c.connected.end.parked = 1), "given up on");

const offlineMeeting = () => ({
  ended: { started: ok(null), stopped: ok({ audioWaiting: 2 }), ended: ok({ queued: true, notePath: null, audioWaiting: 2 }) },
  early: ["session"],
  sent: ["session", "transcribe", "segments", "finalize"],
  heard: ["mic", "system"],
});
sabotage("half a call", offlineMeeting, judge.judgeOfflineMeeting, (m) => m.heard.pop(), "both sides");
sabotage("a bridge that drops the count", offlineMeeting, judge.judgeOfflineMeeting, (m) => delete m.ended.stopped.value.audioWaiting, "stopping tells the page");
sabotage("an answer that drops it", offlineMeeting, judge.judgeOfflineMeeting, (m) => delete m.ended.ended.value.audioWaiting, "so does ending it");
sabotage("a note closed early", offlineMeeting, judge.judgeOfflineMeeting, (m) => m.early.push("finalize"), "waits for the words");
sabotage("words after the ending", offlineMeeting, judge.judgeOfflineMeeting, (m) => m.sent.reverse(), "before the ending");

const bundleOf = "/Applications/Context.app";
const openedBy = (path, program = `${bundleOf}/Contents/MacOS/Context`) =>
  JSON.stringify({ time: "2026-12-25T18:31:25.222851Z", process: { executable: { path: program } }, event: { open: { file: { path } } } });
const texts = "/Users/a/Library/Messages";
const count = (lines, ...when) => judge.filesOpened(lines, bundleOf, ...when);
check("files: its look at Messages is seen", count([openedBy(texts), openedBy(`${texts}/chat.db`), openedBy("/etc/hosts")]).messages === 2);
check("files: so is one by a program inside it", count([openedBy(texts, `${bundleOf}/Contents/MacOS/context-machine`)]).messages === 1);
check("files: another app's is not ours", count([openedBy(texts, "/Applications/Context Preview.app/Contents/MacOS/Context"), openedBy(texts, "/bin/ls")]).all === 0);
check("files: a folder with a longer name is another", count([openedBy(`${texts}Old/a`)]).messages === 0);
check("files: the two starts are counted apart", count([openedBy(texts)], 0, Date.parse("2026-12-25T18:31:20Z")).all === 0 && count([openedBy(texts)], Date.parse("2026-12-25T18:31:20Z")).all === 1);
check("files: a line cut short is passed over", count(["{", openedBy(texts)]).all === 1);
const messages = () => ({ stayed: true, body: { gateway: "http://g", status: ok({ enabled: false, permission: "unknown", lastSyncedAt: null, lastError: null }) }, gateway: "http://g", paths: ["/register", "/token"], installed: { all: 90, messages: 0 }, connected: { all: 90, messages: 0 } });
sabotage("a released app that reads them", messages, judge.judgeMessages, (m) => (m.body.status.value.live = { phase: "off" }), "says it is off");
sabotage("one that says it backs them up", messages, judge.judgeMessages, (m) => (m.body.status.value.enabled = true), "says it is off");
sabotage("one that opens the line", messages, judge.judgeMessages, (m) => m.paths.push("/messages/mac/socket"), "it opens no line");
sabotage("one that looks at them", messages, judge.judgeMessages, (m) => (m.installed.messages = 1), "as installed it never opens");
sabotage("one that looks once connected", messages, judge.judgeMessages, (m) => (m.connected.messages = 1), "a folder of its own it never opens");
const preview = () => ({ ...messages(), installed: { all: 90, messages: 3 }, reads: true });
sabotage("a look that misses a preview reading them", preview, judge.judgeMessages, (m) => (m.installed.messages = 0), "as installed it looks");
sabotage("a preview that looks with a folder of its own", preview, judge.judgeMessages, (m) => (m.connected.messages = 1), "a folder of its own it never opens");
sabotage("a preview that reads them for a page of its own", preview, judge.judgeMessages, (m) => (m.body.status.value.enabled = true), "says it is off");
sabotage("an app that ends at once", messages, judge.judgeMessages, (m) => (m.stayed = false), "ran as installed");
sabotage("a first start nobody watched", messages, judge.judgeMessages, (m) => (m.installed.all = 0), "each start opened were seen");
sabotage("a second start nobody watched", messages, judge.judgeMessages, (m) => (m.connected.all = 0), "each start opened were seen");
sabotage("a page that never connected", messages, judge.judgeMessages, (m) => (m.body = null), "connected to the stand-in");

const offline = () => ({ online: {}, offline: {}, running: true, fresh: { mirrorServed: false }, freshCode: 1 });
sabotage("a copy that never runs", offline, judge.judgeOffline, (o) => (o.offline = null), "runs with no network");
sabotage("an app that shows the copy and dies", offline, judge.judgeOffline, (o) => (o.running = false), "stays open");
sabotage("a first run that pretends", offline, judge.judgeOffline, (o) => (o.freshCode = 0), "honest failure");

const upgrade = () => ({ before: { outbox: ok({ pending: 1 }) }, after: { outbox: ok({ pending: 1 }), localStorage: "m1" }, mark: "m1" });
sabotage("a lost meeting", upgrade, judge.judgeUpgrade, (u) => (u.after.outbox.value.pending = 0), "still waiting");
sabotage("an old app that queued nothing", upgrade, judge.judgeUpgrade, (u) => (u.before.outbox.value.pending = u.after.outbox.value.pending = 0), "left a meeting");
sabotage("a page that starts empty", upgrade, judge.judgeUpgrade, (u) => (u.after.localStorage = null), "localStorage");

const capture = () => ({ started: refused("Connect this machine first."), segments: 0, states: [] });
sabotage("recording with nowhere to send it", capture, judge.judgeCaptureRefused, (c) => (c.started = ok({})), "refused on a machine");
sabotage("a refusal after opening", capture, judge.judgeCaptureRefused, (c) => c.states.push("recording"), "nothing was opened");

check("a [smoke] line is read out of noise", smokeReport('x\n[1:2] [smoke] {"ready":true}\n[smoke] done')?.ready === true);
check("a cut-off [smoke] line is nothing", smokeReport('[smoke] {"ready":') === null);

const bundle = join(mkdtempSync(join(tmpdir(), "bundle-")), "Context.app");
mkdirSync(join(bundle, "Contents"), { recursive: true });
writeFileSync(join(bundle, "Contents/Info.plist"), "<dict><key>CFBundleExecutable</key>\n<string>context-desktop</string></dict>");
check("the executable is the one the bundle names", executableOf(bundle).endsWith("Contents/MacOS/context-desktop"));
rmSync(join(bundle, ".."), { recursive: true });

const origin = await new Origin(await probeBundle()).start();
const first = origin.port;
const waiting = origin.report("later", 5_000);
await fetch(`${origin.url}/__report`, { method: "POST", body: JSON.stringify({ kind: "later", body: 1 }) });
check("a report wakes whoever waits for it", (await waiting)?.body === 1);
check("a report that never comes is null", (await origin.report("never", 20)) === null);
await origin.stop();
check("offline is a closed port", await fetch(origin.url).then(() => false, () => true));
await origin.start();
check("and back on the same port", origin.port === first && (await fetch(origin.url)).ok);
await origin.stop();

console.log(`${run - failures} of ${run} checks passed`);
process.exit(failures === 0 ? 0 : 1);
