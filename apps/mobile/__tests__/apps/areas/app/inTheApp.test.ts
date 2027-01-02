/**
 * @jest-environment jsdom
 */
/**
 * The Areas app where it opens: in the document slot, over a workspace's own notes. What a press writes is checked in the
 * notes themselves, so the page and the note can't come apart.
 */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";

let mockView: unknown;
jest.mock("../../../../features/console/ConsoleDataContext", () => ({
  ...(jest.requireActual("../../../../features/console/ConsoleDataContext") as object),
  useOptionalConsoleData: () => ({ demo: true, contexts: [], selectedContextId: null, contextPlugins: mockView }),
}));
jest.mock("convex/react", () => ({
  useQuery: () => [],
  useAction: () => async () => ({ ok: true, status: 200 }),
  useMutation: () => async () => null,
  useConvex: () => ({}),
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}));
jest.mock("../../../../features/agent/useConsoleGrant", () => ({
  useConsoleGrant: () => async () => {
    throw new Error("No gateway in a test");
  },
}));

import type { FormSubmission } from "../../../../features/console/files/formBlock";
import { useAreasAppSlot } from "../../../../features/console/files/folderPage/areasSlotHere";
import { useAreasAppSlot as noAreasSlot } from "../../../../features/console/files/folderPage/noAreas";
import { forgetPageCache } from "../../../../features/console/files/folderPage/pageCache";
import type { FolderPageHost } from "../../../../features/console/files/folderPage/useFolderPage";
import { setJobFoldersNow } from "../../../../features/console/files/jobIcons/jobFoldersNow";
import type { ListNote } from "../../../../features/console/files/listBlock/model";
import type { FileEntry, FolderListing } from "../../../../features/console/files/types";
import { parseFormBlocks, renderResponsesFile } from "../../../../../mcp/src/forms.js";
import { all, close, label, one, press, show, type, words } from "./given";

const switched = (enabled: boolean) => ({ state: "ready", settingsError: null, plugins: [{ id: "context-app-areas", enabled }] });
const FORM = ["```form", "id: team", "responses: data/team/answers.csv", "layout: table", "submit: member", "fields:", "  - { name: standing, type: select, required: true, options: [Good, Slipping] }", "  - { name: happening, type: text, max: 600 }", "```"].join("\n");
const config = (parseFormBlocks(FORM) as { config: unknown }[])[0]!.config;
type Row = { id: string; by: string; at: string; values: Record<string, string>; votes: string[] };
const START: ListNote[] = [
  { path: "areas/about.md", properties: {} },
  { path: "areas/search/about.md", properties: { area: "true", good: "Good means people find it.", metrics: ["Found first, target at least 80%"] } },
  { path: "areas/search/plan.md", properties: {} },
  { path: "areas/search/drafts/note.md", properties: {} },
  { path: "areas/team/about.md", properties: { area: "true" } },
  { path: "data/team/about.md", properties: { title: "Team check-in", source: "check-in", areas: ["areas/team"], every: "week", on: "Monday", asks: ["@ada"] } },
  { path: "projects/short-form/about.md", properties: { status: "in progress", area: "areas/team" } },
];

/** A workspace in memory: what is written is there the next time it is read. */
function world({ edits = true } = {}) {
  let notes = START;
  const rows: Row[] = [];
  const files = new Map([["data/team/about.md", `# Team check-in\n\nA short look.\n\n${FORM}\n`], ["areas/search/metrics.csv", "metric,value,date\nFound first,70%,2026-12-01\nFound first,84%,2026-12-20\n"]]);
  const made: { path: string; text: string }[] = [];
  const sent: { path: string | undefined; submission: FormSubmission }[] = [];
  const went: string[] = [];
  const said: string[] = [];
  let refusal: string | null = null;
  const listeners = new Set<() => void>();
  const write = async (path: string, changes: readonly (readonly [string, string | readonly string[] | null])[]) => {
    if (refusal !== null) return refusal;
    const was = notes.find((each) => each.path === path) ?? { path, properties: {} };
    const properties = { ...was.properties } as Record<string, string | readonly string[]>;
    for (const [key, value] of changes) {
      if (value === null) delete properties[key];
      else properties[key] = value;
    }
    notes = [...notes.filter((each) => each.path !== path), { ...was, properties } as ListNote];
    listeners.forEach((each) => each());
    return null;
  };
  const host = {
    workspaceId: "ws_test",
    people: [],
    botOwnerHandle: "@ada",
    source: {
      load: async (folder: string, subfolders: boolean) => ({ notes: notes.filter(({ path }) => path.startsWith(`${folder}/`) && (subfolders || !path.slice(folder.length + 1).includes("/"))), complete: true }),
      readBody: async (path: string) => {
        if (path === "data/team/answers.csv") return rows.length === 0 ? null : { text: (renderResponsesFile as (c: unknown, r: unknown) => string)(config, rows), encrypted: false };
        const text = files.get(path);
        return text === undefined ? null : { text, encrypted: false };
      },
      subscribe: (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener)),
      ...(edits ? { setProperties: write, setProperty: (path: string, key: string, value: string | null) => write(path, [[key, value]]) } : {}),
    },
    ...(edits
      ? {
          tasks: {
            io: {
              create: async (path: string, text: string) => void made.push({ path, text }),
              move: async () => undefined,
              setProperties: write,
              edit: async (path: string, change: (text: string) => string | null) => {
                const next = change(files.get(path)!);
                if (next !== null) files.set(path, next);
                return refusal;
              },
            },
            say: (message: string) => void said.push(message),
            refresh: () => undefined,
          },
        }
      : {}),
  } as unknown as FolderPageHost;
  const submit = async (submission: FormSubmission, path?: string) => {
    sent.push({ path, submission });
    if (refusal !== null) return { ok: false, message: refusal };
    rows.push({ id: `r-0000000${rows.length + 1}`, by: "@ada", at: new Date().toISOString(), values: Object.fromEntries(submission.values.map(({ field, value }) => [field, value])), votes: [] });
    return { ok: true, message: "Sent. Thank you!" };
  };
  return { host, submit, made, sent, went, said, files, refuse: (why: string | null) => void (refusal = why), properties: (path: string) => notes.find((each) => each.path === path)?.properties };
}

