/** @jest-environment jsdom */
/** What `keepUnsent` files when a save has failed (`useUnsavedWords.ts`): the newest words, once, and only while signed in. */
import { beforeEach, expect, test } from "@jest/globals";
import { getDraft, putDraft } from "../features/offline/cache";
import { buildOfflineNotesApi } from "../features/offline/offlineNotes/api";
import { emptyOutbox } from "../features/offline/outbox";
import { openStore } from "../features/offline/store";

const PATH = "projects/plan.md";
const draft = (text: string, baseEtag = "e1") => ({ path: PATH, text, baseEtag, savedAt: 1 });
let signedIn: boolean;
const api = () => buildOfflineNotesApi({
  workspaceId: "w1", scope: "team", store: openStore(), ready: true, reachability: "online", outbox: emptyOutbox("w1"), lastDrain: null,
  mine: () => signedIn, commit: () => {}, drain: () => {}, rememberSent: () => {}, undoTo: () => () => false,
  epochRef: { current: 0 }, outboxRef: { current: emptyOutbox("w1") }, draining: { current: false }, draftPending: { current: null }, draftTimer: { current: null },
});
const stored = () => getDraft(openStore(), "w1", PATH);

beforeEach(() => { window.localStorage.clear(); signedIn = true; });

test("words typed after the save that failed are the ones kept", async () => {
  await putDraft(openStore(), "w1", draft("mine and more"));
  expect(await api().keepUnsent(draft("mine"))).toBe("mine and more");
  expect(await stored()).toMatchObject({ text: "mine and more", unsent: true });
  expect(await api().unsentDrafts()).toHaveLength(1);
});

test("a draft typed on another version is left as it is", async () => {
  await putDraft(openStore(), "w1", draft("newer", "e2"));
  expect(await api().keepUnsent(draft("mine"))).toBeNull();
  expect((await stored())?.text).toBe("newer");
});

test("nothing is written once signing out has begun, even partway through", async () => {
  const keeping = api().keepUnsent(draft("mine"));
  signedIn = false;
  await keeping;
  expect(await stored()).toBeNull();
  expect(api().maySave()).toBe(false);
});
