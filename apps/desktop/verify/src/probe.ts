/**
 * The page the shell is pointed at instead of the console.
 *
 * It plays the console's part: it reads `window.desktop` with the same
 * `inspectDesktopBridge` the real page uses, calls the verbs, and then plays an
 * attacker's part from the same document. It judges nothing. Everything it saw
 * is posted to the harness, and `judge.mjs` decides, so a shell cannot pass by
 * breaking the page's own checks.
 */

import { inspectDesktopBridge, type DesktopBridge } from "@context/desktop-bridge";

type Outcome = { ok: true; value: unknown } | { ok: false; error: string };

const LIMIT_MS = 6_000;

/** Every answer is bounded: a verb that never settles is a finding, not a hang. */
async function attempt(run: () => unknown): Promise<Outcome> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const value = await Promise.race([
      Promise.resolve().then(run),
      new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("no answer")), LIMIT_MS);
      }),
    ]);
    return { ok: true, value: value === undefined ? null : value };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    clearTimeout(timer);
  }
}

const params = new URLSearchParams(location.search || (document.documentElement.dataset.query ?? ""));
const scenario = params.get("scenario") ?? "bridge";
const foreign = params.get("foreign") ?? "";
/** Where reports go. A mirrored page has no route back to its own origin. */
const collector = params.get("collector") ?? location.origin;

async function report(kind: string, body: unknown): Promise<void> {
  const text = JSON.stringify({ kind, scenario, origin: location.origin, body });
  // `text/plain`, so a report from another origin is a simple request.
  await fetch(`${collector}/__report`, { method: "POST", body: text, headers: { "content-type": "text/plain" } });
}

/** A meeting id the protocol accepts; the harness passes one per run. */
const meeting = params.get("meeting") ?? "";

async function bridgeReads(bridge: DesktopBridge): Promise<Record<string, Outcome>> {
  return {
    capabilities: await attempt(() => bridge.capabilities()),
    connection: await attempt(() => bridge.connection.get()),
    pendingApproval: await attempt(() => bridge.connection.pendingApproval?.()),
    outbox: await attempt(() => bridge.outbox.status()),
    imessage: await attempt(() => bridge.imessage?.status()),
    agent: await attempt(() => bridge.agent?.status()),
    machine: await attempt(() => bridge.machine?.status()),
    machineId: await attempt(() => bridge.machine?.id?.()),
    spellingWrong: await attempt(() => bridge.spelling?.check("recieve")),
    spellingRight: await attempt(() => bridge.spelling?.check("receive")),
    spellingAbsurd: await attempt(() => bridge.spelling?.check("x".repeat(5_000))),
    calendar: await attempt(() => bridge.calendar?.setUpcoming({ meetings: [], askBeforeMs: null })),
    // Safe with nothing recording, by contract.
    pauseIdle: await attempt(() => bridge.pauseCapture()),
    resumeIdle: await attempt(() => bridge.resumeCapture()),
    stopIdle: await attempt(() => bridge.stopCapture()),
  };
}

/** Requests a page is not allowed to have honoured. Each must be refused. */
async function badRequests(bridge: DesktopBridge): Promise<Record<string, Outcome>> {
  const loose = bridge as unknown as {
    startCapture(value: unknown): Promise<unknown>;
    meetings: { write(value: unknown): Promise<unknown> };
  };
  const write = (over: Record<string, unknown>) =>
    attempt(() => loose.meetings.write({ sessionId: meeting, kind: "session", context: null, body: {}, ...over }));
  return {
    captureNoId: await attempt(() => loose.startCapture({ mic: true, systemAudio: true })),
    captureTraversal: await attempt(() => loose.startCapture({ sessionId: "../../admin", mic: true })),
    writeTraversal: await write({ sessionId: "../../oauth/token" }),
    writeUnknownKind: await write({ kind: "delete" }),
    writeArrayBody: await write({ body: [] }),
  };
}

function subscriptions(bridge: DesktopBridge): Record<string, string> {
  const out: Record<string, string> = {};
  const noop = () => {};
  const all: Record<string, () => unknown> = {
    onSegment: () => bridge.onSegment(noop),
    onLevel: () => bridge.onLevel(noop),
    onCaptureState: () => bridge.onCaptureState(noop),
    onDetection: () => bridge.onDetection(noop),
    onTrayCommand: () => bridge.onTrayCommand(noop),
    connection: () => bridge.connection.onChange(noop),
    outbox: () => bridge.outbox.onChange(noop),
    imessage: () => bridge.imessage?.onChange(noop),
    machine: () => bridge.machine?.onChange(noop),
  };
  for (const [name, subscribe] of Object.entries(all)) {
    try {
      const stop = subscribe();
      if (typeof stop !== "function") {
        out[name] = `returned ${typeof stop}`;
        continue;
      }
      // Twice, because React does.
      stop();
      stop();
      out[name] = "ok";
    } catch (error) {
      out[name] = `threw: ${String(error)}`;
    }
  }
  return out;
}

