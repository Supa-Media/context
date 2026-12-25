/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import type { MessagesBackupView, MessagesLiveView } from "@context/desktop-bridge";
import { fakeDesktopBridge, type FakeDesktopBridge } from "@context/desktop-bridge/fake";

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));

// Every action the page runs, by the arguments it was given (Delete the backup's is the one that matters).
const actionCalls: unknown[] = [];
let mockReads: { at: number; who: string; how: string }[] = [];

jest.mock("convex/react", () => ({
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
  useConvex: () => ({}),
  // The read history answers from `mockReads`; every other action is recorded.
  useAction: (ref: unknown) => async (args: unknown) =>
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require("convex/server") as typeof import("convex/server")).getFunctionName(ref as never).endsWith("recentReads")
      ? mockReads
      : void actionCalls.push(args),
  useQuery: () => undefined,
  useMutation: () => async () => undefined,
}));

/* eslint-disable @typescript-eslint/no-require-imports */
const { MessagesPanel } =
  require("../../features/console/settings/panels/MessagesPanel") as typeof import("../../features/console/settings/panels/MessagesPanel");
const { MessagesBackupCard } =
  require("../../features/messagesBackup/MessagesBackupCard") as typeof import("../../features/messagesBackup/MessagesBackupCard");
/* eslint-enable @typescript-eslint/no-require-imports */

import { has, installShell, mount, resetDesktop, teardownDesktop } from "./fixtures";

/**
 * Settings › Messages and the first-run card, over the package's fake shell
 * (boards 1 and 2 of the Messages backup, approved by the owner 2026-10-26).
 *
 * Sabotage record, as temporary edits:
 *
 *   the switch calling setEnabled with the value it already has           1
 *   the card's Turn off doing nothing                                       1
 *   the videos switch sending the pictures switch                           1
 *   Download offered off the Mac app                                        1
 *   Download not saying what it saved                                       1
 *   Delete the backup deleting on the first press                           1
 *   Delete the backup not turning this Mac's backup off first               1
 *   the read history not drawn in Who reads them                            1
 *   (the phase and outdated rows are in `messagesBackupView.test.ts`)
 */

const VIEW: MessagesBackupView = {
  phase: "copying",
  copiedRows: 10,
  totalRows: 40,
  reachedBack: Date.parse("2024-03-14T10:00:00Z"),
  problem: null,
  account: "+1 ••• 4410",
  machine: "MacBook Pro",
  files: { pictures: true, videos: false, bytes: 1_400_000_000 },
};

function shellWith(view: Partial<MessagesBackupView> | null, enabled = true): FakeDesktopBridge {
  return fakeDesktopBridge({
    imessage: {
      enabled,
      permission: view?.phase === "needs_permission" ? "denied" : "granted",
      lastSyncedAt: null,
      lastError: null,
      ...(view === null ? {} : { backup: { ...VIEW, ...view } }),
    },
  });
}

/** The Mac app that copies nothing. */
function liveShell(view: Partial<MessagesLiveView>): FakeDesktopBridge {
  const live: MessagesLiveView = { phase: "online", account: "+1 ••• 4410", machine: "MacBook Pro", ...view };
  return fakeDesktopBridge({ imessage: { enabled: true, permission: "granted", lastSyncedAt: null, lastError: null, live } });
}

