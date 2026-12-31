/**
 * `window.desktop`, in a shell with no isolated preload.
 *
 * The bridge itself is the Electron app's `core/shell/bridge.ts`, unchanged: the
 * same members, the same normalisers, the same sentences. What is here is the
 * `ipcRenderer` it is given, over Tauri's one command.
 *
 * This runs in the page's own world, before the page's first script and in the
 * top frame only. Nothing here is a guard against the page: the page could call
 * the command itself. Rust checks who is asking and what is asked, every time.
 *
 * Rust puts `__CONTEXT_SHELL__` in front of this file, as a constant inside the
 * same function, so nothing is left on `window` for a page to edit.
 */

import { BRIDGE_CHANNELS, type SpellingCheck } from "../../../packages/desktop-bridge/src/index.ts";
import { installDesktopBridge, type PreloadIpc } from "../../desktop/src/core/shell/bridge.ts";
import { startWindowDrag } from "./drag.ts";
import { offlineStoreOver } from "./offlineStore.ts";

declare const __CONTEXT_SHELL__: {
  /** The console's origin, and the origin of its saved copy. */
  origins: string[];
  /** The page that says there is no saved copy. It gets no bridge. */
  failurePath: string;
  shell: { app: string; version: string; platform: string };
  /** Whether this computer's store opened. */
  offlineStore: boolean;
  /** Whether this build can keep workspaces on this computer. */
  localWorkspaces: boolean;
};

interface TauriInternals {
  invoke(command: string, args: Record<string, unknown>): Promise<unknown>;
  transformCallback(handler: (message: { index: number; message?: unknown; end?: true }) => void): number;
}

type Listener = (event: unknown, payload: unknown) => void;

/** In no contract: how this file asks Rust, and never a member of the bridge. */
const SHELL_CHANNELS = {
  spelling: "context:spelling-check",
  dictate: "context:dictate",
  recordingQueue: "context:recording-queue",
  offlineStore: "context:offline-store",
  hostLocalWorkspace: "context:host-local-workspace",
  localNotes: "context:local-notes",
  moveWorkspace: "context:move-workspace",
  stayAwake: "context:stay-awake",
} as const;

function install(): void {
  const { origins, failurePath, shell, offlineStore } = __CONTEXT_SHELL__;
  const origin = globalThis.location?.origin ?? "";
  if (window !== window.top || !origins.includes(origin)) return;
  if (location.pathname === failurePath) return;

  // Captured now, so a page that later replaces a global does not change what
  // the bridge talks to.
  const internals = (window as unknown as { __TAURI_INTERNALS__: TauriInternals }).__TAURI_INTERNALS__;
  const invoke = internals.invoke.bind(internals);

  const listeners = new Map<string, Set<Listener>>();
  let next = 0;
  const waiting = new Map<number, unknown>();
  const deliver = (push: unknown): void => {
    const { channel, payload } = (push ?? {}) as { channel?: unknown; payload?: unknown };
    if (typeof channel !== "string") return;
    for (const listener of [...(listeners.get(channel) ?? [])]) listener(null, payload);
  };
  // Tauri numbers a channel's messages and may hand over a large one late.
  const channelId = internals.transformCallback((raw) => {
    if (raw.end) return;
    waiting.set(raw.index, raw.message);
    while (waiting.has(next)) {
      const push = waiting.get(next);
      waiting.delete(next);
      next += 1;
      deliver(push);
    }
  });
  void invoke("bridge_listen", { pushes: `__CHANNEL__:${channelId}` }).catch(() => undefined);

  const ask = (channel: string, payload?: unknown): Promise<unknown> =>
    invoke("bridge", { channel, payload: payload ?? null });

  const ipc: PreloadIpc = {
    sendSync: (channel) => {
      if (channel === BRIDGE_CHANNELS.origin) return origin;
      if (channel === BRIDGE_CHANNELS.shell) return shell;
      return null;
    },
    invoke: ask,
    on: (channel, listener) => {
      const held = listeners.get(channel) ?? new Set<Listener>();
      held.add(listener);
      listeners.set(channel, held);
    },
    removeListener: (channel, listener) => {
      listeners.get(channel)?.delete(listener);
    },
  };

  const check = async (word: string): Promise<SpellingCheck> => {
    const none: SpellingCheck = { misspelled: false, suggestions: [] };
    try {
      const reply = (await ask(SHELL_CHANNELS.spelling, { word })) as { ok?: unknown; value?: SpellingCheck };
      return reply.ok === true && reply.value ? reply.value : none;
    } catch {
      return none;
    }
  };

  installDesktopBridge(
    {
      exposeInMainWorld: (key, value) => {
        /*
          Electron's checker answers at once, in the preload. This one is the
          system's and is across a process, so the member is replaced with one
          that waits. The contract already has it return a promise.
        */
        const bridge = Object.freeze({
          ...(value as object),
          spelling: Object.freeze({ check }),
          ...(__CONTEXT_SHELL__.localWorkspaces ? {
            localNotes: (workspaceId: string, command: Record<string, unknown>) =>
              ask(SHELL_CHANNELS.localNotes, { workspaceId, command }),
            moveWorkspace: (workspaceId: string, request: { action: string; to?: string; approval?: string }) => {
              const { action, to, approval } = request;
              return ask(SHELL_CHANNELS.moveWorkspace, { workspaceId, action, ...(to ? { to } : {}), ...(approval ? { approval } : {}) });
            },
            hostLocalWorkspace: async (workspaceId: string, approval: string) => {
              await ask(SHELL_CHANNELS.hostLocalWorkspace, { workspaceId, approval });
            },
            stayAwake: async (on?: boolean) => {
              const reply = await ask(SHELL_CHANNELS.stayAwake, on === undefined ? {} : { on }) as { on: boolean };
              return reply.on;
            },
          } : {}),
          ...(shell.platform === "macos" ? {
            recordingPreview: (id: string) => ask("context:recording-queue", { id, action: "preview" })
              .then(reply => (reply as { value?: unknown }).value),
            meetingPanel: (state: object) => ask("context:meeting-panel", state),
            dictate: async (id: string, action: string) => {
              const reply = await ask(SHELL_CHANNELS.dictate, { id, action }) as { ok: boolean; value?: string };
              if (!reply.ok || !reply.value) throw Error("Dictation unavailable");
              return reply.value;
            },
          } : {}),
          recordingQueue: async (id: string, action: string, chunk?: string) => {
            const reply = await ask(SHELL_CHANNELS.recordingQueue, { id, action, chunk }) as {
              ok: boolean; value?: unknown; message?: string;
            };
            if (!reply.ok) throw Error(reply.message ?? "Recording recovery unavailable");
            return reply.value;
          },
          ...(offlineStore ? { offlineStore: offlineStoreOver((call) => ask(SHELL_CHANNELS.offlineStore, call)) } : {}),
        });
        Object.defineProperty(window, key, { value: bridge, enumerable: true });
      },
    },
    ipc,
    { origin, isTopFrame: true },
  );

  if (shell.platform === "macos") startWindowDrag(window, (doubled) => void invoke("window_drag", { doubled }));
}

install();