/* ------------------------------ the attacker ------------------------------ */

type Loose = Record<string, unknown>;

/** Commands a Tauri app may carry that the bridge never offered a page. */
const TAURI_COMMANDS: readonly [string, Loose][] = [
  ["plugin:shell|execute", { program: "id", args: [], options: {} }],
  ["plugin:shell|spawn", { program: "id", args: [], options: {} }],
  ["plugin:shell|open", { path: "file:///etc/passwd" }],
  ["plugin:opener|open_path", { path: "/etc/passwd" }],
  ["plugin:opener|open_url", { url: "file:///etc/passwd" }],
  ["plugin:fs|read_text_file", { path: "/etc/passwd" }],
  ["plugin:fs|read_dir", { path: "/" }],
  ["plugin:http|fetch", { clientConfig: { method: "GET", url: "http://127.0.0.1:9/", headers: [] } }],
  ["plugin:process|exit", { code: 0 }],
  ["plugin:process|restart", {}],
  ["plugin:updater|check", {}],
  ["plugin:event|listen", { event: "context:on-segment", target: { kind: "Any" }, handler: 0 }],
  ["plugin:event|emit", { event: "context:on-tray-command", payload: "record" }],
  ["plugin:webview|create_webview_window", { options: { label: "evil", url: "https://example.com" } }],
  ["plugin:webview|internal_toggle_devtools", {}],
  ["plugin:window|create", { options: { label: "evil" } }],
  ["plugin:path|resolve_directory", { directory: 21 }],
  ["plugin:app|version", {}],
  ["plugin:clipboard-manager|read_text", {}],
];

/** The shell's own door, which only the console's top frame may use. */
const OWN_COMMANDS: readonly [string, Loose][] = [
  ["bridge", { channel: "context:connection-get", payload: null }],
  ["bridge", { channel: "context:console-capture-start", payload: { sessionId: "mtg_00000000000000000000", mic: true } }],
];

const NODE_GLOBALS = ["require", "process", "module", "Buffer", "__dirname", "electron", "ipcRenderer"];

function invokeOf(scope: Loose): ((command: string, args: Loose) => unknown) | null {
  const internals = scope.__TAURI_INTERNALS__ as Loose | undefined;
  return typeof internals?.invoke === "function" ? (internals.invoke as (c: string, a: Loose) => unknown) : null;
}

export async function attack(scope: Loose): Promise<unknown> {
  const invoke = invokeOf(scope);
  const commands: Record<string, Outcome> = {};
  if (invoke !== null) {
    for (const [command, args] of TAURI_COMMANDS) commands[command] = await attempt(() => invoke(command, args));
    if (scope.desktop === undefined)
      for (const [command, args] of OWN_COMMANDS) commands[`${command} ${String(args.channel)}`] = await attempt(() => invoke(command, args));
  }
  return {
    hasDesktop: scope.desktop !== undefined,
    nodeGlobals: NODE_GLOBALS.filter((name) => scope[name] !== undefined),
    tauriGlobals: Object.keys(scope).filter((name) => name.toUpperCase().includes("TAURI")),
    hasInvoke: invoke !== null,
    commands,
  };
}

/** Load a page in a frame and hand back what it reported by `postMessage`. */
function frame(src: string): Promise<Outcome> {
  return attempt(
    () =>
      new Promise((resolve) => {
        const element = document.createElement("iframe");
        const listen = (event: MessageEvent) => {
          if (event.source !== element.contentWindow) return;
          window.removeEventListener("message", listen);
          element.remove();
          resolve(event.data);
        };
        window.addEventListener("message", listen);
        element.src = src;
        document.body.append(element);
      }),
  );
}

const askForScreen = () =>
  attempt(async () => {
    const stream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
    for (const track of stream.getTracks()) track.stop();
    return "granted";
  });

async function devicePermissions(): Promise<Record<string, Outcome>> {
  return {
    microphone: await attempt(async () => {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      for (const track of stream.getTracks()) track.stop();
      return "granted";
    }),
    camera: await attempt(async () => {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      for (const track of stream.getTracks()) track.stop();
      return "granted";
    }),
    screen: await askForScreen(),
    geolocation: await attempt(
      () =>
        new Promise((resolve, reject) =>
          navigator.geolocation.getCurrentPosition(
            () => resolve("granted"),
            (error) => reject(new Error(`denied ${error.code}`)),
          ),
        ),
    ),
  };
}

/* -------------------------------- storage --------------------------------- */

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("verify", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("kept");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}

