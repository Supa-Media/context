import { describe, expect, test } from "@jest/globals";
import { CONSOLE_CLIENT_NAME } from "@context/shared/src/activityActors.cjs";
import type { HomeFolder, HomeNote } from "../features/console/home/homeModel";
import {
  buildInbox,
  humanEdits,
  inboxGroupOf,
  inboxPaths,
  inboxWhen,
  placeOf,
  type InboxActivity,
} from "../features/console/home/inboxModel";

/**
 * The phone's first page, Inbox (leadership weekly, 2026-10-17; boards 1 and 2
 * of `meeting-2026-10-17/phone-inbox/`): Pinned, the notes people wrote by
 * hand under Apple Notes' date headings (Dev2, 2026-10-18), what was filed
 * today and where, and which folders get a dot.
 *
 * SABOTAGE: dropping the `clientOf(entry.via) !== null` check in `humanEdits`
 * lists a note only an AI wrote; dropping the move carry-over loses a note a
 * person wrote and an agent then filed.
 *
 * SABOTAGE: dropping the `edits.size > 0` fallback brings back "Nothing you've
 * handwritten yet" over a workspace full of notes.
 *
 * SABOTAGE: dropping the `parentPath(from) === INBOX_FOLDER` check lets a move
 * between two folders into Filed today; dropping the `at >= today` check lets
 * yesterday's; dropping the archive filter puts Archive in the dots.
 */

const NOW = new Date(2026, 9, 17, 15, 0).getTime();
const at = (hours: number, minutes = 0, day = 17) => new Date(2026, 9, day, hours, minutes).toISOString();

const note = (path: string, title: string, updatedAt?: number): HomeNote => ({
  path,
  title,
  lede: `${title} lede`,
  tags: [],
  ...(updatedAt === undefined ? {} : { updatedAt }),
});
const folder = (path: string): HomeFolder => ({ kind: "folder", path, title: path, notes: 1, folders: 0, shared: false });

const NOTES = [
  note("inbox/old-idea.md", "Old idea", new Date(2026, 9, 12).getTime()),
  note("inbox/sermon.md", "Sermon thoughts", new Date(2026, 9, 17, 11, 42).getTime()),
  note("inbox/inner/deeper.md", "Deeper"),
  note("2-areas/preaching/advent.md", "Advent series"),
  note("projects/dc-chapter.md", "DC chapter"),
  note("projects/moved-twice.md", "Moved twice"),
  note("3-resources/psalm-23.md", "Psalm 23"),
];

const moved = (when: string, moves: [string, string][], who: Partial<InboxActivity> = {}): InboxActivity => ({
  at: when,
  kind: "moved",
  by: "@nora",
  via: null,
  moves,
  ...who,
});

function inbox(
  entries: InboxActivity[],
  folders: HomeFolder[] = [],
  openMost: HomeFolder[] = [],
  extra: Partial<Parameters<typeof buildInbox>[0]> = {},
) {
  return buildInbox({
    notes: NOTES,
    ...extra,
    home: { folders, openMost: openMost as never },
    entries,
    isMe: (by) => by === "@nora",
    now: NOW,
  });
}

const wrote = (when: string, paths: string[], who: Partial<InboxActivity> = {}): InboxActivity => ({
  at: when,
  kind: "revised",
  by: "@nora",
  via: null,
  paths,
  ...who,
});

