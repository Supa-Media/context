/**
 * @jest-environment jsdom
 */
/** File waiting edits by account. */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, type ComponentType, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { memoryMirrorStore, type MirrorStore } from "../features/offline/mirrorStoreCore";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mockMirror: MirrorStore;
jest.mock("../features/offline/mirrorStore", () => ({ openMirrorStore: async () => mockMirror, mirrorSupported: () => true }));
let mockAction: (args: Record<string, unknown>) => Promise<unknown> = async () => ({});
jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server");
  return {
    useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
    useQuery: () => ({ email: "ana@example.com" }),
    useMutation: () => async () => ({}),
    useAction: () => (args: Record<string, unknown>) => mockAction(args),
    useConvex: () => ({ query: async (ref: unknown) => String(getFunctionName(ref)).endsWith(":getWorkspace") ? { slug: "team" } : [{ workspaceId: "wShared", slug: "team" }] }),
  };
});
let mockSignOut = async () => {};
jest.mock("@convex-dev/auth/react", () => ({ useAuthActions: () => ({ signOut: () => mockSignOut() }) }));
jest.mock("expo-router", () => ({ useRouter: () => ({ replace: () => {}, push: () => {} }) }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("../features/observability/client", () => ({ resetObservabilityUser: () => {} }));
let mockGrant: (refresh: unknown) => Promise<{ accessToken: string }>;
jest.mock("../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => (_: unknown, refresh: unknown) => mockGrant(refresh) }));

import { StaffOnly } from "../features/admin/StaffOnly.web";
import { EmailCheckScreen } from "../features/auth/EmailCheckScreen";
import { PhoneCheckScreen } from "../features/auth/PhoneCheckScreen";
import { useSwitchAccount } from "../features/auth/useSwitchAccount";
import { useWriteNote } from "../features/console/files/useWriteNote";
import { accountJoined, currentAccount, setCurrentAccount } from "../features/offline/account";
import { getDraft, getOutbox, putNote, putOutbox } from "../features/offline/cache";
import { forgetSavedCopies } from "../features/offline/forget";
import { emptyOutbox, enqueue, type PendingWrite } from "../features/offline/outbox";
import { gatherCopies, openStore } from "../features/offline/store";
import { useOfflineNotes } from "../features/offline/useOfflineNotes";

const TEAM = "wShared";
const settle = (ms = 20) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));
const has = (words: string) => Object.keys(localStorage).some((key) => localStorage.getItem(key)!.includes(words));
const online = (value: boolean) => {
  Object.defineProperty(window.navigator, "onLine", { value, configurable: true });
  window.dispatchEvent(new Event(value ? "online" : "offline"));
};

let roots: Root[] = [];
function mount(element: ReactElement): { box: HTMLElement; close: () => void } {
  const box = document.createElement("div");
  document.body.appendChild(box);
  const root = createRoot(box);
  roots.push(root);
  act(() => root.render(element));
  return { box, close: () => act(() => root.unmount()) };
}
function hook<T>(use: () => T): { now: () => T; close: () => void } {
  let held: T;
  const Probe = () => ((held = use()), null);
  const { close } = mount(createElement(Probe));
  return { now: () => held, close };
}

beforeEach(() => {
  localStorage.clear();
  mockMirror = memoryMirrorStore();
  mockSignOut = async () => {};
  mockAction = async () => ({});
  online(true);
  setCurrentAccount("ana");
});
afterEach(() => {
  for (const root of roots) act(() => root.unmount());
  roots = [];
  document.body.innerHTML = "";
});

describe("group 1", () => {
  const save = { workspaceId: TEAM, path: "a.md", text: "Ana words", expectedEtag: "v1" } as never;
  const calls: string[] = [];
  beforeEach(() => {
    calls.length = 0;
    mockAction = async () => void calls.push(`${currentAccount()}: control plane`);
    mockGrant = async () => ({ accessToken: "t" });
  });

  test("file waiting edits by account 1", async () => {
    globalThis.fetch = (async () => {
      calls.push(`${currentAccount()}: gateway`);
      setCurrentAccount("bo");
      return ({ ok: false, status: 401, headers: { get: () => null }, json: async () => ({}), text: async () => "{}" });
    }) as never;
    const write = hook(useWriteNote).now();
    await expect(write(save)).rejects.toThrow("another account");
    expect(calls).toEqual(["ana: gateway"]);
  });

  test("file waiting edits by account 2", async () => {
    globalThis.fetch = (async () => void calls.push("gateway")) as never;
    mockGrant = async () => (setCurrentAccount("bo"), { accessToken: "bo's" });
    const write = hook(useWriteNote).now();
    await expect(write(save)).rejects.toThrow("another account");
    expect(calls).toEqual([]);
  });

  test("file waiting edits by account 3", async () => {
    let sent = 0;
    globalThis.fetch = (async () => {
      sent += 1;
      return { ok: false, status: 401, headers: { get: () => null }, json: async () => ({}), text: async () => "{}" };
    }) as never;
    await expect(hook(useWriteNote).now()(save)).rejects.toMatchObject({ data: { code: "NOT_AUTHENTICATED" } });
    expect(sent).toBe(2);
    expect(calls).toEqual([]);
  });
});

describe("group 2", () => {
  let sent: string[];
  const queue = () =>
    hook(() =>
      useOfflineNotes({
        workspaceId: TEAM,
        tier: "team",
        write: async (write: PendingWrite) => (sent.push(`${currentAccount()}: ${write.text}`), { kind: "written", etag: "v2", conflictCheck: "conditional" }) as never,
      }),
    );
  beforeEach(() => void (sent = []));

  test("file waiting edits by account 4", async () => {
    online(false);
    const screen = queue();
    await settle();
    act(() => {
      screen.now().queueSave({ path: "a.md", text: "Ana queued", baseEtag: "v1" });
      screen.now().rememberDraft({ path: "b.md", text: "Ana typing", baseEtag: "v1", savedAt: 1 });
    });
    // At once, inside the wait before either is written down.
    await act(async () => void (await forgetSavedCopies()));
    setCurrentAccount("bo");
    screen.close();
    await settle();
    expect((await getOutbox(openStore(), TEAM)).writes).toEqual([]);
    expect(await getDraft(openStore(), TEAM, "b.md")).toBeNull();

    online(true);
    const bos = queue();
    await settle();
    expect(sent).toEqual([]);
    expect(bos.now().counts.pending).toBe(0);
    bos.close();

    setCurrentAccount("ana");
    expect((await getDraft(openStore(), TEAM, "b.md"))?.text).toBe("Ana typing");
    queue();
    await settle();
    expect(sent).toEqual(["ana: Ana queued"]);
  });

  test("file waiting edits by account 5", async () => {
    online(false);
    const screen = queue();
    await settle();
    act(() => screen.now().queueSave({ path: "a.md", text: "Ana queued", baseEtag: "v1" }));
    setCurrentAccount("bo");
    act(() => online(true));
    await settle(50);
    act(() => screen.now().drain());
    await settle();
    expect(sent).toEqual([]);
  });

  test("file waiting edits by account 6", async () => {
    online(false);
    const screen = queue();
    await settle();
    act(() => screen.now().queueSave({ path: "a.md", text: "Ana queued", baseEtag: "v1" }));
    await settle();
    expect(sent).toEqual([]);
    act(() => online(true));
    await settle(50);
    expect(sent).toEqual(["ana: Ana queued"]);
    expect(screen.now().counts.pending).toBe(0);
    screen.close();
    queue();
    await settle();
    expect(sent).toHaveLength(1);
  });
});

describe("group 3", () => {
  const leave = async () => {
    // With `app.browser-copy` on, the text of notes is on the disk too.
    gatherCopies(true);
    const store = openStore();
    await putNote(store, "team", TEAM, { path: "read.md", text: "words Ana read", etag: "1", visibility: "team", inherited: "team", exception: false, readOnly: false } as never, 1);
    await putOutbox(store, enqueue(emptyOutbox(TEAM), { path: "a.md", text: "words Ana typed", baseEtag: "v1", now: 1 }));
    expect([has("words Ana read"), has("words Ana typed")]).toEqual([true, true]);
  };
  /** What was on the device when the session ended: the copies must be gone before it does. */
  let atSignOut: boolean[] = [];
  beforeEach(async () => {
    atSignOut = [];
    mockSignOut = async () => void atSignOut.push(has("words Ana read"), has("words Ana typed"));
    await leave();
  });
  const press = async (box: HTMLElement, id: string) => {
    const button = box.querySelector(`[data-testid="${id}"]`) as HTMLElement;
    await act(async () => button.click());
    await settle();
  };

  test("file waiting edits by account 7", async () => {
    const leaveTo = hook(useSwitchAccount).now();
    act(() => leaveTo("/"));
    await settle();
    expect(atSignOut).toEqual([false, true]);
  });

  test("file waiting edits by account 8", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    const { box } = mount(createElement(StaffOnly, { runs: "it", testID: "staff", textClass: "t" }));
    await press(box, "staff-only-switch");
    expect(atSignOut).toEqual([false, true]);
  });

  describe("group 4", () => {
    const type = async (box: HTMLElement, id: string, value: string) => {
      const input = box.querySelector(`[data-testid="${id}"]`) as HTMLInputElement;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await settle();
    };
    const joined = async (answer: Record<string, unknown>) => {
      mockAction = async (args) => ("code" in args ? answer : { status: "sent", email: args.email });
      const { box } = mount(createElement(EmailCheckScreen));
      await type(box, "email-check-address", "ana@example.com");
      await press(box, "email-check-send");
      await type(box, "email-check-code", "123456");
      await press(box, "email-check-sign-in");
      expect(atSignOut).toEqual([false, true]);
    };
    // What is on the device under exactly this account, whatever has joined it since.
    const waitingFor = async (account: string) => (accountJoined(account, account), setCurrentAccount(account), (await getOutbox(openStore(), TEAM)).writes.map((write) => write.text));

    test("file waiting edits by account 9", async () => {
      await joined({ status: "moved", account: "anafirst" });
      expect(await waitingFor("anafirst")).toEqual(["words Ana typed"]);
      expect(await waitingFor("ana")).toEqual([]);
    });

    test("file waiting edits by account 10", async () => {
      await joined({ status: "moved" });
      expect(await waitingFor("anafirst")).toEqual([]);
      expect(await waitingFor("ana")).toEqual(["words Ana typed"]);
    });

    test("file waiting edits by account 11", async () => {
      mockAction = async () => ({ status: "joined", account: "anafirst" });
      const { box } = mount(createElement(PhoneCheckScreen as ComponentType<{ initialSentTo?: string }>, { initialSentTo: "+15555550100" }));
      await type(box, "phone-check-code", "123456");
      await press(box, "phone-check-sign-in");
      expect(atSignOut).toEqual([false, true]);
      expect(await waitingFor("anafirst")).toEqual(["words Ana typed"]);
      expect(await waitingFor("ana")).toEqual([]);
    });
  });
});
