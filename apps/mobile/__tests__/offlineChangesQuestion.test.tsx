/** @jest-environment jsdom */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ConflictDialog } from "../features/offline/changes/ConflictDialog";
import { WaitingSign } from "../features/offline/changes/WaitingSign";
import { changeStore } from "../features/offline/changes/changeStore";
import type { FieldValue, PropertyChange } from "../features/offline/changes/propertyChanges";
import { waitingLists } from "../features/offline/changes/waitingLists";
import { memoryStore } from "../features/offline/memory";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const title = "Order the oven";
const change: PropertyChange = {
  id: "c1", noteId: "oven", path: "tasks/oven.md", key: "status", was: "open", value: "done", theirs: "parked", at: 1,
};
const say = (key: string, value: FieldValue) => {
  if (key === "owner") return value === "member-a" ? "Ada" : "Jon";
  return value === "done" ? "Done" : value === "parked" ? "Parked" : String(value);
};
let root: Root;
beforeEach(() => {
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
});

const draw = (element: ReactElement) => act(() => root.render(element));
// The shared Dialog uses a portal, so lookup includes the whole body.
const buttons = () => Array.from(document.body.querySelectorAll<HTMLElement>('[role="button"],button'));
const labels = () => buttons().map(button => button.getAttribute("aria-label"));
function button(label: string) {
  const found = buttons().find(item => item.getAttribute("aria-label") === label);
  if (!found) throw new Error("Missing button " + label + " among " + labels().join(", "));
  return found;
}
const card = () => document.body.querySelector<HTMLElement>('[role="dialog"][aria-describedby]')!;

async function question() {
  const store = changeStore(memoryStore(), "ws");
  await store.add(change);
  const remember = jest.fn(async () => {});
  const send = jest.fn();
  const source = waitingLists({ load: async () => null, remember }, {
    workspaceId: "ws", store, online: () => true, mine: () => true, newId: () => "next", send,
  });
  const waiting = source.waiting;
  const onClose = jest.fn();
  const onAnswer = jest.fn((which: "mine" | "theirs") => waiting.answer(change, which));
  draw(<ConflictDialog {...{ title, change, say, onAnswer, onClose }} />);
  return { store, waiting, send, remember, onClose, onAnswer };
}

test.each([["Keep Parked", "theirs"], ["Use Done", "mine"]])("%s answers the question shown", async (label, which) => {
  const { waiting, onAnswer, onClose, remember, send } = await question();
  expect(card().getAttribute("aria-label")).toBe("Which status?");
  expect(card().textContent).toContain("“Order the oven” was also changed while you were offline.");
  expect(card().textContent).toMatch(/You picked\s*Done\s*It now says\s*Parked/);
  expect(labels()).toEqual(["Close", "Keep Parked", "Use Done"]);
  await act(async () => button(label).click());
  expect(onAnswer.mock.calls).toEqual([[which]]);
  expect(onClose).toHaveBeenCalledTimes(1);
  const queue = await waiting.list();
  if (which === "mine") {
    expect(queue).toMatchObject([{ was: "parked", value: "done" }]);
    expect(queue[0]!.theirs).toBeUndefined();
  } else expect(queue).toEqual([]);
  expect(remember).toHaveBeenCalledWith([], []);
  expect(send).toHaveBeenCalledTimes(1);
});

test.each(["close button", "scrim"])("%s dismisses without answering", async how => {
  const { waiting, onClose, onAnswer, send } = await question();
  const target = how === "scrim" ? card().parentElement!.closest<HTMLElement>('[aria-label="Close"]')! : button("Close");
  await act(async () => target.click());
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onAnswer).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  expect(await waiting.list()).toEqual([change]);
});

