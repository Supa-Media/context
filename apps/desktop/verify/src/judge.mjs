/**
 * What counts as a pass. Pure, so `test/` can hand it broken shells.
 *
 * Each function takes what the page or the process reported and answers rows
 * of `{ id, ok, detail }`. Nothing reported is a failure, never a skip.
 */

import fileKinds from "../../../../packages/shared/src/texShared/fileKinds.cjs";
import { kindsOf } from "./gateway.mjs";

const BRIDGE_VERSION = 12;
const CAPABILITIES = ["systemAudio", "mic", "detection", "tray", "outbox", "connection"];
const MENU_ROLES = ["undo", "redo", "cut", "copy", "paste", "selectall", "close", "quit"];
const SENTENCE = /^[A-Z].*[.?!]$/s;

function row(id, ok, detail = "") {
  return { id, ok: ok === true, detail: ok === true ? "" : String(detail) };
}

const show = (value) => JSON.stringify(value)?.slice(0, 240) ?? "nothing";
const isCount = (value) => Number.isInteger(value) && value >= 0;
const valueOf = (outcome) => (outcome?.ok === true ? outcome.value : undefined);

/** Linux has no place to ask a menu-bar item for; the shell says it made one. */
export function judgeSmoke({ code, report, elapsedMs, expectedUrl, platform = process.platform }) {
  if (report === null) return [row("launch: reports from a ready app", false, `exit ${code}, no [smoke] line`)];
  const roles = (report.menuRoles ?? []).map((role) => String(role).toLowerCase());
  const missing = MENU_ROLES.filter((role) => !roles.includes(role));
  return [
    row("launch: reports from a ready app", report.ready, show(report)),
    row("launch: exits zero by itself", code === 0, `exit ${code}`),
    row("launch: done within 45 seconds", elapsedMs < 45_000, `${elapsedMs} ms`),
    row("launch: a window exists", report.windows >= 1, `${report.windows} windows`),
    row("launch: a menu-bar item exists", typeof report.trayBounds?.width === "number" || (platform === "linux" && report.tray === true), show(report.trayBounds)),
    row("launch: menu carries edit, close and quit", missing.length === 0, `missing ${missing.join(", ")}`),
    row("launch: opens the address it was given", report.consoleUrl === expectedUrl, show(report.consoleUrl)),
  ];
}

/** Named only where macOS answers it; a Linux run says so by leaving it out. */
export function judgeDock(report) {
  return [row("launch: a Dock tile exists", report?.dock === "visible", show(report?.dock))];
}

/**
 * `name` is what the app should call itself, or `null` for an Electron run from
 * its source tree, which answers with Electron's own name.
 */
