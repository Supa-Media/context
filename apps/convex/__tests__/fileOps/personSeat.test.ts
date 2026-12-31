import { describe, expect, test } from "vitest";
import { clearanceOf } from "../../functions/lib/clearance";
import { removeNoteEncryption, writeFile } from "../../functions/lib/fileOps";
import { NOW, capture } from "./fixtures.helpers";
import { keyedBucket, PARA_SEEDS, textAt } from "./keyedFixture.fileops1.helpers";

/**
 * The delegate seat, saved through the control plane (`functions/lib/fileOps/personSeat.ts`, SUPA-194): a write that
 * changes `delegate:` or `dead_letter:` on another person's card is refused here too, with the writer's own handle,
 * so an old app build, a fallback save or a direct call to `files.writeNote` cannot move the seat (Sensitive review
 * of #2899).
 *
 * ## Sabotage record
 *
 * Dropping `assertSeatAllows` from `writeFile` fails "another person's change to the seat is refused" and the
 * envelope case; dropping it from `createLinkedFile`'s path or the create branch fails "a new person card for someone
 * else". Dropping it from `removeNoteEncryption` fails "removing a lock may not add another person's seat".
 */
describe("a person card saved through the control plane", () => {
  const owner = clearanceOf("private");
  const PATH = "2-areas/people/ada.md";
  const CARD = '---\nkind: person\nholder: "@ada"\ndelegate: Rex\n---\n\n# Ada\n';
  const MOVED = CARD.replace("delegate: Rex", "delegate: Quill");
  const ENVELOPE = "---\ncontext_encryption: 1\n---\n\n```context-encrypted\n{}\n```\n";

  async function seeded() {
    const f = await keyedBucket(PARA_SEEDS);
    const made = await writeFile(f.store, { path: PATH, text: CARD, clearance: owner, now: NOW, actorName: "ada" });
    return { f, etag: made.etag };
  }

  test("another person's change to the seat is refused, naming who may change it, and nothing lands", async () => {
    const { f, etag } = await seeded();
    const error = await capture(() =>
      writeFile(f.store, { path: PATH, text: MOVED, expectedEtag: etag, clearance: owner, now: NOW, actorName: "kim" }),
    );
    expect(error.code).toBe("SEAT_READ_ONLY");
    expect(error.message).toMatch(/only @ada may change it/);
    expect(await textAt(f, PATH)).toBe(CARD);
  });

  test("an envelope clearing the seat is refused before it can replace the card", async () => {
    const { f, etag } = await seeded();
    const error = await capture(() =>
      writeFile(f.store, { path: PATH, text: ENVELOPE, expectedEtag: etag, clearance: owner, now: NOW, actorName: "kim" }),
    );
    expect(error.code).toBe("SEAT_READ_ONLY");
    expect(error.message).toMatch(/delegate on 2-areas\/people\/ada\.md/);
    expect(await textAt(f, PATH)).toBe(CARD);
  });

  test("@ada changes their own seat", async () => {
    const { f, etag } = await seeded();
    await writeFile(f.store, { path: PATH, text: MOVED, expectedEtag: etag, clearance: owner, now: NOW, actorName: "@ada" });
    expect(await textAt(f, PATH)).toBe(MOVED);
  });

  test("another person still edits the rest of the card", async () => {
    const { f, etag } = await seeded();
    await writeFile(f.store, { path: PATH, text: CARD.replace("# Ada", "# Ada A."), expectedEtag: etag, clearance: owner, now: NOW, actorName: "kim" });
    expect(await textAt(f, PATH)).toBe(CARD.replace("# Ada", "# Ada A."));
  });

  test("a new person card for someone else, with a seat, is refused", async () => {
    const f = await keyedBucket(PARA_SEEDS);
    const error = await capture(() =>
      writeFile(f.store, { path: "2-areas/people/ana.md", text: CARD.replace("@ada", "@ana"), clearance: owner, now: NOW, actorName: "kim" }),
    );
    expect(error.code).toBe("SEAT_READ_ONLY");
    expect(error.message).toMatch(/only @ana may change it/);
    expect(await textAt(f, "2-areas/people/ana.md")).toBeNull();
  });

  test("removing a lock may not add another person's seat", async () => {
    const f = await keyedBucket(PARA_SEEDS);
    const locked = await writeFile(f.store, { path: PATH, text: ENVELOPE, clearance: owner, now: NOW, actorName: "ada" });
    const error = await capture(() =>
      removeNoteEncryption(f.store, { path: PATH, text: CARD, expectedEtag: locked.etag, clearance: owner, actorName: "kim" }),
    );
    expect(error.code).toBe("SEAT_READ_ONLY");
    expect(await textAt(f, PATH)).toBe(ENVELOPE);
    await removeNoteEncryption(f.store, { path: PATH, text: CARD, expectedEtag: locked.etag, clearance: owner, actorName: "ada" });
    expect(await textAt(f, PATH)).toBe(CARD);
  });
});
