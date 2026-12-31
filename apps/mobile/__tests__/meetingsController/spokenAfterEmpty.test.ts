import { expect, test } from "@jest/globals";
import { meetingLanding } from "../../features/meetings/landing";
import { MAX_SYNC_ATTEMPTS, parseRecord } from "../../features/meetings/record";
import { fakeGateway, harness, settle } from "./fixtures";

/**
 * A meeting nobody could send while nobody had spoken yet.
 *
 * Six sends that found no connection park a meeting, and one with nothing in it is told "nothing was captured", with
 * no Retry. That stops being true the moment somebody speaks or types, so the first words lift it.
 *
 * Sabotage, all reverted: carrying the refusal on as before in `apply()` fails the first test, in `parseRecord` the
 * second, and in `sync()`, when it writes back what a send found, the third.
 */
async function parkedBeforeAnyWords() {
  const gateway = fakeGateway();
  gateway.offlineFor(MAX_SYNC_ATTEMPTS);
  const world = await harness({ gateway });
  const id = await world.controller.start({ title: "Quiet start" });
  for (let attempt = 0; attempt < MAX_SYNC_ATTEMPTS; attempt += 1) await world.controller.sync();
  const record = () => world.controller.getSnapshot().records.find(({ session }) => session.id === id)!;
  expect(record().rejection?.code).toBe("NOTHING_CAPTURED");
  return { ...world, id, record };
}

test("words that arrive after it are saved, once", async () => {
  const { controller, gateway, id, record } = await parkedBeforeAnyWords();
  controller.setNotes(id, "typed once the meeting got going");
  await controller.end();
  await settle();
  await controller.sync();

  expect(record().session.state).toBe("complete");
  expect(record().session.notePath).not.toBeNull();
  expect(gateway.calls.filter((call) => call === "finalize")).toHaveLength(1);
});

test("one an older version left parked is lifted when the app is next opened", async () => {
  const { record } = await parkedBeforeAnyWords();
  const parked = record();
  const read = (notes: string) =>
    parseRecord(JSON.stringify({ ...parked, session: { ...parked.session, state: "finalizing", notes } }), "ws-1")!;

  expect(read("").rejection?.code).toBe("NOTHING_CAPTURED");
  const lifted = read("typed once the meeting got going");
  expect(lifted.rejection).toBeUndefined();
  expect(lifted.attempts).toBe(0);
  expect(meetingLanding(lifted)?.kind).toBe("pending");
});

test("words that arrive while the sixth send is still out are saved, once", async () => {
  const gateway = fakeGateway();
  gateway.offlineFor(MAX_SYNC_ATTEMPTS);
  const { controller } = await harness({ gateway });
  const id = await controller.start({ title: "Quiet start" });
  for (let attempt = 1; attempt < MAX_SYNC_ATTEMPTS; attempt += 1) await controller.sync();

  const sixth = controller.sync();
  controller.setNotes(id, "typed while it was failing");
  await controller.end();
  await sixth;
  await settle();
  await controller.sync();

  const record = controller.getSnapshot().records.find(({ session }) => session.id === id)!;
  expect(record.session.state).toBe("complete");
  expect(record.session.notes).toBe("typed while it was failing");
  expect(gateway.calls.filter((call) => call === "finalize")).toHaveLength(1);
});