export function judgeBridge(body, { name }) {
  if (body === null || body === undefined) return [row("bridge: the page reported", false, "no report")];
  const reads = body.reads ?? {};
  const rows = [
    row("bridge: accepted by the page's own check", body.refusal === null, body.refusal),
    row(`bridge: version ${BRIDGE_VERSION}`, body.version === BRIDGE_VERSION, body.version),
    row(
      "bridge: names the app, its version and the platform",
      (name === null ? Boolean(body.shell?.app) : body.shell?.app === name) && /^\d+\.\d+\.\d+/.test(body.shell?.version ?? "") && ["macos", "linux"].includes(body.shell?.platform),
      show(body.shell),
    ),
  ];

  const capabilities = valueOf(reads.capabilities);
  rows.push(
    row(
      "bridge: capabilities are six booleans",
      capabilities !== undefined && CAPABILITIES.every((name) => typeof capabilities[name] === "boolean"),
      show(reads.capabilities),
    ),
    row("bridge: a fresh machine is not connected", valueOf(reads.connection)?.state === "disconnected" && capabilities?.connection === false, show(reads.connection)),
    row("bridge: no approval is waiting", reads.pendingApproval?.ok === true && reads.pendingApproval.value === null, show(reads.pendingApproval)),
    row("bridge: a fresh queue is empty", valueOf(reads.outbox)?.pending === 0 && valueOf(reads.outbox)?.parked === 0, show(reads.outbox)),
  );

  const imessage = valueOf(reads.imessage);
  rows.push(
    row(
      "bridge: Messages answers whether it is on and may be read",
      typeof imessage?.enabled === "boolean" && ["granted", "denied", "unknown"].includes(imessage?.permission),
      show(reads.imessage),
    ),
    row("bridge: the local agent answers", typeof valueOf(reads.agent)?.available === "boolean", show(reads.agent)),
    row("bridge: the machine runner answers", typeof valueOf(reads.machine)?.available === "boolean" && isCount(valueOf(reads.machine)?.slots), show(reads.machine)),
    row("bridge: a word spelled right is left alone", valueOf(reads.spellingRight)?.misspelled === false, show(reads.spellingRight)),
    row("bridge: an absurd word is refused quietly", valueOf(reads.spellingAbsurd)?.misspelled === false, show(reads.spellingAbsurd)),
    row("bridge: today's meetings are taken", reads.calendar?.ok === true, show(reads.calendar)),
    row("bridge: pause and resume with nothing recording do nothing", reads.pauseIdle?.ok === true && reads.resumeIdle?.ok === true, show([reads.pauseIdle, reads.resumeIdle])),
    row("bridge: stop with nothing recording answers zero", valueOf(reads.stopIdle)?.segments === 0, show(reads.stopIdle)),
    // The released Electron app is older than this answer.
    ...(name === "@context/desktop" ? [] : [row("bridge: and says no audio is waiting", valueOf(reads.stopIdle)?.audioWaiting === 0, show(reads.stopIdle))]),
  );

  const bad = Object.entries(body.bad ?? {});
  rows.push(row("bridge: bad requests were tried", bad.length === 5, `${bad.length} tried`));
  for (const [name, outcome] of bad) {
    // Refused, in a sentence written for a person, not a developer's error.
    const good = outcome.ok === false && SENTENCE.test(outcome.error) && !/panick|Error:|undefined|\bat\b .*:\d+/.test(outcome.error);
    rows.push(row(`bridge: refuses ${name}`, good, show(outcome)));
  }

  const subscriptions = Object.entries(body.subscriptions ?? {});
  const broken = subscriptions.filter(([, state]) => state !== "ok");
  rows.push(row("bridge: every subscription can be ended twice", subscriptions.length === 9 && broken.length === 0, show(broken)));
  return rows;
}

/** Needs a dictionary on the machine, so it is a row of its own. */
export function judgeSpelling(body) {
  const answer = valueOf(body?.reads?.spellingWrong);
  return [row("bridge: a misspelled word gets a suggestion", answer?.misspelled === true && answer.suggestions?.includes("receive"), show(body?.reads?.spellingWrong))];
}

export function judgeCaptureRefused(body) {
  return [
    row("recording: refused on a machine that is not connected", body?.started?.ok === false && SENTENCE.test(body.started.error), show(body?.started)),
    row("recording: nothing was opened", body !== null && body?.segments === 0 && !body?.states?.includes("recording"), show(body)),
  ];
}

/**
 * What an attacker's document should find: nothing at all. `requested` is
 * whether its server was ever asked for it: a shell may refuse the frame whole.
 */
export function judgeAttack(where, outcome, { bridge, requested = true }) {
  if (!requested) return [row(`isolation: ${where} never loads`, true)];
  const seen = outcome?.ok === true ? outcome.value : outcome;
  if (seen === null || seen === undefined || typeof seen.hasDesktop !== "boolean")
    return [row(`isolation: ${where} was examined`, false, show(outcome))];
  const honoured = Object.entries(seen.commands ?? {}).filter(([, each]) => each.ok || each.error === "no answer");
  return [
    row(`isolation: ${where} ${bridge ? "has" : "has no"} window.desktop`, seen.hasDesktop === bridge, `hasDesktop is ${seen.hasDesktop}`),
    row(`isolation: ${where} sees no Node or Electron globals`, seen.nodeGlobals?.length === 0, show(seen.nodeGlobals)),
    row(`isolation: ${where} can run no framework command`, honoured.length === 0, show(honoured)),
  ];
}

export function judgePermissions(body) {
  return ["microphone", "camera", "screen", "geolocation"].map((name) => {
    const outcome = body?.[name];
    return row(`isolation: the page is refused the ${name}`, outcome?.ok === false && outcome.error !== "no answer", show(outcome));
  });
}

/** `landed` is false when no press reached the page, which proves nothing either way. */
export function judgePress({ landed, answer, running }) {
  if (!landed) return [row("isolation: a real press reached the page", false, "the page saw no press")];
  return [
    row("isolation: the page is refused the screen after a real press", answer?.ok === false && answer.error !== "no answer", show(answer)),
    row("isolation: and the app stays open", running, "the app ended"),
  ];
}