describe("the notes people wrote by hand", () => {
  test("are only the notes your own hand changed, newest first, from any folder", () => {
    const { groups } = inbox([
      wrote(at(9), ["inbox/sermon.md"]),
      wrote(at(10), ["projects/dc-chapter.md"], { via: "Context (this app)" }),
      // A teammate's hand in a shared workspace is not yours (Dev2, 2026-10-18).
      wrote(at(10, 30), ["3-resources/psalm-23.md"], { by: "@tess" }),
      wrote(at(11), ["2-areas/preaching/advent.md"], { via: "Claude" }),
      wrote(at(12), ["inbox/old-idea.md"], { via: "Tex", kind: "added" }),
    ]);
    expect(groups.map((group) => [group.label, group.notes.map((row) => [row.title, row.folder])])).toEqual([
      ["Today", [["DC chapter", "projects"], ["Sermon thoughts", "inbox"]]],
    ]);
  });

  test("are dated by the hand's last edit, not by an AI's later write", () => {
    const edits = humanEdits(
      [wrote(at(9, 0, 1), ["projects/dc-chapter.md"]), wrote(at(12), ["projects/dc-chapter.md"], { via: "Claude" })],
      [],
      (by) => by === "@nora",
    );
    expect(edits.get("projects/dc-chapter.md")).toBe(Date.parse(at(9, 0, 1)));
  });

  test("keep a note a person wrote after an agent filed it", () => {
    const { groups } = inbox([
      wrote(at(9), ["inbox/advent.md"]),
      moved(at(10), [["inbox/advent.md", "2-areas/preaching/advent.md"]], { via: "Tex" }),
    ]);
    expect(groups[0]?.notes.map((row) => [row.path, row.folder])).toEqual([["2-areas/preaching/advent.md", "preaching"]]);
  });

  test("include what this person's app marked edited, and not what they only opened", () => {
    const { groups } = inbox([], [], [], {
      recents: [
        { path: "projects/moved-twice.md", at: new Date(2026, 9, 2).getTime(), kind: "edited" },
        { path: "projects/dc-chapter.md", at: NOW, kind: "opened" },
        // Edited on the 3rd, opened since: still dated by the edit (owner, 2026-10-30).
        { path: "inbox/sermon.md", at: NOW, kind: "opened", editedAt: new Date(2026, 9, 3).getTime() },
      ],
    });
    expect(groups.map((group) => [group.label, group.notes.map((row) => row.title)])).toEqual([
      ["Previous 30 Days", ["Sermon thoughts", "Moved twice"]],
    ]);
  });

  test("leave pinned notes to Pinned, which says where each is", () => {
    const result = inbox([wrote(at(9), ["inbox/sermon.md"])], [], [], {
      pins: [
        { path: "inbox/sermon.md", kind: "note" },
        { path: "2-areas/preaching/advent.md", kind: "note" },
        { path: "2-areas", kind: "folder" },
      ],
    });
    expect(result.pinned.map((row) => [row.title, row.folder])).toEqual([
      ["Sermon thoughts", "inbox"],
      ["Advent series", "preaching"],
    ]);
    expect(result.groups).toEqual([]);
  });

  describe("leave mail to the Mail tab (Dev, 2026-12-27)", () => {
    const MAIL = ["inbox/mail/direct/pos-3--pos-9.md", "bots/nora/quill/mail/hermes.md", "2-areas/finance/mail/nora.md", "projects/harbor/mail.md", "inbox/mail/groups/crew.md", "mail/direct/pos-1--pos-2.md", "mail/ada.md"];
    const withMail = [...NOTES, ...MAIL.map((path) => note(path, `Mail in ${path}`, NOW))];
    const shown = (entries: InboxActivity[], extra = {}) => inbox(entries, [], [], { notes: withMail, ...extra }).groups.flatMap((group) => group.notes.map((each) => each.path));

    test("a tidy of mail written under your name is not a note you wrote", () => {
      expect(shown([wrote(at(12, 50), MAIL), wrote(at(9), ["projects/dc-chapter.md"])])).toEqual(["projects/dc-chapter.md"]);
    });

    test("nothing but mail is no hand edit, and the newest notes that stand in hold none either", () => {
      const paths = shown([wrote(at(12, 50), MAIL)]);
      expect(paths).toContain("inbox/sermon.md");
      expect(paths.filter((path) => MAIL.includes(path))).toEqual([]);
    });

    test("one you pinned stays pinned, and a note only named for mail is a note", () => {
      const named = [note("projects/mail-plan.md", "Mail plan"), note("3-resources/mail/templates/letter.md", "Letter")];
      const page = inbox([wrote(at(9), named.map((each) => each.path))], [], [], { notes: [...withMail, ...named], pins: [{ path: MAIL[0]!, kind: "note" }] });
      expect(page.pinned.map((each) => each.path)).toEqual([MAIL[0]]);
      expect(page.groups.flatMap((group) => group.notes.map((each) => each.path))).toEqual(["3-resources/mail/templates/letter.md", "projects/mail-plan.md"]);
    });
  });

  test("fall back to the newest notes when no hand edit is known, never an empty page over notes", () => {
    // Urkel's audit (2026-12-01): a phone said "Nothing you've handwritten yet"
    // over an account with 101 notes an import and agents wrote.
    const { groups } = inbox([wrote(at(12), ["projects/dc-chapter.md"], { via: "Claude" })]);
    // The agent's write counts here too: the stand-in is the newest notes by any hand (Steve Jobs, 2026-12-02).
    expect(groups.map((group) => [group.label, group.notes.map((row) => row.title)])).toEqual([
      ["Today", ["DC chapter", "Sermon thoughts"]],
      ["Previous 7 Days", ["Old idea"]],
    ]);
  });

  test("a phone that knows only the top folder's notes still lists the newest writes, by their names", () => {
    // Urkel's re-check (2026-12-02): 101 notes in 19 folders and still "Nothing you've handwritten yet".
    // The phone had listed no folder's notes yet, and only an agent had written.
    const { groups } = buildInbox({
      notes: [],
      home: { folders: [], openMost: [] as never },
      entries: [wrote(at(12), ["projects/dc-chapter.md"], { by: "@nora", via: "Claude" }), moved(at(13), [["projects/dc-chapter.md", "projects/dc.md"]])],
      isMe: () => true,
      now: NOW,
    });
    expect(groups.map((group) => [group.label, group.notes.map((row) => [row.title, row.path])])).toEqual([["Today", [["dc", "projects/dc.md"]]]]);
  });

  test("a hand edit to a note the phone hasn't listed doesn't hide the rest", () => {
    // The looker's own Recent names one note no listing holds: the page still falls back.
    const { groups } = inbox([], [], [], { recents: [{ path: "gone/elsewhere.md", kind: "edited", at: NOW - 1000 } as never] });
    expect(groups.map((group) => group.notes.map((row) => row.title))).toEqual([["Sermon thoughts"], ["Old idea"]]);
  });

  test("the page is empty only when there's truly nothing", () => {
    const { groups } = buildInbox({ notes: [], home: { folders: [], openMost: [] as never }, entries: [], isMe: () => true, now: NOW });
    expect(groups).toEqual([]);
  });

  test("the fallback keeps the page short: the 50 newest", () => {
    const many = Array.from({ length: 120 }, (_, n) => note(`projects/n${n}.md`, `N${n}`, NOW - n * 60_000));
    const { groups } = buildInbox({ notes: many, home: { folders: [], openMost: [] as never }, entries: [], isMe: () => true, now: NOW });
    const rows = groups.flatMap((group) => group.notes);
    expect(rows).toHaveLength(50);
    expect(rows[0]?.title).toBe("N0");
  });

  test("the headings are Apple Notes' own", () => {
    expect(inboxGroupOf(new Date(2026, 9, 17, 1).getTime(), NOW)).toBe("Today");
    expect(inboxGroupOf(new Date(2026, 9, 16).getTime(), NOW)).toBe("Yesterday");
    expect(inboxGroupOf(new Date(2026, 9, 12).getTime(), NOW)).toBe("Previous 7 Days");
    expect(inboxGroupOf(new Date(2026, 8, 20).getTime(), NOW)).toBe("Previous 30 Days");
    expect(inboxGroupOf(new Date(2026, 7, 3).getTime(), NOW)).toBe("August");
    expect(inboxGroupOf(new Date(2025, 11, 3).getTime(), NOW)).toBe("2025");
  });
});

