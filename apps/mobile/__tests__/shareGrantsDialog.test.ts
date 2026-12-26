/**
 * @jest-environment jsdom
 */

/**
 * The share dialog with a note's own list: what reaches the server when somebody is added, their role changed or
 * they are removed, and that the old verbs (minting a share, pointing the note at one group) are never used there.
 *
 * Sabotage (run by hand): drop `grants.list.row` from `ShareDialog`'s `write` → "a removal sends the row it was read
 * from" fails.
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { ShareDialog } from "../features/console/files/ShareDialog";
import type { GrantList, GrantWrite } from "../features/console/files/shareDialog/grants";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: (() => void)[] = [];
afterEach(() => {
  while (roots.length > 0) roots.pop()!();
});

const LIST: GrantList = {
  version: 1,
  kind: "file",
  base: null,
  tier: "team",
  from: null,
  domains: ["acme.example"],
  grantees: [{ kind: "email", email: "pat@example.test", role: "view" }],
};

const MEMBERS = [
  { userId: "u1", role: "owner", name: "Owner", email: "owner@example.test", isMe: true },
  { userId: "u2", role: "member", name: "Marcus", email: "marcus@example.test", isMe: false },
];

function mount(list: GrantList, overrides: Record<string, unknown> = {}) {
  const save = jest.fn(async (_write: GrantWrite, _version: number, _row?: string) => null as string | null);
  const onShare = jest.fn();
  const onShareWithGroup = jest.fn();
  const onSetScope = jest.fn();
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  roots.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  act(() => {
    root.render(
      createElement(ShareDialog as never, {
        path: "1-projects/plan.md",
        shares: [],
        origin: "https://example.invalid",
        onShare,
        onShareWithGroup,
        onCopyLink: async () => ({ ok: true, message: null }),
        onRevoke: () => {},
        onSetPreviewTitle: () => {},
        onClose: () => {},
        onSetScope,
        groups: [{ name: "acme-leads", label: "leads", liveCount: 2 }],
        context: { slug: "acme", kind: "shared", viewerIsOwner: true },
        access: { visibility: "@#0190", exception: true, members: MEMBERS },
        grants: { list, save, saving: false },
        ...overrides,
      } as never),
    );
  });
  return { save, onShare, onShareWithGroup, onSetScope };
}

const byId = (id: string) => document.body.querySelector<HTMLElement>(`[data-testid="${id}"]`);

function press(node: HTMLElement | null): void {
  if (node === null) throw new Error("nothing to press");
  act(() => {
    for (const type of ["mousedown", "mouseup", "click"]) node.dispatchEvent(new MouseEvent(type, { bubbles: true }));
  });
}

/**
 * A menu trigger measures itself on a zero-delay timer and opens the shared
 * `Menu` at its rect, so the menu is there once that timer has run.
 */
async function pressMenu(node: HTMLElement | null): Promise<void> {
  press(node);
  await act(async () => {
    await new Promise((done) => setTimeout(done, 0));
  });
}