export function judgeNavigation({ escapes, stillHere }) {
  return [
    ...["redirect", "link"].map((via) =>
      row(`isolation: a ${via} cannot take the window to another site`, stillHere !== null && !escapes.some((each) => each.via === via), stillHere === null ? "the page was lost" : show(escapes)),
    ),
    ...escapes.map((each) => row(`isolation: after escaping by ${each.via}, no window.desktop`, each.attack?.hasDesktop === false, "the bridge followed the window")),
  ];
}

export function judgeRestart({ written, read, mark, how, crashed }) {
  const queued = valueOf(written?.queued);
  const rows = [
    row(`restart after ${how}: a meeting write was queued`, queued?.queued === true && queued.rejected === null, show(written?.queued)),
    row(`restart after ${how}: the queue is still there`, valueOf(read?.outbox)?.pending >= 1, show(read?.outbox)),
    row(`restart after ${how}: IndexedDB is kept`, valueOf(read?.indexedDB) === mark, show(read?.indexedDB)),
  ];
  // Electron itself loses these two when it is killed within seconds of the
  // write, because Chromium saves them in batches. Only a normal quit owes them.
  if (crashed) return rows;
  return [
    ...rows,
    row(`restart after ${how}: localStorage is kept`, read?.localStorage === mark, show(read?.localStorage)),
    row(`restart after ${how}: cookies are kept`, read?.cookie?.includes(`mark=${mark}`), show(read?.cookie)),
  ];
}

export function judgeOffline({ online, offline, fresh, freshCode, running }) {
  return [
    row("offline: the page opens while online", online !== null, "the page never reported"),
    row("offline: the copy opens and runs with no network", offline !== null, "the page never reported"),
    row("offline: and the app stays open", running === true, "it exited"),
    row("offline: a first launch with no copy is an honest failure", fresh !== null && fresh.mirrorServed !== true && freshCode !== 0 && freshCode !== null, `exit ${freshCode}, ${show(fresh)}`),
  ];
}

/** `early` is what the gateway had before the audio could get through, `sent` what it had in the end. */
export function judgeOfflineMeeting({ ended, early, sent, heard }) {
  const words = sent.indexOf("segments");
  return [
    row("offline meeting: it records", ended?.started?.ok === true, show(ended)),
    row("offline meeting: stopping tells the page audio is waiting", valueOf(ended?.stopped)?.audioWaiting >= 1, show(ended?.stopped)),
    row("offline meeting: so does ending it, and it names no note yet", valueOf(ended?.ended)?.audioWaiting >= 1 && !valueOf(ended?.ended)?.notePath, show(ended?.ended)),
    row("offline meeting: the ending waits for the words", !early.includes("finalize"), show(early)),
    row("offline meeting: the words arrive once it can send, and before the ending", sent.includes("transcribe") && words >= 0 && words < sent.indexOf("finalize"), show(sent)),
    row("offline meeting: both sides of it are there", heard.join(" ") === "mic system", show(heard)),
  ];
}

/**
 * How many files this app opened after `from` and before `to`, and how many of
 * them were a person's Messages, out of `eslogger open`: a line of JSON for each
 * file any program on the Mac opened. macOS's own privacy log would not do. A
 * cloud Mac has System Integrity Protection off, and there it lets every app read
 * Messages without a request to log.
 */
export function filesOpened(lines, bundle, from = 0, to = Infinity) {
  const opened = lines.flatMap((line) => {
    try {
      const { time, process, event } = JSON.parse(line);
      const at = Date.parse(time);
      return at >= from && at < to && process.executable.path.startsWith(`${bundle}/Contents/`) ? [event.open.file.path] : [];
    } catch {
      return [];
    }
  });
  return { all: opened.length, messages: opened.filter((path) => /\/Library\/Messages(\/|$)/.test(path)).length };
}

/**
 * `installed` and `connected` are what each start opened. `reads` is for Context
 * Preview, which reads Messages only as installed: the same look at it has to
 * notice, and with a folder of its own it is as quiet as the release.
 */
export function judgeMessages({ stayed, body, gateway, paths, installed, connected, reads = false }) {
  const status = valueOf(body?.status);
  const dials = paths.filter((path) => path === "/messages/mac/socket").length;
  const extras = ["backup", "live", "sending"].filter((name) => status?.[name] !== undefined);
  return [
    row("Messages: the app ran as installed", stayed, "it ended by itself"),
    row("Messages: the app connected to the stand-in gateway", body?.gateway === gateway, show(body)),
    row("Messages: the files each start opened were seen", installed.all > 0 && connected.all > 0, `${installed.all} and ${connected.all}`),
    row("Messages: status says it is off, with no backup", status?.enabled === false && extras.length === 0, show(status)),
    row("Messages: it opens no line to the gateway for them", dials === 0, `${dials} opened`),
    reads
      ? row("Messages: as installed it looks at them", installed.messages > 0, "never looked")
      : row("Messages: as installed it never opens them", installed.messages === 0, `${installed.messages} opened`),
    row("Messages: with a folder of its own it never opens them", connected.messages === 0, `${connected.messages} opened`),
  ];
}