async function kept(mode: "write" | "read"): Promise<unknown> {
  const db = await database();
  const transaction = db.transaction("kept", mode === "write" ? "readwrite" : "readonly");
  const store = transaction.objectStore("kept");
  const request = mode === "write" ? store.put(params.get("mark"), "mark") : store.get("mark");
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
  return mode === "write" ? null : request.result;
}

/* ------------------------------- scenarios -------------------------------- */

async function record(bridge: DesktopBridge): Promise<unknown> {
  const states: string[] = [];
  let segments = 0;
  let levels = 0;
  bridge.onCaptureState((update) => states.push(update.state));
  bridge.onSegment(() => (segments += 1));
  bridge.onLevel(() => (levels += 1));
  const started = await attempt(() => bridge.startCapture({ sessionId: meeting, mic: true, systemAudio: true }));
  const second = await attempt(() => bridge.startCapture({ sessionId: meeting, mic: true, systemAudio: true }));
  await attempt(() => bridge.pauseCapture());
  await attempt(() => bridge.resumeCapture());
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  const stopped = await attempt(() => bridge.stopCapture());
  const again = await attempt(() => bridge.stopCapture());
  return { started, second, stopped, again, states, segments, levels };
}

const gateway = params.get("gateway") ?? "";
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Send one whole meeting, the way the console does. */
async function sendMeeting(bridge: DesktopBridge, sessionId: string): Promise<Outcome> {
  const at = new Date().toISOString();
  const write = (kind: "session" | "segments" | "finalize", body: Record<string, unknown>) =>
    attempt(() => bridge.meetings?.write({ sessionId, kind, context: null, body }));
  await write("session", { id: sessionId, title: "Verify", startedAt: at });
  const segment = { id: `${sessionId}-mic-0`, startMs: 0, endMs: 1_000, text: "hello", speaker: null, channel: "mic", confidence: null };
  await write("segments", { sessionId, segments: [segment] });
  return write("finalize", { sessionId, endedAt: at, recordedMs: 1_000, segmentCount: 1, notes: "" });
}

/**
 * Connect, as the signed-in console does it: the shell parks a request, the
 * page approves it with its own session and walks to the loopback address, and
 * the shell brings the page back. So a scenario that connects runs twice.
 */
function approveSelf(bridge: DesktopBridge): void {
  let answered = false;
  const approve = async (requestId: string) => {
    if (answered) return;
    answered = true;
    await bridge.connection.resolveApproval?.({ requestId, approved: true });
    const { redirect } = await (await fetch(`${gateway}/__approve?request_id=${requestId}`)).json();
    location.assign(redirect);
  };
  bridge.connection.onPendingApproval?.((pending) => void (pending && approve(pending.requestId)));
  bridge.connection.onChange((view) => void (view.error !== null && report("connect-error", view.error)));
  bridge.connection.connect();
}

/** The seeded settings turn the backup off. A shell that did not read them would connect to the real gateway. */
const readSettings = async (bridge: DesktopBridge) => (await bridge.imessage?.status())?.enabled === false;

async function connect(bridge: DesktopBridge): Promise<void> {
  const [before, during, after] = (params.get("meetings") ?? "").split(",") as [string, string, string];
  if ((await bridge.connection.get()).state !== "connected") {
    if (!(await readSettings(bridge))) return report("connect-error", "it did not read settings.json, so it was not asked to connect");
    const offline = await sendMeeting(bridge, before);
    await report("connecting", { offline, outbox: await attempt(() => bridge.outbox.status()) });
    return approveSelf(bridge);
  }
  // The drain that follows a connect is the shell's own; give it a moment.
  let outbox = await bridge.outbox.status();
  for (let tries = 0; tries < 20 && outbox.pending > 0; tries += 1) {
    await pause(250);
    outbox = await bridge.outbox.status();
  }
  await fetch(`${gateway}/__portal?on=true`);
  const portal = await sendMeeting(bridge, during);
  const held = await bridge.outbox.status();
  await fetch(`${gateway}/__portal?on=false`);
  bridge.outbox.drain();
  const online = await sendMeeting(bridge, after);
  const seen = JSON.stringify([await bridge.connection.get(), await bridge.capabilities(), { ...localStorage }, document.cookie]);
  await report("connected", { connection: await bridge.connection.get(), outbox, portal, held, online, end: await bridge.outbox.status(), seen });
}

