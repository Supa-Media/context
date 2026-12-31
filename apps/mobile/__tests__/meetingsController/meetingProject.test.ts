/**
 * The project a meeting is put in, from the screen's press to its note.
 *
 * Sabotage, confirmed: `projectSince` skipped in `completeInto`, `project` not kept on the checkpoint, `project`
 * dropped from the projection.
 */
import { describe, expect, test } from "@jest/globals";
import { fakeSegment } from "../../features/meetings/capture/fake";
import { meetingsAppOver } from "../../features/meetings/meetingsApp";
import { bucket, onlyNote, writerOver } from "./checkpointFixture";
import { harness, memoryStore, settle } from "./fixtures";

async function recording(project?: string) {
  const notes = bucket();
  const store = memoryStore();
  const tab = await harness({ store, gateway: writerOver(notes) });
  const id = await tab.controller.start({ title: "Untitled meeting" });
  if (project !== undefined) tab.controller.setProject(id, project);
  tab.recorder.emit(fakeSegment("seg-1", 0, "what are some things we want to test"));
  await settle();
  await tab.controller.sync();
  const saved = () => onlyNote(notes);
  const finish = async () => {
    tab.clock.advance(10_000);
    await tab.controller.end();
    await tab.controller.sync();
    await settle();
    expect(saved().frontmatter.status).toBe("complete");
    return saved();
  };
  return { notes, store, tab, id, saved, finish };
}

describe("a meeting's project", () => {
  test("set before the first save, it is on the note from the start", async () => {
    const at = await recording("SUPA-12");
    expect(at.saved().frontmatter.project).toBe("SUPA-12");
    expect((await at.finish()).frontmatter.project).toBe("SUPA-12");
  });

  test("set, changed or taken off after the first save, it is on the finished note", async () => {
    for (const [before, after] of [[undefined, "SUPA-12"], ["SUPA-12", "SUPA-9"], ["SUPA-12", null]] as const) {
      const at = await recording(before);
      at.tab.controller.setProject(at.id, after);
      const note = await at.finish();
      expect(note.frontmatter.project ?? null).toBe(after);
      expect(note.text.match(/what are some things/g)).toHaveLength(1);
    }
  });

  test("one set in the note itself stays, and is not written twice", async () => {
    const at = await recording("SUPA-12");
    const { path, text } = at.saved();
    at.notes.notes.set(path, { text: text.replace("project: SUPA-12", "project: SUPA-7"), version: 9 });
    at.tab.controller.setProject(at.id, "SUPA-9");
    const note = await at.finish();
    expect(note.text.match(/^project:.*$/gm)).toEqual(["project: SUPA-7"]);
  });

  test("one set just before the app closes is on the note once it is finished after opening again", async () => {
    const at = await recording();
    at.tab.controller.setProject(at.id, "SUPA-12");
    await settle();
    const next = await harness({ store: at.store, gateway: writerOver(at.notes), startAt: at.tab.clock.now() + 60_000 });
    await settle();
    await next.controller.end();
    await next.controller.sync();
    await settle();
    expect(at.saved().frontmatter.project).toBe("SUPA-12");
  });

  test("a note already there when the meeting is first saved gets it at the end", async () => {
    const first = await recording();
    const { path, text } = first.saved();
    const notes = bucket();
    const tab = await harness({ gateway: writerOver(notes) });
    const id = await tab.controller.start({ title: "Untitled meeting" });
    notes.notes.set(path.replace(first.id.slice(-8), id.slice(-8)), { text: text.replaceAll(first.id, id), version: 3 });
    tab.controller.setProject(id, "SUPA-12");
    tab.recorder.emit(fakeSegment("seg-1", 0, "what are some things we want to test"));
    await settle();
    await tab.controller.sync();
    tab.clock.advance(10_000);
    await tab.controller.end();
    await tab.controller.sync();
    await settle();
    expect(onlyNote(notes).frontmatter.project).toBe("SUPA-12");
  });

  test("the screens read it and set it, until the meeting ends", async () => {
    const at = await recording();
    const app = meetingsAppOver(at.tab.controller);
    expect(app.state.meeting(at.id)?.project).toBeNull();
    expect(app.actions.setProject(at.id, "the big one")).toBe(false);
    expect(app.actions.setProject(at.id, " SUPA-12 ")).toBe(true);
    expect(app.state.meeting(at.id)?.project).toBe("SUPA-12");
    expect(app.actions.setProject(at.id, null)).toBe(true);
    expect(app.state.meeting(at.id)?.project).toBeNull();
    await at.finish();
    expect(app.actions.setProject(at.id, "SUPA-9")).toBe(false);
    expect(app.actions.setProject("mtg_none", "SUPA-9")).toBe(false);
  });
});
