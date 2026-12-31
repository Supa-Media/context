/**
 * The foot of a note on a phone: the retry that replaced the `✓` key.
 *
 * The phone's bottom row lost its Save key when it became the five-key capsule
 * (owner, 2026-09-27). Autosave and the sync mark cover every state but the
 * ones autosave will not retry from — a failed save, a conflict — and
 * `editor.ts` insists the manual route stays reachable there. So `noteFoot`
 * offers the Save button at the foot of the note at every density now.
 *
 * SABOTAGE: `manualSave` gated on `!compact` again. "a failed save offers Save
 * at the foot of a phone's note" fails.
 */

import { describe, expect, test } from "@jest/globals";
import { LOCAL_ONLY, noteFoot } from "../features/console/files/noteEditor/statusLine";
import { editorReducer, emptyEditor, type EditorState } from "../features/console/files/editor";

function state(over: Partial<EditorState>): EditorState {
  return {
    path: "1-projects/plan.md",
    draft: "# Plan\n",
    status: "clean",
    ...over,
  } as EditorState;
}

describe("a phone's note foot", () => {
  test("a failed save offers Save at the foot of a phone's note", () => {
    const foot = noteFoot({
      state: state({ status: "error", message: "We don't know whether that save landed." }),
      presence: undefined,
      editable: true,
      compact: true,
      button: { label: "Try again", disabled: false },
    });
    expect(foot.manualSave).toBe(true);
    expect(foot.explains).toBe(true);
  });

  test("a note that is simply saved offers nothing to press", () => {
    const foot = noteFoot({
      state: state({ status: "clean" }),
      presence: undefined,
      editable: true,
      compact: true,
      button: { label: "Save", disabled: true },
    });
    expect(foot.manualSave).toBe(false);
  });

  /**
   * A visitor's foot tells the truth about where their edits are.
   *
   * `statusLine`'s default arm is "Saved in your bucket", and the homepage's
   * visitor — local-only, no bucket — was shown it under every note. `SaveMark`
   * already handled `local` in the top bar; the foot did not.
   *
   * SABOTAGE: drop the `local` arm in `noteFoot`. Both visitor cases fail.
   */
  test("a visitor is told their edits stay in this tab, never 'your bucket'", () => {
    for (const status of ["clean", "dirty", "saving", "saved"] as const) {
      const foot = noteFoot({
        state: state({ status }),
        presence: undefined,
        editable: true,
        compact: true,
        button: { label: "Save", disabled: true },
        local: true,
      });
      expect(foot.durability).toBe(LOCAL_ONLY);
      expect(foot.durability).not.toContain("bucket");
    }
    expect(LOCAL_ONLY).toBe("Your edits stay in this tab");
  });

  test("a signed-in member on their own bucket still gets the bucket line", () => {
    const foot = noteFoot({
      state: state({ status: "clean" }),
      presence: undefined,
      editable: true,
      compact: true,
      button: { label: "Save", disabled: true },
      ownBucket: true,
    });
    expect(foot.durability).toBe("Saved in your bucket");
  });

  test("a signed-in member on storage Context runs reads plainly \"Saved\"", () => {
    const foot = noteFoot({
      state: state({ status: "clean" }),
      presence: undefined,
      editable: true,
      compact: true,
      button: { label: "Save", disabled: true },
    });
    expect(foot.durability).toBe("Saved");
  });

  test("a delegate-seat refusal is explained at pointer width too, not only on a phone", () => {
    const sentence = "refused: delegate on areas/people/bob.md says who @bob's executive assistant and missed-asks bot are, and only @bob may change it. Leave that line as it is, then try again. Nothing was written.";
    const presence = { collaboration: { status: "error", pending: 1, message: sentence, refusal: sentence } } as never;
    for (const compact of [false, true]) {
      const foot = noteFoot({
        state: state({ status: "dirty", refusal: sentence }),
        presence,
        editable: true,
        compact,
        button: { label: "Save", disabled: false },
      });
      expect(foot.durability).toBe(sentence);
      expect(foot.explains).toBe(true);
    }
  });

  test("a collaboration refusal reaches the editor state and clears when the refusal lifts", () => {
    const open = { ...emptyEditor, path: "1-projects/plan.md", status: "dirty" as const, readOnly: false };
    const sentence = "refused: delegate on areas/people/bob.md says who @bob's executive assistant and missed-asks bot are, and only @bob may change it. Leave that line as it is, then try again. Nothing was written.";
    const refused = editorReducer(open, {
      type: "collaboration",
      text: "# Plan\n",
      etag: "c2.doc.r1",
      status: "error",
      pending: 1,
      refusal: sentence,
      recovery: { baseline: "# Plan\n", desired: "# Plan\n", baseEtag: "c2.doc.r1" },
    });
    expect(refused.refusal).toBe(sentence);
    const lifted = editorReducer(refused, {
      type: "collaboration",
      text: "# Plan\n",
      etag: "c2.doc.r1",
      status: "saved",
      pending: 0,
    });
    expect(lifted.refusal).toBeUndefined();
  });

  test("and a draft autosave is about to write offers nothing either", () => {
    const foot = noteFoot({
      state: state({ status: "dirty" }),
      presence: undefined,
      editable: true,
      compact: true,
      button: { label: "Save", disabled: false },
    });
    expect(foot.manualSave).toBe(false);
  });
});
