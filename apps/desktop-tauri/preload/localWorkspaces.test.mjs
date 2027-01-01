import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { getDesktopBridge } from "../../../packages/desktop-bridge/src/bridge.ts";

const preload = readFileSync(new URL("../app/src/preload.generated.js", import.meta.url), "utf8");

function install({ platform = "macos", localWorkspaces = true, origin = "https://context.lc", reply = "ignored" } = {}) {
  const calls = [];
  const window = {
    addEventListener() {},
    __TAURI_INTERNALS__: {
      transformCallback: () => 1,
      async invoke(command, args) {
        calls.push([command, structuredClone(args)]);
        return reply;
      },
    },
  };
  window.top = window;
  runInNewContext(preload, {
    window,
    location: { origin, pathname: "/console" },
    __CONTEXT_SHELL__: {
      origins: ["https://context.lc"],
      failurePath: "/failure",
      shell: { app: "context-desktop", version: "1.0.0", platform },
      localWorkspaces,
    },
  });
  return { desktop: window.desktop, calls };
}

test("the second window is gone, and the bridge has no way to open one", () => {
  const { desktop } = install();
  assert.ok(Object.isFrozen(desktop));
  assert.equal(getDesktopBridge({ desktop }), desktop);
  assert.equal(desktop.openLocalWorkspaces, undefined);
});

test("hosting sends only the stable workspace id and approval to native code", async () => {
  const { desktop, calls } = install();
  calls.length = 0;
  const approval = "ad".repeat(32);
  assert.equal(await desktop.hostLocalWorkspace("ws_alpha", approval, "ignored"), undefined);
  assert.deepEqual(calls, [["bridge", {
    channel: "context:host-local-workspace", payload: { workspaceId: "ws_alpha", approval },
  }]]);
  assert.equal(typeof install({ platform: "linux" }).desktop.hostLocalWorkspace, "function");
  assert.equal(install({ localWorkspaces: false }).desktop.hostLocalWorkspace, undefined);
});

test("local notes send only the workspace id and the command, where the app can keep a workspace", async () => {
  const { desktop, calls } = install();
  calls.length = 0;
  const command = { op: "read", id: "n1" };
  assert.equal(await desktop.localNotes("ws_alpha", command, "ignored"), "ignored");
  assert.deepEqual(calls, [["bridge", { channel: "context:local-notes", payload: { workspaceId: "ws_alpha", command } }]]);
  assert.equal(typeof install({ platform: "linux" }).desktop.localNotes, "function");
  assert.equal(install({ localWorkspaces: false }).desktop.localNotes, undefined);
  assert.equal(install({ origin: "https://example.org" }).desktop, undefined);
});

test("a move sends only the workspace id, the step and the approval, where the app can keep a workspace", async () => {
  const { desktop, calls } = install();
  calls.length = 0;
  const approval = "ad".repeat(32);
  assert.equal(await desktop.moveWorkspace("ws_alpha", { action: "step", to: "mac", approval, serverId: "ignored" }), "ignored");
  await desktop.moveWorkspace("ws_alpha", { action: "cancel" });
  assert.deepEqual(calls.map(([, { channel, payload }]) => [channel, payload]), [
    ["context:move-workspace", { workspaceId: "ws_alpha", action: "step", to: "mac", approval }],
    ["context:move-workspace", { workspaceId: "ws_alpha", action: "cancel" }],
  ]);
  assert.equal(typeof install({ platform: "linux" }).desktop.moveWorkspace, "function");
  assert.equal(install({ localWorkspaces: false }).desktop.moveWorkspace, undefined);
});

test("the switch that keeps the computer awake sends a yes or a no, and is asked with neither", async () => {
  const { desktop, calls } = install({ platform: "linux", reply: { on: true } });
  calls.length = 0;
  assert.equal(await desktop.stayAwake(), true);
  await desktop.stayAwake(false);
  assert.deepEqual(calls.map(([, { payload }]) => payload), [{}, { on: false }]);
  assert.equal(install({ localWorkspaces: false }).desktop.stayAwake, undefined);
});
