/**
 * @jest-environment jsdom
 */

/**
 * A project's card on the Board and in Lanes, drawn to the UI/UX guide with the Projects redesign on:
 *
 * - No progress bar, percent or done/total fraction on the card: the step track says how far along it is.
 * - The priority is a flat word ("P0"), drawn above the name; every set priority shows.
 * - Lanes draws no owner face on a card: the lane's head already shows whose it is.
 * - A card with no priority draws no priority line.
 * - Its status words say why (`cardStatus`): "On track", "Waiting on ...", "Blocked: ...", "Parked: ...", "Waiting on an owner",
 *   "Done", or "Not started" with no lifecycle of its own. Never a bare "In progress" or "To do".
 *
 * Sabotage: draw the `folder-card-bar` on a card with no subtasks and the first check fails; pass `showFace` as true on Lanes and the last check fails; drop P2 and the priority check fails; say "In progress" and the status check fails.
 */

import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { cardStatus, cardTrack, shortReason, REASON_MAX } from "../features/console/files/folderPage/projects/cardStatus";
import { parseLifecycle } from "../features/console/files/folderPage/projects/lifecycle";
import { forgetViews } from "../features/console/files/folderPage/viewMemory";
import { projectsLook, setProjectsRedesign } from "../features/console/files/folderPage/projectsLook";
import { clearBots, setBots } from "../features/console/faces/botIdentity";
import { CAFE, LISTING, NOTES, all, host, mount, note, one, press, strip, unmountAll, windowOf } from "./projectPage/fixtures";

const REDESIGN_NOTES = NOTES.map((each) => {
  if (each.path === `${CAFE}/overview.md`) return note("overview.md", {}, 1, "Café opening");
  if (each.path === `${CAFE}/lease.md`) return note("lease.md", { status: "to do", priority: "p0" }, 5, "Sign the lease");
  if (each.path === `${CAFE}/photos.md`) return note("photos.md", { status: "to do", priority: "p2", percent: "30" }, 9, "Take photos for the menu");
  if (each.path === `${CAFE}/post.md`) {
    const { priority: _none, ...rest } = each.properties;
    return { ...each, properties: rest };
  }
  return each;
});

const card = (name: string) => all("folder-card-drag").find((node) => strip(node.textContent).includes(name))!;

beforeEach(() => {
  windowOf(1280);
  forgetViews();
  setBots([{ name: "Scout", keys: ["scout"] }]);
  setProjectsRedesign(true);
});
afterEach(() => {
  unmountAll();
  clearBots();
  setProjectsRedesign(null as unknown as boolean);
  projectsLook.redesign = false;
});

describe("a project's card with the Projects redesign", () => {
  test("no progress bar, percent, fraction or priority on a card (the approved mock: P0-P4 on every card fails)", async () => {
    await mount(host([], { notes: REDESIGN_NOTES, files: [], toasts: [] }), LISTING);
    await press(one("folder-view-board"));
    const photos = card("Take photos");
    expect(all("folder-card-bar", photos)).toHaveLength(0);
    expect(all("folder-card-progress", photos)).toHaveLength(0);
    for (const name of ["Sign the lease", "Get the kitchen ready", "Take photos", "Write the opening-day post"]) {
      expect(all("folder-card-priority", card(name))).toHaveLength(0);
      expect(strip(card(name).textContent)).not.toMatch(/\bP[0-4]\b/);
    }
  });

  test('the status words say why, never a bare "In progress" or "To do" (no lifecycle: Not started)', async () => {
    await mount(host([], { notes: REDESIGN_NOTES, files: [], toasts: [] }), LISTING);
    await press(one("folder-view-board"));
    expect(strip(one("folder-card-status-words", card("Sign the lease")).textContent)).toBe("Not started");
    expect(strip(one("folder-card-status-words", card("Take photos")).textContent)).toBe("Not started");
  });

  test("Lanes draws no owner face on a card", async () => {
    await mount(host([], { notes: REDESIGN_NOTES, files: [], toasts: [] }), LISTING);
    await press(one("folder-view-lanes"));
    expect(all("folder-card-drag").length).toBeGreaterThan(0);
    for (const node of all("folder-card-drag")) {
      expect(node.querySelectorAll('[data-testid^="owner-face-"]')).toHaveLength(0);
    }
    expect(all("folder-card-bar")).toHaveLength(0);
  });
});

const HEAD = "id,step,type,owner,approvers,state,by,at,approved,note,due";
/** The steps of a lifecycle.csv with these rows (fake names only). */
const sheet = (...rows: string[]) => parseLifecycle([HEAD, ...rows].join("\n"));