async function settle() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function press(root: ParentNode, testId: string) {
  const target = root.querySelector(`[data-testid="${testId}"]`);
  act(() => {
    target?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

beforeEach(() => {
  resetDesktop();
});

afterEach(() => {
  teardownDesktop();
});

describe("Settings › Messages", () => {
  test("names whose texts and which Mac, and how far the copy has got", async () => {
    installShell(shellWith({}));
    const mounted = mount(createElement(MessagesPanel, { owned: true }));
    await settle();

    expect(mounted.container.textContent).toContain("Texts for +1 ••• 4410 · MacBook Pro");
    expect(mounted.container.textContent).toContain("Copying, newest first");
    expect(mounted.container.textContent).toContain("10 of 40 messages · back to March 2024 so far");
    mounted.unmount();
  });

  test("the switch turns the backup off on the Mac", async () => {
    const shell = shellWith({});
    installShell(shell);
    const mounted = mount(createElement(MessagesPanel, { owned: true }));
    await settle();

    press(mounted.container, "messages-switch");
    await settle();
    expect(shell.imessageSetEnabledCalls).toEqual([false]);
    expect(mounted.container.textContent).toContain("What's already copied stays");
    mounted.unmount();
    expect(shell.listenerCount()).toBe(0);
  });

  test("what's copied: pictures on with the space they take, videos off, each its own switch", async () => {
    const shell = shellWith({});
    installShell(shell);
    const mounted = mount(createElement(MessagesPanel, { owned: true }));
    await settle();

    expect(mounted.container.textContent).toContain("Pictures and documents");
    expect(mounted.container.textContent).toContain("Up to 25 MB each · 1.4 GB so far");
    expect(mounted.container.textContent).toContain("Off. Videos take most of the space.");
    press(mounted.container, "messages-videos-switch");
    await settle();
    expect(shell.calls).toContain(`imessage.setFiles:${JSON.stringify({ videos: true })}`);
    expect(mounted.container.textContent).not.toContain("Videos take most of the space.");
    mounted.unmount();
  });

  test("a Mac app that copies no files asks for an update, and offers no file switches", async () => {
    installShell(shellWith({ files: undefined }));
    const mounted = mount(createElement(MessagesPanel, { owned: true }));
    await settle();

    expect(has(mounted.container, "messages-files-outdated")).toBe(true);
    expect(has(mounted.container, "messages-videos-switch")).toBe(false);
    expect(has(mounted.container, "messages-switch")).toBe(true);
    mounted.unmount();
  });

  test("waiting for Full Disk Access offers the pane that grants it", async () => {
    const shell = shellWith({ phase: "needs_permission" });
    installShell(shell);
    const mounted = mount(createElement(MessagesPanel, { owned: true }));
    await settle();

    expect(mounted.container.textContent).toContain("Waiting for Full Disk Access");
    press(mounted.container, "messages-open-settings");
    await settle();
    expect(shell.imessageFullDiskAccessRequests).toBe(1);
    mounted.unmount();
  });

  test("an unconnected Mac says that is why nothing is copied, with the way out", async () => {
    installShell(shellWith({ phase: "not_connected" }));
    const mounted = mount(createElement(MessagesPanel, { owned: true }));
    await settle();

    expect(mounted.container.textContent).toContain("Nothing is copied until it is.");
    expect(has(mounted.container, "this-machine-connect")).toBe(true);
    mounted.unmount();
  });

  test("a Mac app from before the backup is asked to update, and offered no switch", async () => {
    installShell(shellWith(null));
    const mounted = mount(createElement(MessagesPanel, { owned: true }));
    await settle();

    expect(has(mounted.container, "messages-outdated")).toBe(true);
    expect(has(mounted.container, "messages-switch")).toBe(false);
    mounted.unmount();
  });

  test("a Mac app that reads live: its switch, that nothing is copied, and none of the backup's rows", async () => {
    const shell = liveShell({});
    installShell(shell);
    const mounted = mount(createElement(MessagesPanel, { owned: true, workspaceId: "ws_1" }));
    await settle();

    expect(mounted.container.textContent).toContain("Texts for +1 ••• 4410 · MacBook Pro");
    expect(mounted.container.textContent).toContain("Nothing is copied.");
    for (const row of ["messages-outdated", "messages-progress", "messages-pictures-switch", "messages-download-detail"]) {
      expect(has(mounted.container, row)).toBe(false);
    }
    // A backup an earlier app made can still be seen and deleted.
    expect(has(mounted.container, "messages-delete")).toBe(true);
    press(mounted.container, "messages-delete");
    await settle();
    expect(mounted.container.textContent).toContain("an earlier Mac app copied");
    expect(mounted.container.textContent).not.toContain("this Mac stops backing up");
    press(mounted.container, "messages-switch");
    await settle();
    expect(shell.imessageSetEnabledCalls).toEqual([false]);
    expect(mounted.container.textContent).toContain("Your AIs can't read the texts on this Mac.");
    mounted.unmount();
  });

  test("a Mac app that reads live and may not yet says what is in the way", async () => {
    const shell = liveShell({ phase: "needs_permission" });
    installShell(shell);
    let mounted = mount(createElement(MessagesPanel, { owned: true }));
    await settle();
    press(mounted.container, "messages-open-settings");
    await settle();
    expect(shell.imessageFullDiskAccessRequests).toBe(1);
    mounted.unmount();

    installShell(liveShell({ phase: "not_connected" }));
    mounted = mount(createElement(MessagesPanel, { owned: true }));
    await settle();
    expect(has(mounted.container, "this-machine-connect")).toBe(true);
    mounted.unmount();

    installShell(liveShell({ phase: "not_allowed" }));
    mounted = mount(createElement(MessagesPanel, { owned: true }));
    await settle();
    expect(mounted.container.textContent).toContain("Open your own workspace. In Settings › Meetings, disconnect this Mac");
    mounted.unmount();
  });

  test("in a browser, the page says where the backup is turned on", async () => {
    const mounted = mount(createElement(MessagesPanel, { owned: true }));
    await settle();

    expect(has(mounted.container, "messages-not-on-mac")).toBe(true);
    // Your copy: the folder with the pictures is the Mac app's to write; here, the way to the texts.
    expect(has(mounted.container, "messages-download")).toBe(false);
    expect(mounted.container.textContent).toContain("Turn it on in the Mac app");
    mounted.unmount();
  });

  test("your copy: Download messages saves into Downloads on the Mac, and says what it saved", async () => {
    const shell = shellWith({});
    installShell(shell);
    const mounted = mount(createElement(MessagesPanel, { owned: true }));
    await settle();

    expect(mounted.container.textContent).toContain("Your copy");
    expect(mounted.container.textContent).toContain("To your Downloads folder");
    press(mounted.container, "messages-download");
    await settle();
    expect(shell.calls).toContain("imessage.download");
    expect(mounted.container.textContent).toContain("Saved 2 conversations and 3 pictures to Downloads.");
    mounted.unmount();
  });

  test("Delete the backup asks twice, turns this Mac's backup off first, then deletes", async () => {
    actionCalls.length = 0;
    const shell = shellWith({});
    installShell(shell);
    const mounted = mount(createElement(MessagesPanel, { owned: true, workspaceId: "ws_mine" }));
    await settle();

    press(mounted.container, "messages-delete");
    await settle();
    expect(actionCalls).toEqual([]);
    expect(mounted.container.textContent).toContain("for good, and this Mac stops backing up.");
    press(mounted.container, "messages-delete-keep");
    await settle();
    expect(has(mounted.container, "messages-delete-confirm")).toBe(false);

    press(mounted.container, "messages-delete");
    await settle();
    press(mounted.container, "messages-delete-confirm");
    await settle();
    expect(shell.calls).toContain("imessage.forget");
    expect(actionCalls).toEqual([{ workspaceId: "ws_mine" }]);
    expect(mounted.container.textContent).toContain("Deleted. What was copied is being erased now.");
    mounted.unmount();
  });

  test("off the Mac app, the second ask says a Mac still backing up goes on copying", async () => {
    actionCalls.length = 0;
    const mounted = mount(createElement(MessagesPanel, { owned: true, workspaceId: "ws_mine" }));
    await settle();

    press(mounted.container, "messages-delete");
    await settle();
    expect(mounted.container.textContent).toContain("turn it off there first");
    press(mounted.container, "messages-delete-confirm");
    await settle();
    expect(actionCalls).toEqual([{ workspaceId: "ws_mine" }]);
    mounted.unmount();
  });

  test("who reads them: the newest reads, by name and kind, never what was read", async () => {
    mockReads = [
      { at: Date.now() - 2 * 3_600_000, who: "Claude", how: "searched" },
      { at: Date.now() - 3 * 86_400_000, who: "You", how: "downloaded" },
    ];
    const mounted = mount(createElement(MessagesPanel, { owned: true, workspaceId: "ws_mine" }));
    await settle();
    press(mounted.container, "messages-readers");
    await settle();
    expect(mounted.container.textContent).toContain("Never Tex in a group chat.");
    const lines = [...mounted.container.querySelectorAll('[data-testid="messages-read"]')].map((line) => line.textContent);
    expect(lines).toEqual(["Claude searched your texts \u00b7 2 hours ago", "You downloaded the backup \u00b7 3 days ago"]);
    mounted.unmount();
    mockReads = [];
    const none = mount(createElement(MessagesPanel, { owned: true, workspaceId: "ws_mine" }));
    await settle();
    press(none.container, "messages-readers");
    await settle();
    expect(has(none.container, "messages-reads-none")).toBe(true);
    none.unmount();
  });

  test("an account with no workspace of its own has nowhere to keep texts", async () => {
    installShell(shellWith({}));
    const mounted = mount(createElement(MessagesPanel, { owned: false }));
    await settle();

    expect(has(mounted.container, "messages-no-workspace")).toBe(true);
    expect(has(mounted.container, "messages-switch")).toBe(false);
    mounted.unmount();
  });
});

describe("the first-run card", () => {
  test("is up while the backup is on and waiting, with the two steps and Turn off", async () => {
    const shell = shellWith({ phase: "needs_permission" });
    installShell(shell);
    const mounted = mount(createElement(MessagesBackupCard));
    await settle();

    expect(has(document.body, "messages-backup-card")).toBe(true);
    expect(document.body.textContent).toContain("Copying texts for +1 ••• 4410 on MacBook Pro");
    expect(document.body.textContent).toContain("Privacy & Security › Full Disk Access");

    press(document.body, "messages-backup-card-open");
    await settle();
    expect(shell.imessageFullDiskAccessRequests).toBe(1);

    press(document.body, "messages-backup-card-off");
    await settle();
    expect(shell.imessageSetEnabledCalls).toEqual([false]);
    expect(has(document.body, "messages-backup-card")).toBe(false);
    mounted.unmount();
  });

  test("on a Mac app that reads live, says that nothing is copied", async () => {
    installShell(liveShell({ phase: "needs_permission" }));
    const mounted = mount(createElement(MessagesBackupCard));
    await settle();
    expect(document.body.textContent).toContain("Texts for +1 ••• 4410 on MacBook Pro");
    expect(document.body.textContent).toContain("Nothing is copied, and only you can ask.");
    expect(document.body.textContent).not.toContain("Copying");
    mounted.unmount();
  });

  test("goes for good once the permission lands", async () => {
    const shell = shellWith({ phase: "needs_permission" });
    installShell(shell);
    const mounted = mount(createElement(MessagesBackupCard));
    await settle();
    expect(has(document.body, "messages-backup-card")).toBe(true);

    await act(async () => {
      shell.emitImessage({ enabled: true, permission: "granted", lastSyncedAt: null, lastError: null, backup: VIEW });
      await Promise.resolve();
    });
    expect(has(document.body, "messages-backup-card")).toBe(false);
    mounted.unmount();
  });

  test("is never up while copying, when off, or on a Mac app from before the backup", async () => {
    for (const shell of [shellWith({}), shellWith({ phase: "needs_permission" }, false), shellWith(null)]) {
      resetDesktop();
      installShell(shell);
      const mounted = mount(createElement(MessagesBackupCard));
      await settle();
      expect(has(document.body, "messages-backup-card")).toBe(false);
      mounted.unmount();
    }
  });
});

describe("Send texts", () => {
  const sendingShell = (sending?: { enabled: boolean; automation: "granted" | "denied" | "unknown" }) =>
    fakeDesktopBridge({ imessage: { enabled: false, permission: "granted", lastSyncedAt: null, lastError: null, backup: VIEW, ...(sending ? { sending } : {}) } });
  const open = async (fake: FakeDesktopBridge) => {
    installShell(fake);
    const root = mount(createElement(MessagesPanel, { owned: true, workspaceId: "ws" })).container;
    await settle();
    return root;
  };

  test("a Mac app that can't text offers no switch", async () => {
    expect(has(await open(sendingShell()), "messages-sending-switch")).toBe(false);
  });

  test("it is off until pressed, and says each text needs a yes", async () => {
    const fake = sendingShell({ enabled: false, automation: "unknown" });
    const root = await open(fake);
    expect(root.querySelector('[data-testid="messages-sending-detail"]')?.textContent).toBe("Only ones you say yes to, while this Mac is on");
    press(root, "messages-sending-switch");
    await settle();
    expect(fake.calls).toContain("imessage.setSending:true");
  });

  test("when macOS refused, the row says where to allow it", async () => {
    const root = await open(sendingShell({ enabled: false, automation: "denied" }));
    expect(root.querySelector('[data-testid="messages-sending-detail"]')?.textContent).toMatch(/Automation/);
  });
});