const entry = (path: string, kind: "file" | "folder" = "file"): FileEntry => ({ kind, path, name: path.slice(path.lastIndexOf("/") + 1), visibility: "team", inherited: "team", exception: false, readOnly: false });
const LISTINGS: Record<string, FolderListing> = Object.fromEntries(
  ([["areas", [entry("areas/search", "folder"), entry("areas/team", "folder"), entry("areas/bare", "folder")]], ["data", [entry("data/team", "folder"), entry("data/metrics", "folder")]], ["data/team", [entry("data/team/about.md")]], ["data/metrics", []]] as const).map(([path, entries]) => [path, { path, folderDefault: "team", truncated: false, manifestUsable: true, entries } as unknown as FolderListing]),
);
const listings = { listingOf: (path: string) => LISTINGS[path], loadListing: () => undefined };

type Given = { w: ReturnType<typeof world>; at: string | null; compact?: boolean; host?: boolean };
const Slot = ({ w, at, compact = false, host = true }: Given) =>
  useAreasAppSlot(compact, { host: host ? w.host : undefined, listings, selected: at, onSelect: (path: string) => void w.went.push(path), submit: w.submit }) ?? createElement("span", { "data-testid": "the-note" });
const settle = async () => {
  for (let i = 0; i < 10; i += 1) await act(async () => void (await new Promise((done) => setTimeout(done, 0))));
};
const open = async (at: string | null, w = world(), more: Partial<Given> = {}) => {
  await show(Slot, { w, at, ...more });
  await settle();
  return w;
};
const tap = async (id: string) => (await press(one(id)), await settle());

beforeEach(() => {
  mockView = switched(true);
  setJobFoldersNow({ inbox: "inbox", archive: "archive", projects: "projects", areas: "areas", data: "data" });
});
afterEach(() => {
  close();
  forgetPageCache();
});

describe("where it opens", () => {
  test("on the Areas folder and on an area, and nowhere else", async () => {
    const w = await open("areas");
    expect(all("areas-home")).toHaveLength(1);
    await open("areas/search", w);
    expect(words("area-page-good")).toBe("Good means people find it.");
    for (const at of [null, "", "projects", "areas/search/about.md", "areas/search/plan.md", "areas/search/drafts", "areas-old"]) {
      await open(at, w);
      expect([at, all("the-note").length]).toEqual([at, 1]);
    }
  });

  test("never with the app off, or nobody signed in", async () => {
    mockView = switched(false);
    const w = await open("areas", undefined, { compact: true });
    expect(all("the-note")).toHaveLength(1);
    mockView = switched(true);
    await open("areas", w, { host: false });
    expect(all("the-note")).toHaveLength(1);
    expect((noAreasSlot as (...given: unknown[]) => unknown)(false, {})).toBeNull();
  });

  test("never in a personal workspace, whose areas all have one owner", async () => {
    const w = world();
    Object.assign(w.host, { personal: true });
    for (const at of ["areas", "areas/search"]) {
      await open(at, w);
      expect([at, all("the-note").length]).toEqual([at, 1]);
    }
  });

  test("an area's folder, with its notes and routines, is one press away and ends when something else opens", async () => {
    for (const edits of [true, false]) {
      const w = await open("areas/search", world({ edits }));
      await tap("area-folder");
      expect(all("the-note")).toHaveLength(1);
      await open("areas", w);
      expect(all("areas-home")).toHaveLength(1);
      await open("areas/search", w);
      expect(all("area-page")).toHaveLength(1);
    }
  });

  test("a note opened from an area's folder comes back to that folder, and another area opens as itself", async () => {
    const w = await open("areas/search");
    await tap("area-folder");
    // The console hands the slot no host while a note is open.
    await open("areas/search/plan.md", w, { host: false });
    await open("areas/search", w);
    expect(all("the-note")).toHaveLength(1);
    Object.assign(w.host, { workspaceId: "ws_other" });
    await open("areas/search", w);
    expect(all("area-page")).toHaveLength(1);
    await open("areas/team", w);
    expect(all("area-page")).toHaveLength(1);
  });

  test("the whole folder, with the list, the chart and the workspace's goal, opens from the first page", async () => {
    const w = await open("areas");
    await tap("areas-home-folder");
    expect(all("the-note")).toHaveLength(1);
    await open("areas/search", w);
    await open("areas", w);
    expect(all("areas-home")).toHaveLength(1);
  });

  test("an area opens by its own address, from the list and a row", async () => {
    const w = await open("areas");
    await tap("areas-side-areas/search");
    await tap("areas-row-areas/team");
    await open("areas/team", w, { compact: true });
    expect(all("areas-side")).toHaveLength(0);
    expect(w.went).toEqual(["areas/search", "areas/team"]);
  });
});