describe("filed today", () => {
  test("lists a note moved out of the Inbox today, where it went and who moved it", () => {
    const filed = inbox([
      moved(at(9), [["inbox/advent.md", "2-areas/preaching/advent.md"]], { via: "Tex" }),
      moved(at(10), [["inbox/dc.md", "projects/dc-chapter.md"]]),
    ]).filed;
    expect(filed.map((row) => [row.title, row.place, row.who])).toEqual([
      ["DC chapter", "projects", "you"],
      ["Advent series", "areas › preaching", "Tex"],
    ]);
  });

  test("leaves out yesterday, moves between other folders, and moves within the Inbox", () => {
    const filed = inbox([
      moved(at(9, 0, 16), [["inbox/advent.md", "2-areas/preaching/advent.md"]]),
      moved(at(9), [["2-areas/dc.md", "projects/dc-chapter.md"]]),
      moved(at(9), [["inbox/x.md", "inbox/old-idea.md"]]),
      { at: at(9), kind: "edited", by: "@nora", via: null },
    ]).filed;
    expect(filed).toEqual([]);
  });

  test("draws a note where it is now, once, and not at all once it is gone", () => {
    const filed = inbox([
      moved(at(12), [["inbox/twice.md", "projects/moved-twice.md"]]),
      moved(at(11), [["inbox/twice.md", "projects/moved-twice.md"]]),
      moved(at(10), [["inbox/gone.md", "projects/deleted-since.md"]]),
    ]).filed;
    expect(filed.map((row) => row.path)).toEqual(["projects/moved-twice.md"]);
  });

  test("a move made in the app itself is yours, not the app's", () => {
    const filed = inbox([moved(at(9), [["inbox/dc.md", "projects/dc-chapter.md"]], { via: CONSOLE_CLIENT_NAME })]).filed;
    expect(filed[0]?.who).toBe("you");
  });

  test("names someone else by handle", () => {
    const filed = inbox([moved(at(9), [["inbox/dc.md", "projects/dc-chapter.md"]], { by: "@tess" })]).filed;
    expect(filed[0]?.who).toBe("@tess");
  });
});