describe("cardStatus: the words and tone a project's card says", () => {
  test("no lifecycle of its own: Not started, quiet", () => {
    expect(cardStatus(null, false)).toEqual({ tone: "quiet", words: "Not started" });
    expect(cardStatus([], false)).toEqual({ tone: "quiet", words: "Not started" });
  });

  test("a done card, or every step closed: Done, done", () => {
    expect(cardStatus(null, true)).toEqual({ tone: "done", words: "Done" });
    expect(cardStatus(sheet("brief,Write the brief,blocking,Ada,,done,Ada,2026-12-01,,,"), false)).toEqual({ tone: "done", words: "Done" });
    expect(cardStatus(sheet("brief,Write the brief,blocking,Ada,,skipped,Ada,2026-12-01,,,"), false)).toEqual({ tone: "done", words: "Done" });
  });

  test("an open step moving with an owner: On track, track", () => {
    expect(cardStatus(sheet("brief,Write the brief,blocking,Ada,,active,,,,,"), false)).toEqual({ tone: "track", words: "On track" });
  });

  test("an open step owed approvals: Waiting on them by name, waiting", () => {
    expect(cardStatus(sheet('brief,Write the brief,blocking,Ada,"Bo; Grace",active,,,Bo,,'), false)).toEqual({ tone: "waiting", words: "Waiting on Grace" });
    expect(cardStatus(sheet('brief,Write the brief,blocking,Ada,"Ada; Grace",active,,,,,'), false)).toEqual({
      tone: "waiting",
      words: "Waiting on Ada and Grace",
    });
  });

  test("a blocked open step: Blocked with its reason, blocked; with no reason, its name", () => {
    expect(cardStatus(sheet("code,Code complete,blocking,Ada,,blocked,,,,no crane quote,"), false)).toEqual({
      tone: "blocked",
      words: "Blocked: no crane quote",
    });
    expect(cardStatus(sheet("code,Code complete,blocking,Ada,,blocked,,,,,"), false)).toEqual({ tone: "blocked", words: "Blocked: code complete" });
  });

  test("a parked open step: Parked with its reason, waiting", () => {
    expect(cardStatus(sheet("brief,Write the brief,blocking,Ada,,parked,,,,held for the review,"), false)).toEqual({
      tone: "waiting",
      words: "Parked: held for the review",
    });
  });

  // Dev2, 2026-12-17: rows said whole notes ("Parked: Parked: <name> 7:48 AM ET ...", runs of GitHub links) and ran across
  // the side panel. A row or card says the reason short; the panel keeps the whole note.
  test("a reason is said short: first sentence, links as #N, no doubled Parked:, at most REASON_MAX", () => {
    expect(cardStatus(sheet(`brief,Write the brief,blocking,Ada,,parked,,,,"Parked: held for the review. Reopens on Ada's word.",`), false)).toEqual({
      tone: "waiting",
      words: "Parked: held for the review",
    });
    expect(
      cardStatus(sheet("code,Code complete,blocking,Ada,,blocked,,,,https://github.com/acme/app/pull/766; https://github.com/acme/app/pull/760,"), false),
    ).toEqual({ tone: "blocked", words: "Blocked: #766, #760" });
    expect(shortReason("Run 49211896630 failed https://github.com/acme/app/actions/runs/49211896630 (suite=research)")).toBe("CI run failed");
    expect(shortReason('Ada 7:48 AM ET Dec 9 via Bo, "No cards for agents yet". P3, flag off.')).toBe('"No cards for agents yet"');
    expect(shortReason("bots/ada/mail/bo.md (t_ab12)")).toBe("bo.md");
    expect(shortReason("Run 49211896630 failed 11:24 PM ET Dec 13 on main")).toBe("Run failed on main");
    expect(shortReason("Ada 2026-12-16T15:20Z keep waiting")).toBe("Ada keep waiting");
    expect(shortReason("Flag is live on staging since noon. Blocked on the staff run: no suite has run since 5:05 PM ET Dec 16")).toBe("the staff run: no suite has run");
    expect(shortReason("see https://example.com/a/b?c=d")).toBe("see example.com");
    const long = shortReason("setupSuggestions is live on staging at staff since midnight and the staging staff run has not run since five");
    expect(long.length).toBeLessThanOrEqual(REASON_MAX);
    expect(long.endsWith("…")).toBe(true);
    expect(shortReason("")).toBe("");
  });

  test("an open step with no owner: Waiting on an owner, waiting", () => {
    expect(cardStatus(sheet("send,Send the letters,blocking,,,active,,,,,"), false)).toEqual({ tone: "waiting", words: "Waiting on an owner" });
  });

  test("a done status wins over the steps", () => {
    expect(cardStatus(sheet("brief,Write the brief,blocking,Ada,,active,,,,,"), true)).toEqual({ tone: "done", words: "Done" });
  });
});

describe("cardTrack: the steps a card's track draws", () => {
  const steps = sheet(
    "a,Step a,blocking,Ada,,done,Ada,2026-12-01,,,",
    "b,Step b,blocking,Ada,,done,Ada,2026-12-02,,,",
    "c,Step c,blocking,Ada,,done,Ada,2026-12-03,,,",
    "d,Step d,blocking,Ada,,active,,,,,",
    "e,Step e,blocking,Ada,,waiting,,,,,",
    "f,Step f,blocking,Ada,,waiting,,,,,",
    "g,Step g,blocking,Ada,,waiting,,,,,",
  );

  test("own: two closed before the open step, the open step, one after", () => {
    const track = cardTrack(steps, true);
    expect(track.steps.map((step) => step.id)).toEqual(["b", "c", "d", "e"]);
    expect([...track.current]).toEqual(["d"]);
  });

  test("not own: the first three steps, none current", () => {
    const track = cardTrack(steps, false);
    expect(track.steps.map((step) => step.id)).toEqual(["a", "b", "c"]);
    expect(track.current.size).toBe(0);
  });

  test("own with every step closed: the last three, none current; no lifecycle: nothing", () => {
    const closed = sheet(
      "a,Step a,blocking,Ada,,done,Ada,2026-12-01,,,",
      "b,Step b,blocking,Ada,,done,Ada,2026-12-02,,,",
      "c,Step c,blocking,Ada,,skipped,Ada,,,,",
    );
    expect(cardTrack(closed, true).steps.map((step) => step.id)).toEqual(["a", "b", "c"]);
    expect(cardTrack(closed, true).current.size).toBe(0);
    expect(cardTrack(null, true)).toEqual({ steps: [], current: new Set() });
  });
});
