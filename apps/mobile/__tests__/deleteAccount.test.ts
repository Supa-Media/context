/**
 * @jest-environment jsdom
 */

import { describe, expect, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { DownloadRow } from "../features/console/settings/DownloadRow";
import type { ConsoleData } from "../features/console/types";
import { DeleteAccountCard } from "../features/console/settings/DeleteAccountCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * The way all the way out, and the two facts about it worth pinning:
 *
 *  1. **One press deletes nothing.** Deletion is unrecoverable, so the first
 *     press only arms the button — the same shape as the rail's Leave. A
 *     refactor that collapses it to one press passes every other test and
 *     deletes an account on a slipped click.
 *  2. **The copy says what does NOT go first.** Notes live in the person's
 *     own storage and are not ours to delete; the sentence saying so is the
 *     difference between "reset my account" and "did I just lose my notes".
 *     It sits behind "How this works" so the button is what the page shows.
 */

function mount(
  deleteAccount: () => Promise<void>,
  extra: Record<string, unknown> = {},
): { host: HTMLElement; root: Root } {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(createElement(DeleteAccountCard as never, { deleteAccount, ...extra } as never));
  });
  return { host, root };
}

function click(node: Element) {
  act(() => {
    node.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    node.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    node.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

describe("deleting an account", () => {
  test("takes two presses in two places, and the first deletes nothing", async () => {
    let calls = 0;
    const { host, root } = mount(async () => {
      calls += 1;
    });
    try {
      expect(host.querySelector('[data-testid="delete-account"]')).toBeNull();
      click(host.querySelector('[data-testid="delete-account-open"]')!);
      expect(calls).toBe(0);
      // Open, the consequences are read before the press that is final.
      expect(host.textContent).toContain("any workspace only you own");

      const button = host.querySelector('[data-testid="delete-account"]')!;
      expect(button.textContent).toBe("Delete account");
      click(button);
      expect(calls).toBe(1);
      expect(host.querySelector('[data-testid="delete-account"]')!.textContent).toContain(
        "Deleting",
      );
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  test("says notes in a bucket of their own stay there, and Cancel puts it away", () => {
    const { host, root } = mount(async () => {});
    try {
      const kept = "Notes in a bucket of your own stay there";
      expect(host.textContent).not.toContain(kept);
      click(host.querySelector('[data-testid="delete-account-open"]')!);
      expect(host.textContent).toContain(kept);
      click(host.querySelector('[data-testid="delete-account-cancel"]')!);
      expect(host.textContent).not.toContain(kept);
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  test("names the workspaces it erases and offers each one's download before the final press", () => {
    let calls = 0;
    const downloads: string[] = [];
    const opened: string[] = [];
    const { host, root } = mount(
      async () => {
        calls += 1;
      },
      {
        erased: [
          { id: "ws-here", slug: "mine", current: true },
          { id: "ws-other", slug: "side-project", current: false },
        ],
        downloadRow: createElement(DownloadRow, {
          testID: "delete-account-download",
          data: {
            selectedContextId: "ws-here",
            contexts: [{ id: "ws-here", slug: "mine" }],
            files: { download: () => downloads.push("here") },
          } as unknown as ConsoleData,
        }),
        onOpen: (id: string) => opened.push(id),
      },
    );
    try {
      click(host.querySelector('[data-testid="delete-account-open"]')!);
      expect(calls).toBe(0);
      expect(host.textContent).toContain("This erases your account");
      expect(host.textContent).toContain("mine-");
      expect(host.textContent).toContain("@side-project");
      click(host.querySelector('[data-testid="delete-account-download"]')!);
      click(host.querySelector('[data-testid="delete-account-open-side-project"]')!);
      expect(downloads).toEqual(["here"]);
      expect(opened).toEqual(["ws-other"]);
      expect(calls).toBe(0);
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  test("asks people to check downloaded images and save other attachments, before the final press", () => {
    const { host, root } = mount(async () => {});
    try {
      click(host.querySelector('[data-testid="delete-account-open"]')!);
      const explanation = host.querySelector('[data-testid="delete-account-explanation"]')!;
      const sentence =
        "Download notes and images separately. Check both ZIPs before deleting. Save other attachments separately.";
      const words = explanation.textContent ?? "";
      // Once, after the erasure sentence it qualifies and before the final Delete button.
      expect(words.split(sentence)).toHaveLength(2);
      const at = words.indexOf(sentence);
      expect(at).toBeGreaterThan(words.indexOf("with every note in them."));
      expect(words.indexOf("People you invited", at)).toBeGreaterThan(at);
      expect(at).toBeLessThan(words.indexOf("Delete account"));
      expect(host.textContent?.split(sentence)).toHaveLength(2);
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });
});
