/** @jest-environment jsdom */
// The mobile Jest configuration discovers .test.ts files and transforms TSX.
import "./offlineChangesQuestion.test";
import { expect, test } from "@jest/globals";
import { changeStore } from "../features/offline/changes/changeStore";
import { waitingLists } from "../features/offline/changes/waitingLists";
import { memoryStore } from "../features/offline/memory";

async function setup() {
  const store = changeStore(memoryStore(), "ws");
  const entry = { id: "one", noteId: "task", path: "task.md", key: "status", at: 1,
    was: "open", value: "done", theirs: null, tried: "old" };
  await store.add(entry);
  let active = true;
  const events: string[] = [];
  const lists = waitingLists({
    load: async () => null,
    remember: async () => { events.push("refresh"); },
  }, {
    workspaceId: "ws", store, mine: () => active, online: () => true,
    send: () => events.push("send"), newId: () => "two",
  });
  return { store, entry, waiting: lists.waiting, events, leave: () => { active = false; } };
}

test("two answers to one question apply and notify exactly once", async () => {
  const { waiting, entry, events } = await setup();
  const drawn = (await waiting.list())[0]!;
  expect(drawn).toEqual(entry);
  expect(await Promise.all([waiting.answer(drawn, "mine"), waiting.answer(drawn, "theirs")])).toEqual([true, false]);
  const [next] = await waiting.list();
  expect(next).toMatchObject({ was: null, value: "done", id: "two" });
  expect(next?.tried).toBeUndefined();
  expect(next?.theirs).toBeUndefined();
  expect(events).toEqual(["refresh", "send"]);
});

test("an old list cannot show or answer a question after leaving", async () => {
  const { store, waiting, entry, events, leave } = await setup();
  leave();
  expect(await waiting.list()).toEqual([]);
  expect(await waiting.answer(entry, "theirs")).toBe(false);
  expect(await store.list()).toEqual([entry]);
  expect(events).toEqual([]);
});

test("leaving before the answer reaches the store cancels it", async () => {
  const { store, waiting, entry, events, leave } = await setup();
  const answer = waiting.answer(entry, "mine");
  leave();
  expect(await answer).toBe(false);
  expect(await store.list()).toEqual([entry]);
  expect(events).toEqual([]);
});