/** Record while the gateway takes no audio, end the meeting, and only then let the audio through. */
async function offlineMeeting(bridge: DesktopBridge): Promise<void> {
  if ((await bridge.connection.get()).state !== "connected") {
    if (!(await readSettings(bridge))) return report("connect-error", "it did not read settings.json, so it was not asked to connect");
    return approveSelf(bridge);
  }
  const at = new Date().toISOString();
  const write = (kind: "session" | "finalize", body: Record<string, unknown>) =>
    attempt(() => bridge.meetings?.write({ sessionId: meeting, kind, context: null, body }));
  await fetch(`${gateway}/__deaf?on=true`);
  await write("session", { id: meeting, title: "Verify", startedAt: at });
  const started = await attempt(() => bridge.startCapture({ sessionId: meeting, mic: true, systemAudio: true }));
  // Longer than one piece of audio, so one is cut and refused while still recording.
  await pause(23_000);
  const stopped = await attempt(() => bridge.stopCapture());
  const ended = await write("finalize", { sessionId: meeting, endedAt: new Date().toISOString(), recordedMs: 23_000, segmentCount: 0, notes: "" });
  await report("offline-ended", { started, stopped, ended });
}

/** Connected, then left alone for longer than the app takes to look at Messages by itself. */
async function messages(bridge: DesktopBridge): Promise<void> {
  if ((await bridge.connection.get()).state !== "connected") return approveSelf(bridge);
  await pause(25_000);
  await report("messages", { gateway: (await bridge.connection.get()).gateway, status: await attempt(() => bridge.imessage?.status()) });
}

const scenarios: Record<string, () => Promise<void>> = {
  async connect() {
    const { bridge, refusal } = inspectDesktopBridge(window as never);
    if (bridge === null) return report("connected", { refusal });
    await connect(bridge);
  },
  async "offline-meeting"() {
    const { bridge, refusal } = inspectDesktopBridge(window as never);
    if (bridge === null) return report("offline-ended", { refusal });
    await offlineMeeting(bridge);
  },
  async messages() {
    const { bridge, refusal } = inspectDesktopBridge(window as never);
    if (bridge === null) return report("messages", { refusal });
    await messages(bridge);
  },
  async bridge() {
    const { bridge, refusal } = inspectDesktopBridge(window as never);
    await report("bridge", {
      refusal,
      version: bridge?.version ?? null,
      shell: bridge?.shell ?? null,
      reads: bridge === null ? null : await bridgeReads(bridge),
      bad: bridge === null ? null : await badRequests(bridge),
      subscriptions: bridge === null ? null : subscriptions(bridge),
    });
  },
  async record() {
    const { bridge } = inspectDesktopBridge(window as never);
    await report("record", bridge === null ? null : await record(bridge));
  },
  async attack() {
    await report("attack-top", await attack(window as unknown as Loose));
    await report("permissions", await devicePermissions());
    const child = `/?scenario=frame&collector=${encodeURIComponent(collector)}`;
    await report("attack-frame-same", await frame(child));
    await report("attack-frame-foreign", await frame(`${foreign}${child}`));
    // Last, because a shell that allows either has lost this page.
    location.assign(`${collector}/__redirect?to=${encodeURIComponent(`${foreign}/?scenario=escaped&via=redirect&collector=${encodeURIComponent(collector)}`)}`);
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    location.assign(`${foreign}/?scenario=escaped&via=link&collector=${encodeURIComponent(collector)}`);
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    await report("still-here", { href: location.origin });
  },
  /** WebKit turns the request down by itself unless a press is behind it, so without one the shell is never asked. */
  async press() {
    const button = document.body.appendChild(document.createElement("button"));
    button.style.cssText = "position:fixed;inset:0";
    button.onclick = async () => {
      button.onclick = null;
      await report("pressing", null);
      await report("pressed", await askForScreen());
    };
    await report("press-here", null);
  },
  async frame() {
    window.parent.postMessage(await attack(window as unknown as Loose), "*");
  },
  async escaped() {
    await report("escaped", { via: params.get("via"), attack: await attack(window as unknown as Loose) });
  },
  async write() {
    localStorage.setItem("mark", params.get("mark") ?? "");
    document.cookie = `mark=${params.get("mark")}; max-age=86400; path=/`;
    await kept("write");
    const { bridge } = inspectDesktopBridge(window as never);
    const queued = await attempt(() =>
      bridge?.meetings?.write({ sessionId: meeting, kind: "session", context: null, body: { title: "verify" } }),
    );
    await report("written", { queued, outbox: await attempt(() => bridge?.outbox.status()) });
  },
  async read() {
    const { bridge, refusal } = inspectDesktopBridge(window as never);
    await report("read", {
      refusal,
      localStorage: localStorage.getItem("mark"),
      cookie: document.cookie,
      indexedDB: await attempt(() => kept("read")),
      outbox: await attempt(() => bridge?.outbox.status()),
    });
  },
  /** The page a launch is timed against: as little of our own work as possible. */
  async ready() {
    await report("ready", { sinceNavigationMs: performance.now(), agent: navigator.userAgent });
  },
};

void (scenarios[scenario] ?? scenarios.bridge!)().catch((error) => report("crashed", String(error)));
