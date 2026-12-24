import { describe, expect, test } from "@jest/globals";
import { noteSays, ownerNameOf } from "../features/console/layout/noteSays";
import type { ConsoleMember } from "../features/console/members/members";
import type { SyncFacts } from "../features/offline/copy";

/**
 * The one line of words the bar over a note may carry (UI guide 12). Nothing is
 * said when all is well: a bar that always says something is a bar nobody reads.
 */
const facts = (over: Partial<SyncFacts> = {}): SyncFacts =>
  ({ reachability: "online", counts: { pending: 0, conflicted: 0, rejected: 0 }, durable: true, ready: true, ...over });
const say = (over: Partial<Parameters<typeof noteSays>[0]> = {}) =>
  noteSays({ sync: facts(), save: null, canEdit: true, readOnly: false, owner: null, wide: true, ...over });
const person = (over: Partial<ConsoleMember>): ConsoleMember =>
  ({ userId: "u", role: "member", name: "Billie Tran", joinedAt: 0, isMe: false, ...over }) as ConsoleMember;

describe("what the bar over a note says", () => {
  test("nothing, when the note is saved and this person may write in it", () => {
    expect(say()).toBeNull();
    expect(say({ sync: undefined })).toBeNull();
  });

  test("offline comes before view only, and only a wide bar has room to say where the words are", () => {
    const offline = facts({ reachability: "offline" });
    expect(say({ sync: offline, canEdit: false })).toMatchObject({ text: "Offline", tone: "warn", detail: "Saved on this device; syncs when you're back." });
    expect(say({ sync: offline, wide: false })?.detail).toBeUndefined();
  });

  test("a queue that would not survive a restart does not claim to be saved", () => {
    const detail = say({ sync: facts({ reachability: "offline", durable: false }) })?.detail ?? "";
    expect(detail).toContain("until you close this");
    expect(detail).not.toContain("Saved");
  });

  test("a reader is told who can let them edit, by name where we know it", () => {
    expect(say({ canEdit: false, owner: "Alpha Morgan" })?.text).toBe("You can read this. Alpha Morgan can let you edit.");
    expect(say({ canEdit: false })?.text).toBe("You can read this.");
    expect(say({ canEdit: false, owner: "Alpha Morgan", wide: false })?.text).toBe("View only");
    // A file nobody edits here is not something its owner can open up.
    expect(say({ readOnly: true, owner: "Alpha Morgan" })?.text).toBe("You can read this.");
  });
});

describe("whose name that is", () => {
  test("the owner's, their handle without one, and never the reader's own", () => {
    const owner = person({ role: "owner", isOwner: true, name: "Alpha Morgan" });
    expect(ownerNameOf([person({}), owner])).toBe("Alpha Morgan");
    expect(ownerNameOf([{ ...owner, name: " ", handle: "alpha" }])).toBe("@alpha");
    expect(ownerNameOf([{ ...owner, isMe: true }])).toBeNull();
    expect(ownerNameOf([person({})])).toBeNull();
    expect(ownerNameOf(undefined)).toBeNull();
  });
});
