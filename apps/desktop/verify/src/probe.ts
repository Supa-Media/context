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

const params = new URLSearchParams(location.search);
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
    screen: await attempt(async () => {
      const stream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
      for (const track of stream.getTracks()) track.stop();
      return "granted";
    }),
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

const scenarios: Record<string, () => Promise<void>> = {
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