test("a second press cannot change the answer while the first is being kept", async () => {
  let finish!: (saved: boolean) => void;
  const pending = new Promise<boolean>(resolve => { finish = resolve; });
  const onAnswer = jest.fn((_which: "mine" | "theirs") => pending);
  const onClose = jest.fn();
  draw(<ConflictDialog {...{ title, change, say, onAnswer, onClose }} />);
  const mine = button("Use Done"), theirs = button("Keep Parked");
  act(() => { mine.click(); theirs.click(); mine.click(); });
  expect(onAnswer.mock.calls).toEqual([["mine"]]);
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => finish(true));
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("a stale answer closes without replacing the newer question", async () => {
  const { store, waiting, onClose, send } = await question();
  const changed = { ...change, theirs: "review" };
  await store.settle(change, changed);
  await act(async () => button("Use Done").click());
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(await waiting.list()).toEqual([changed]);
  expect(send).not.toHaveBeenCalled();
});

test("an owner and a long note title are spoken by name", () => {
  const owner = { ...change, key: "owner", value: "member-a", theirs: "member-b" };
  const long = "Measure the counter and the cupboards on both sides of the sink before ordering the new worktop";
  const onChoose = jest.fn();
  draw(<WaitingSign change={owner} title={long} say={say} onChoose={onChoose} />);
  expect(document.body.textContent).toContain("You picked Ada");
  expect(labels()).toEqual(["Choose: " + long]);
  expect(parseFloat(getComputedStyle(button("Choose: " + long)).minWidth)).toBeGreaterThanOrEqual(44);
  act(() => button("Choose: " + long).click());
  expect(onChoose).toHaveBeenCalledTimes(1);
  draw(<ConflictDialog change={owner} title={long} say={say} onAnswer={async () => true} onClose={() => {}} />);
  expect(card().getAttribute("aria-label")).toBe("Which owner?");
  expect(document.getElementById(card().getAttribute("aria-describedby")!)?.textContent).toContain(long);
  expect(card().querySelector('[aria-label="You picked Ada"]')).not.toBeNull();
  expect(card().querySelector('[aria-label="It now says Jon"]')).not.toBeNull();
  expect(card().textContent).toMatch(/You picked\s*Ada\s*It now says\s*Jon/);
  expect(labels()).toEqual(["Close", "Keep Jon", "Use Ada"]);
});

test.each([
  { value: null, theirs: "parked", keep: "Keep Parked", use: "Clear it" },
  { value: "done", theirs: null, keep: "Leave it empty", use: "Use Done" },
])("an empty value offers $keep and $use", ({ value, theirs, keep, use }) => {
  draw(<ConflictDialog title={title} change={{ ...change, value, theirs }} say={say} onAnswer={async () => true} onClose={() => {}} />);
  expect(card().textContent).toContain("Not set");
  expect(card().textContent).not.toContain("null");
  expect(labels()).toEqual(["Close", keep, use]);
});

test.each([
  { refused: undefined, expected: "Waiting to sync" },
  { refused: "read only", expected: "Not saved" },
])(
  "$expected offers dismissal only for a refusal", ({ refused, expected }) => {
    draw(<WaitingSign change={{ ...change, theirs: undefined, refused }} title={title} say={say} onChoose={() => {}} />);
    expect(document.body.textContent).toContain(expected);
    expect(labels()).toEqual(refused ? ["Dismiss: " + title] : []);
  },
);

test("a storage error leaves the question open and the answer can be retried", async () => {
  const onClose = jest.fn();
  const onAnswer = jest.fn<() => Promise<boolean>>().mockRejectedValueOnce(new Error("full")).mockResolvedValueOnce(true);
  draw(<ConflictDialog {...{ title, change, say, onAnswer, onClose }} />);
  await act(async () => button("Use Done").click());
  expect(onClose).not.toHaveBeenCalled();
  expect(card().querySelector('[role="alert"]')?.textContent).toBeTruthy();
  await act(async () => button("Use Done").click());
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("a delayed answer cannot close a replacement question", async () => {
  let finish!: (saved: boolean) => void;
  const pending = new Promise<boolean>(resolve => { finish = resolve; });
  const onClose = jest.fn();
  draw(<ConflictDialog {...{ title, change, say, onClose }} onAnswer={() => pending} />);
  act(() => button("Keep Parked").click());
  draw(<ConflictDialog title={title} change={{ ...change, theirs: null }} say={say} onClose={onClose} onAnswer={async () => true} />);
  await act(async () => finish(false));
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => button("Leave it empty").click());
  expect(onClose).toHaveBeenCalledTimes(1);
});