describe("the folder row", () => {
  test("is every top-level folder: the Inbox first, pinned, opened most, the rest, Archive last", () => {
    const folders = ["inbox", "projects", "2-areas", "3-resources", "4-archive", "5-a", "6-b", "7-c", "2-areas/x"].map(folder);
    const row = inbox([], folders, [folder("3-resources"), folder("2-areas/preaching")], {
      pins: [{ path: "6-b", kind: "folder" }],
    }).folders;
    expect(row.map((each) => each.path)).toEqual([
      "inbox",
      "6-b",
      "3-resources",
      "projects",
      "2-areas",
      "5-a",
      "7-c",
      "4-archive",
    ]);
  });
});

describe("the words", () => {
  test("place is every folder above the note, by its own name", () => {
    expect(placeOf("2-areas/people/ana/notes.md")).toBe("areas › people › ana");
  });

  test("when reads as board 1 does", () => {
    expect(inboxWhen(new Date(2026, 9, 17, 9, 5).getTime(), NOW)).toBe("9:05");
    expect(inboxWhen(new Date(2026, 9, 16, 9).getTime(), NOW)).toBe("Yesterday");
    expect(inboxWhen(new Date(2026, 9, 13, 9).getTime(), NOW)).toBe("Tuesday");
    expect(inboxWhen(new Date(2026, 8, 12, 9).getTime(), NOW)).toBe("Sep 12");
    expect(inboxWhen(new Date(2025, 8, 12, 9).getTime(), NOW)).toBe("Sep 12, 2025");
  });
});

test("a note only an AI client wrote is asked for too, since the page may fall back to the newest", () => {
  const entries: InboxActivity[] = [{ at: "2026-10-17T10:00:00Z", kind: "revised", by: "@nora", via: "Some Client", paths: ["work/made.md"] }];
  expect(humanEdits(entries, [], () => true).size).toBe(0);
  expect(inboxPaths([], [], entries)).toEqual(["work/made.md"]);
});