describe("what it shows", () => {
  test("the numbers and what people said, from the notes", async () => {
    const w = await open("areas");
    expect(words("areas-row-areas/search")).toContain("84% aim 80%+");
    expect(words("areas-row-areas/team")).toContain("No check-in");
    expect(label("areas-home-check-in")).toBe("Check in, 1 waiting");
    await open("areas/team", w);
    expect(words("area-page-side")).toContain("Every Monday at 9:00 AM Asks ada");
    expect(words("area-page-side")).toMatch(/Projects short-form in progress Notes and routines$/i);
  });

  test("a reader can answer but change nothing", async () => {
    const w = await open("areas/team", world({ edits: false }));
    for (const id of ["area-page-edit", "area-add-number", "area-add-check-in", "areas-side-add", "area-add-good"]) expect([id, all(id).length]).toEqual([id, 0]);
    expect(all("area-say")).toHaveLength(1);
    await tap("area-check-in-data/team");
    for (const id of ["check-in-when", "check-in-add-question"]) expect([id, all(id).length]).toEqual([id, 0]);
    await open("areas", w);
    expect(all("areas-home-add")).toHaveLength(0);
  });
});

describe("answering", () => {
  test("checking in sends the form's own answer, in its own note, and the area moves", async () => {
    const w = await open("areas");
    await tap("areas-home-check-in");
    expect(words("check-in")).toContain("How’s Team?");
    await tap("check-in-standing-Slipping");
    await type("check-in-happening", "Two are away.");
    await tap("check-in-next");
    expect(w.sent).toEqual([{ path: "data/team/about.md", submission: { formId: "team", values: [{ field: "standing", value: "Slipping" }, { field: "happening", value: "Two are away." }] } }]);
    expect(words("check-in-done")).toMatch(/^That’s everything We’ll ask again (Monday|tomorrow)\. Done$/);
    await tap("check-in-finish");
    expect(words("areas-card-areas/team")).toContain("Two are away.");
    expect(label("areas-home-check-in")).toBe("Check in");
  });

  test("from the area's own page, and a refusal is said there", async () => {
    const w = await open("areas/team");
    w.refuse("You can’t answer this.");
    await tap("area-say-Good");
    await type("area-say-words", "All calm.");
    await tap("area-say-send");
    expect(words("area-say")).toContain("You can’t answer this.");
    w.refuse(null);
    await tap("area-say-send");
    expect(w.sent.at(-1)!.submission.values).toEqual([{ field: "standing", value: "Good" }, { field: "happening", value: "All calm." }]);
    expect(words("area-page-said")).toContain("All calm.");
    expect(words("area-page-state")).toBe("Doing fine");
  });
});