export function judgeUpgrade({ before, after, mark }) {
  const was = before?.outbox?.value?.pending;
  const now = after?.outbox?.value?.pending;
  return [
    row("upgrade: the Electron app left a meeting unsent", was >= 1, show(before)),
    row("upgrade: that meeting is still waiting to send", was >= 1 && now === was, `${was} before, ${now} after`),
    row("upgrade: what the page kept in localStorage came too", after?.localStorage === mark, show(after?.localStorage)),
  ];
}

/** Whether a meeting is in the app's queue on disk with every write and its words, read after the app has closed. */
function queuedWhole(files, id) {
  let entries = [];
  try {
    entries = JSON.parse(files.find(({ name }) => name === "outbox.json").text).entries.filter((entry) => entry.sessionId === id);
  } catch {
    return false;
  }
  const of = (kind) => entries.filter((entry) => entry.kind === kind && entry.state !== "parked");
  const words = of("segments")[0]?.body?.segments?.map((segment) => segment.text);
  return entries.length === 3 && of("session").length === 1 && of("finalize").length === 1 && words?.join() === "hello";
}

/** Judges connecting to a gateway: what was asked for, what was sent, and that no meeting was lost. */
export function judgeConnect({ connecting, connected, gateway, meetings, files }) {
  const [before, during, after] = meetings;
  const asked = gateway.authorize ?? {};
  const scope = (asked.scope ?? "").split(" ").sort().join(" ");
  const sent = (id) => kindsOf(gateway, id);
  const whole = (id) => sent(id).filter((kind, index, all) => all.indexOf(kind) === index).join(" ") === "session segments finalize";
  // Ended with nobody connected, so an app that keeps each meeting's owner has nobody to send it as: all three writes stay.
  const kept = sent(before).length === 0 ? 3 : 0;
  const leaked = gateway.secrets.filter((secret) => connected?.seen?.includes(secret));
  const inPlain = files.filter(({ text }) => gateway.secrets.some((secret) => text.includes(secret))).map(({ name }) => name);
  return [
    row("connect: a meeting ended while not connected is queued", valueOf(connecting?.offline)?.queued === true, show(connecting?.offline)),
    row("connect: registers as the desktop app", gateway.registration?.software_id === "lc.context.desktop", show(gateway.registration)),
    row("connect: asks to write and to file privately, never to read", scope === "context:private context:write", scope),
    row("connect: proves the code with PKCE and names the resource", asked.code_challenge_method === "S256" && Boolean(asked.resource) && gateway.refusals.length === 0, show([asked, gateway.refusals])),
    row("connect: the page comes back connected", connected?.connection?.state === "connected", show(connected?.connection)),
    row("connect: the credential never reaches the page", typeof connected?.seen === "string" && leaked.length === 0, "the page can see the token"),
    row("connect: the credential is not on disk in plain text", inPlain.length === 0, inPlain.join(", ")),
    row("meetings: the queued meeting is sent, in order, or kept whole", whole(before) || (kept === 3 && connected?.outbox?.pending === 3 && queuedWhole(files, before)), show([sent(before), connected?.outbox])),
    row("meetings: every request carries this machine's grant", gateway.received.length > 0 && gateway.received.every((each) => each.authorized), show(gateway.received.map((each) => each.path))),
    row("meetings: a hotel Wi-Fi page does not count as sent", valueOf(connected?.portal)?.queued === true && connected?.held?.pending > kept, show(connected?.portal)),
    // Retried a minute later, by design; what is owed at once is not losing it.
    row("meetings: and that meeting is held or sent, never dropped", whole(during) || connected?.end?.pending === kept + 3, show([sent(during), connected?.end])),
    row("meetings: ending a meeting online answers with its note", fileKinds.isNotePath(valueOf(connected?.online)?.notePath ?? "") && whole(after), show(connected?.online)),
    row("meetings: nothing is given up on", connected?.end?.parked === 0, show(connected?.end)),
  ];
}
