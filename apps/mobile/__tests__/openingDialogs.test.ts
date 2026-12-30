/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import type { FileBrowser } from "../features/console/files/browser";
import { ArchiveConfirm } from "../features/console/files/explorer/ArchiveConfirm";
import type { ArchiveHow, ArchiveOpens } from "../features/console/files/fileBrowser/useOpeningNotice";
import { OpeningNoticeDialog } from "../features/console/files/OpeningNoticeDialog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * The archive dialog and the notice's own, as they are drawn: what is said while it is being found out who could open
 * something, what a screen reader is given, and which presses count. What is asked is `openingNotice.test.ts`'s.
 */

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  jest.useFakeTimers();
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  jest.useRealTimers();
});
const draw = (element: ReactElement) => act(() => root.render(element));
const settle = async (ms = 0) => {
  await act(async () => {
    jest.advanceTimersByTime(ms);
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  });
};
const button = (label: string) => document.querySelector<HTMLElement>(`[role="button"][aria-label="${label}"]`);
const press = async (label: string) => {
  await act(async () => button(label)!.click());
  await settle();
};
const statuses = () => [...document.querySelectorAll('[role="status"]')].map((one) => one.textContent).filter(Boolean);
/** What a screen reader hears after the dialog's name. */
const described = () => document.getElementById(document.querySelector("[aria-describedby]")!.getAttribute("aria-describedby")!)?.textContent ?? null;

const LINE = "Ann and Ben will be able to open it.";
const CHECKING = "Checking who can open it…";

describe("the archive dialog", () => {
  const archive = jest.fn((_path: string, _how?: ArchiveHow) => {});
  const onClose = jest.fn();
  let answer: (opens: ArchiveOpens) => void;
  const open = (archiveOpens: FileBrowser["archiveOpens"] = () => new Promise((resolve) => (answer = resolve))) =>
    draw(createElement(ArchiveConfirm, { files: { shares: [], archive, archiveOpens } as never as FileBrowser, paths: ["Held/a.md"], onClose }));
  const answered = async (opens: ArchiveOpens) => {
    await act(async () => answer(opens));
    await settle();
  };
  beforeEach(() => {
    archive.mockClear();
    onClose.mockClear();
  });

  test("the line is there from the start, is read out when the names arrive, and keeps its height", async () => {
    open();
    const line = document.querySelector<HTMLElement>('[role="status"]')!;
    expect(line.textContent).toBe(CHECKING);
    const height = getComputedStyle(line).minHeight;
    expect(height).toBe("40px");
    await answered({ line: LINE, told: { seen: "one" } });
    expect(document.querySelector('[role="status"]')).toBe(line);
    expect(line.textContent).toBe(LINE);
    expect(getComputedStyle(line).minHeight).toBe(height);
    expect(described()).toContain(LINE);
  });

  test("Archive pressed before the names are known waits, and takes a second press once they are", async () => {
    open();
    await press("Archive");
    expect(button("Archive")!.getAttribute("aria-disabled")).toBe("true");
    await answered({ line: LINE, told: { seen: "one" } });
    expect(archive).not.toHaveBeenCalled();
    await press("Archive");
    expect(archive.mock.calls[0]![1]!.told).toEqual({ seen: "one" });
  });

  test("Archive pressed early goes on by itself when nobody new could open it", async () => {
    open();
    await press("Archive");
    await answered(null);
    expect(archive).toHaveBeenCalledTimes(1);
    expect(archive.mock.calls[0]![1]!.told).toBeUndefined();
  });

  test("after the yes it stays, busy, until the archive's own check is done", async () => {
    open();
    await answered({ line: LINE, told: { seen: "one" } });
    await press("Archive");
    expect(onClose).not.toHaveBeenCalled();
    expect(document.activeElement!.getAttribute("aria-label")).toBe("Archive this?");
    await settle(1_100);
    expect(button("Checking…")!.getAttribute("aria-disabled")).toBe("true");
    expect(statuses()).toEqual([LINE, CHECKING]);
    act(() => archive.mock.calls[0]![1]!.asker!.settled());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("Cancel while it is busy stops the archive", async () => {
    open();
    await answered({ line: LINE, told: { seen: "one" } });
    await press("Archive");
    await press("Cancel");
    expect(archive.mock.calls[0]![1]!.asker!.signal.aborted).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("one that would be refused closes, and one with nothing to find out never says it is looking", async () => {
    open();
    await answered("refused");
    expect([onClose.mock.calls.length, archive.mock.calls.length]).toEqual([1, 0]);
    draw(createElement("div"));
    open(() => null);
    expect(statuses()).toEqual([]);
    await press("Archive");
    expect(archive).toHaveBeenCalledTimes(1);
  });
});

test("the notice: its sentence is the dialog's description, and one that changes is read out", async () => {
  const notice = { title: "Move to Shared?", body: LINE, confirmLabel: "Move", busy: null, onConfirm: () => {}, onCancel: () => {} };
  draw(createElement(OpeningNoticeDialog, { notice }));
  expect(described()).toBe(LINE);
  draw(createElement(OpeningNoticeDialog, { notice: { ...notice, busy: CHECKING } }));
  await settle(1_100);
  expect(statuses()).toEqual([LINE, CHECKING]);
  const line = document.querySelector('[role="status"]');
  draw(createElement(OpeningNoticeDialog, { notice: { ...notice, body: "Ann, Ben and Cal will be able to open it." } }));
  expect(document.querySelector('[role="status"]')).toBe(line);
  expect(statuses()).toEqual(["Ann, Ben and Cal will be able to open it."]);
});
