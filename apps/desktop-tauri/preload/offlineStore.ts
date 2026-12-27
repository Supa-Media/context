/**
 * `window.desktop.offlineStore`, over one channel. Rust reads the names on the
 * other end in `crates/offline-store/src/call.rs`.
 */

import type { OfflineStoreBridge } from "../../../packages/desktop-bridge/src/index.ts";

type Send = (call: Record<string, unknown>) => Promise<unknown>;

export function offlineStoreOver(send: Send): Readonly<OfflineStoreBridge> {
  const call = async <T>(name: keyof OfflineStoreBridge, args: Record<string, unknown> = {}): Promise<T> => {
    const reply = (await send({ call: name, ...args })) as { ok?: unknown; value?: T; message?: string };
    if (reply?.ok !== true) throw new Error(reply?.message ?? "This computer's storage did not answer.");
    return reply.value as T;
  };
  return Object.freeze<OfflineStoreBridge>({
    unsentRows: () => call("unsentRows"),
    setUnsent: (key, value, at) => call("setUnsent", { key, value, at }),
    forgetUnsent: (key) => call("forgetUnsent", { key }),
    readIndex: (scope, workspaceId) => call("readIndex", { scope, workspaceId }),
    writeIndex: (scope, workspaceId, json) => call("writeIndex", { scope, workspaceId, json }),
    applyIndex: (scope, workspaceId, put, remove, meta) =>
      call("applyIndex", { scope, workspaceId, put, remove, meta }),
    readBody: (scope, workspaceId, slot, path) => call("readBody", { scope, workspaceId, slot, path }),
    writeBody: (scope, workspaceId, slot, path, text) => call("writeBody", { scope, workspaceId, slot, path, text }),
    readNote: (scope, workspaceId, path) => call("readNote", { scope, workspaceId, path }),
    removeBody: (scope, workspaceId, slot, path) => call("removeBody", { scope, workspaceId, slot, path }),
    roots: () => call("roots"),
    forgetWorkspace: (workspaceId) => call("forgetWorkspace", { workspaceId }),
    clearAll: () => call("clearAll"),
    forgetPicture: () => call("forgetPicture"),
  });
}