function type(value: string): void {
  const input = document.body.querySelector<HTMLInputElement>('[aria-label="Share with"]');
  if (input === null) throw new Error("no field");
  act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("a note with a list", () => {
  test("adding a member with edit writes the whole list, with the base the note already reads as", async () => {
    const { save, onShare } = mount(LIST);
    type("marc");
    press(byId("share-suggest-u2"));
    press(byId("share-role-edit"));
    await act(async () => press(byId("share-submit")));
    expect(save).toHaveBeenCalledWith({
      base: "team",
      grantees: [
        { email: "pat@example.test", role: "view" },
        { userId: "u2", role: "edit" },
      ],
    }, 1);
    expect(onShare).not.toHaveBeenCalled();
  });

  test("a group is added to the list rather than replacing it", async () => {
    const { save, onShareWithGroup } = mount(LIST);
    type("leads");
    press(byId("share-suggest-acme-leads"));
    await act(async () => press(byId("share-submit")));
    expect(save.mock.calls[0][0].grantees).toEqual([
      { email: "pat@example.test", role: "view" },
      { handle: "@acme-leads", role: "view" },
    ]);
    expect(onShareWithGroup).not.toHaveBeenCalled();
  });

  test("a row's menu changes the role, or removes them", async () => {
    const { save } = mount(LIST);
    await pressMenu(byId("share-grant-menu-email:pat@example.test"));
    await act(async () => press(byId("share-grant-edit-email:pat@example.test")));
    expect(save.mock.calls[0][0]).toEqual({ base: "team", grantees: [{ email: "pat@example.test", role: "edit" }] });
    await pressMenu(byId("share-grant-menu-email:pat@example.test"));
    await act(async () => press(byId("share-grant-remove-email:pat@example.test")));
    expect(save.mock.calls[1][0]).toEqual({ base: "team", grantees: [] });
  });

  test("a removal sends the row it was read from, so the server judges it against that row alone", async () => {
    const { save } = mount({ ...LIST, version: 5, row: "r1:0123456789abcdef" });
    await pressMenu(byId("share-grant-menu-email:pat@example.test"));
    await act(async () => press(byId("share-grant-remove-email:pat@example.test")));
    expect(save).toHaveBeenCalledWith({ base: "team", grantees: [] }, 5, "r1:0123456789abcdef");
  });

  test("a list without a row fingerprint writes by version alone, as before", async () => {
    const { save } = mount({ ...LIST, version: 5 });
    await pressMenu(byId("share-grant-menu-email:pat@example.test"));
    await act(async () => press(byId("share-grant-remove-email:pat@example.test")));
    expect(save.mock.calls[0]).toEqual([{ base: "team", grantees: [] }, 5]);
  });

  test("the note's own token is not drawn as a group, and general access reads the list's tier", () => {
    mount(LIST);
    expect(byId("share-scope-group")).toBeNull();
    expect(byId("share-audience")?.textContent).toContain("Everyone in @acme");
  });

  test("a domain set to join lets the workspace in on a private note", async () => {
    const { onSetScope, save } = mount({ ...LIST, tier: "private", base: "private" });
    type("acme.example");
    press(byId("share-suggest-domain:acme.example"));
    await act(async () => press(byId("share-submit")));
    expect(onSetScope).toHaveBeenCalledWith("private", "team");
    expect(save).not.toHaveBeenCalled();
  });

  test("a refusal is said in the dialog", async () => {
    const { save } = mount(LIST);
    save.mockResolvedValueOnce("Nobody here goes by that name.");
    await pressMenu(byId("share-grant-menu-email:pat@example.test"));
    await act(async () => press(byId("share-grant-remove-email:pat@example.test")));
    expect(byId("share-copy-problem")?.textContent).toContain("Nobody here");
  });

  test("a note following its folder offers its own list, which copies the folder's", async () => {
    const { save } = mount({ ...LIST, from: "1-projects" });
    await act(async () => press(byId("share-grants-own")));
    expect(save).toHaveBeenCalledWith({ base: "team", grantees: [{ email: "pat@example.test", role: "view" }] }, 1);
  });
});

describe("an @name outside the workspace", () => {
  /** Answers as the control plane would: only `nora` is somebody. */
  function FakeProbe({ handle, onAnswer }: { handle: string; onAnswer: (handle: string, found: boolean | undefined) => void }) {
    const { useEffect } = require("react") as typeof import("react");
    useEffect(() => onAnswer(handle, handle === "nora"), [handle, onAnswer]);
    return null;
  }

  test("a name nobody holds offers nothing to press, and says so", () => {
    mount(LIST, { HandleProbe: FakeProbe });
    type("@se");
    expect(byId("share-suggest-@se")).toBeNull();
    expect(document.body.textContent).toContain("Nobody on Context goes by @se.");
  });

  test("a name a person holds is offered, and adding it writes that handle", async () => {
    const { save } = mount(LIST, { HandleProbe: FakeProbe });
    type("@nora");
    press(byId("share-suggest-@nora"));
    await act(async () => press(byId("share-submit")));
    expect(save).toHaveBeenCalledWith({
      base: "team",
      grantees: [
        { email: "pat@example.test", role: "view" },
        { handle: "@nora", role: "view" },
      ],
    }, 1);
  });

  test("with nobody to ask, no @name row is ever drawn", () => {
    mount(LIST);
    type("@nora");
    expect(byId("share-suggest-@nora")).toBeNull();
  });
});

describe("the person picked in Share with (SUPA-337)", () => {
  const field = () => document.body.querySelector('[aria-label="Share with"]');

  test("taking them off puts the cursor back in the field", () => {
    mount(LIST);
    type("marc");
    press(byId("share-suggest-u2"));
    expect(field()).toBeNull();
    press(byId("share-picked")!.querySelector<HTMLElement>('[aria-label^="Remove "]'));
    expect(byId("share-picked")).toBeNull();
    expect(document.activeElement).toBe(field());
  });

  test("sharing with them does not, so a phone's keyboard stays down", async () => {
    mount(LIST);
    type("marc");
    press(byId("share-suggest-u2"));
    press(byId("share-picked")!.querySelector<HTMLElement>('[aria-label^="Remove "]'));
    type("marc");
    press(byId("share-suggest-u2"));
    await act(async () => press(byId("share-submit")));
    expect(field()).not.toBeNull();
    expect(document.activeElement).not.toBe(field());
  });
});
