/**
 * @jest-environment jsdom
 */
/** File waiting edits by account. */
import { beforeEach, expect, jest, test } from "@jest/globals";
import { getFunctionName } from "convex/server";
import { memoryMirrorStore } from "../features/offline/mirrorStoreCore";

const mockMirror = memoryMirrorStore();
jest.mock("../features/offline/mirrorStore", () => ({ openMirrorStore: async () => mockMirror, mirrorSupported: () => false }));
const mockRouter = { replace: jest.fn(), push: jest.fn() };
jest.mock("expo-router", () => ({ useRouter: () => mockRouter }));
const mockSignOut = jest.fn(async () => {});
jest.mock("@convex-dev/auth/react", () => ({ useAuthActions: () => ({ signOut: mockSignOut }) }));
jest.mock("../features/observability/client", () => ({ resetObservabilityUser: jest.fn() }));

let mockConfirm: Record<string, unknown> = {};
const mockName = (ref: never) => getFunctionName(ref);
jest.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true }),
  useQuery: (ref: never) => (mockName(ref).endsWith("myEmails") ? [{ email: "ana@example.com", mail: true }] : {}),
  useAction: () => async (args: Record<string, unknown>) =>
    "code" in args ? mockConfirm : { status: "sent", phone: "+15555550100", email: "older@example.com" },
  useMutation: () => async () => null,
}));

import { act, createElement, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { PhoneCard } from "../features/console/settings/panels/PhoneCard";
import { SignInEmailsCard } from "../features/console/settings/panels/SignInEmailsCard";
import { setCurrentAccount } from "../features/offline/account";
import { getOutbox, putOutbox } from "../features/offline/cache";
import { emptyOutbox, enqueue } from "../features/offline/outbox";
import { openStore } from "../features/offline/store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  localStorage.clear();
  mockSignOut.mockClear();
  mockRouter.replace.mockClear();
});

const queue = (text: string) => enqueue(emptyOutbox("w1"), { path: "a.md", text, baseEtag: null, now: 1 });
const texts = async () => (await getOutbox(openStore(), "w1")).writes.map((write) => write.text);

async function go(Card: ComponentType, ids: { start: string; field: string; send: string; code: string }) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(createElement(Card)));
  const byId = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement;
  const type = (id: string, value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(byId(id), value);
      byId(id).dispatchEvent(new Event("input", { bubbles: true }));
    });
  await act(async () => byId(ids.start).click());
  await type(ids.field, ids.field.includes("phone") ? "+15555550100" : "older@example.com");
  await act(async () => byId(ids.send).click());
  await type(ids.code, "123456");
  for (let at = 0; at < 200 && mockRouter.replace.mock.calls.length === 0 && at * 10 < 1500; at += 1) await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 10))));
  act(() => root.unmount());
  container.remove();
}
const PHONE = { start: "account-phone-change", field: "account-phone-number", send: "account-phone-send", code: "account-phone-code" };
const EMAIL = { start: "sign-in-email-add", field: "sign-in-email-draft", send: "sign-in-email-send", code: "sign-in-email-code" };

for (const [name, Card, ids, joined, stays] of [
  ["1", PhoneCard, PHONE, "joined", "confirmed"],
  ["2", SignInEmailsCard, EMAIL, "moved", "added"],
] as const) {
  test(`file waiting edits by account ${name}`, async () => {
    const [mine, older] = [`ana${name}`, `older${name}`];
    setCurrentAccount(mine);
    const open = openStore();
    await putOutbox(open, queue("typed here"));

    mockConfirm = { status: stays };
    await go(Card, ids);
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(await texts()).toEqual(["typed here"]);

    mockConfirm = { status: joined, account: older };
    await go(Card, ids);
    expect(mockSignOut).toHaveBeenCalledTimes(1);
    expect(mockRouter.replace).toHaveBeenCalledWith("/login");
    // The console still open saves its queue once more.
    await putOutbox(open, queue("typed here, and a word more"));
    setCurrentAccount(older);
    expect(await texts()).toEqual(["typed here, and a word more"]);
    expect(Object.keys(localStorage).filter((key) => key.includes(`\u001f${mine}\u001f`))).toEqual([]);
  });
}