describe("who can answer", () => {
  test("a form for editors asks nothing of a reader", async () => {
    for (const [role, asked] of [["member", 1], ["editor", 0]] as const) {
      const w = world({ edits: false });
      w.files.set("data/team/about.md", w.files.get("data/team/about.md")!.replace("submit: member", `submit: ${role}`));
      await open("areas", w);
      expect([role, all("areas-home-check-in").length]).toEqual([role, asked]);
      await open("areas/team", w);
      expect([role, all("area-say").length]).toEqual([role, asked]);
    }
  });

  test("answers that are there and can't be read are never called none", async () => {
    const team = LISTINGS["data/team"]!.entries as FileEntry[];
    team.push(entry("data/team/answers.csv"));
    try {
      await open("areas");
      expect(all("areas-home-check-in")).toHaveLength(0);
    } finally {
      team.pop();
    }
  });

  test("an answer that was sent never comes back as half written", async () => {
    const w = world();
    let finish = () => {};
    const submit = w.submit;
    w.submit = async (...given) => (await new Promise<void>((done) => { finish = done; }), submit(...given));
    await open("areas/team", w);
    await tap("area-say-Good");
    await type("area-say-words", "All calm.");
    await tap("area-say-send");
    await open("areas/search", w);
    await act(async () => finish());
    await settle();
    await open("areas/team", w);
    expect((one("area-say-words") as HTMLInputElement).value).toBe("");
  });

  test("words half written are still there after looking at another area", async () => {
    const w = await open("areas/team");
    await type("area-say-words", "All calm.");
    await act(async () => void one("area-say-words").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(words("area-say")).toContain("Pick Good or Slipping first.");
    expect(w.sent).toEqual([]);
    await open("areas/search", w);
    await open("areas/team", w);
    await tap("area-say-Good");
    await tap("area-say-send");
    expect(w.sent.at(-1)!.submission.values).toEqual([{ field: "standing", value: "Good" }, { field: "happening", value: "All calm." }]);
  });
});

describe("changing", () => {
  test("a new area is a note", async () => {
    const w = await open("areas");
    await tap("areas-home-add");
    await type("new-area-name", "Garden");
    await type("new-area-good", "Good means green.");
    await tap("new-area-done");
    expect(w.properties("areas/garden/about.md")).toEqual({ area: "true", good: "Good means green." });
    expect(words("areas-row-areas/garden")).toContain("Garden");
  });

  test("a check-in is made as a note and opened as one", async () => {
    const w = await open("areas/search");
    await tap("area-add-check-in");
    expect(w.made.map((each) => each.path)).toEqual(["data/search-check-in/about.md"]);
    expect(w.made[0]!.text).toContain('  - "areas/search"');
    expect(w.went).toEqual(["data/search-check-in/about.md"]);
  });

  test("a check-in about a closed area isn't made where more people can read it", async () => {
    const found = LISTINGS.areas!.entries.find(({ path }) => path === "areas/search") as { visibility: string };
    found.visibility = "private";
    try {
      const w = await open("areas/search");
      await tap("area-add-check-in");
      expect(w.made).toEqual([]);
      expect(w.said.join()).toContain("can’t be kept there");
    } finally {
      found.visibility = "team";
    }
  });

  test("a question the answers kept so far can't take is refused, and the note stays as it was", async () => {
    const w = world();
    await w.submit({ formId: "team", values: [{ field: "standing", value: "Good" }] });
    const read = w.host.source.readBody!;
    w.host.source.readBody = async (path, how) => {
      const got = await read(path, how);
      return got && path.endsWith("answers.csv") ? { ...got, text: got.text.trim().split("\n").map((line, i) => `${line},${i ? "" : "Mood"}`).join("\n") } : got;
    };
    await open("areas/team", w);
    await tap("area-check-in-data/team");
    const before = w.files.get("data/team/about.md");
    await tap("check-in-add-question");
    await type("check-in-ask-words", "Mood?");
    await tap("check-in-ask-save");
    expect(words("check-in-ask")).toContain("can’t take another question");
    expect(w.files.get("data/team/about.md")).toBe(before);
    expect(words("check-in-note")).toContain("Team check-in");
  });

  test("its day, its pause and its questions change the note", async () => {
    const w = await open("areas/team");
    await tap("area-check-in-data/team");
    expect(words("check-in-note")).toContain("Team check-in");
    await tap("check-in-when");
    await tap("check-in-on");
    await tap("check-in-on-option-5");
    expect(w.properties("data/team/about.md")).toMatchObject({ every: "week", on: "Friday", at: "9:00 AM", asks: ["@ada"] });
    expect(words("check-in-details")).toContain("Every Friday at 9:00 AM");
    await tap("check-in-add-question");
    await type("check-in-ask-words", "How many are away?");
    await tap("check-in-ask-number");
    await tap("check-in-ask-save");
    expect(w.files.get("data/team/about.md")).toContain("How many are away?");
    expect(words("check-in-note")).toContain("How many are away? A number");
    await tap("check-in-more");
    await tap("check-in-pause");
    expect(w.properties("data/team/about.md")).toMatchObject({ paused: "true" });
    expect(words("check-in-details")).toContain("Paused");
    await tap("check-in-asks");
    expect(w.went).toEqual(["data/team/about.md"]);
  });

  test("another area's page never keeps what was open on the last one", async () => {
    const w = await open("areas/team");
    await tap("area-check-in-data/team");
    await open("areas/search", w);
    expect([all("check-in-note").length, all("area-page").length]).toEqual([0, 1]);
  });
});
