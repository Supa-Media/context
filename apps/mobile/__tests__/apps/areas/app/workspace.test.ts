/**
 * @jest-environment jsdom
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act } from "react";
import { useAreasAppSlot } from "../../../../features/console/files/folderPage/areasSlotHere";
import { rebuiltAreas } from "../../../../features/console/files/folderPage/areas/rebuiltSwitch";
import { forgetPageCache } from "../../../../features/console/files/folderPage/pageCache";
import type { FolderPageHost } from "../../../../features/console/files/folderPage/useFolderPage";
import { setJobFoldersNow } from "../../../../features/console/files/jobIcons/jobFoldersNow";
import type { FolderListing } from "../../../../features/console/files/types";
import { parseFormBlocks, renderResponsesFile } from "../../../../../mcp/src/forms.js";
import { close, isOff, one, press, show, type, valueOf, words } from "./given";

jest.mock("../../../../features/console/ConsoleDataContext", () => ({
  ...(jest.requireActual("../../../../features/console/ConsoleDataContext") as object),
  useOptionalConsoleData: () => ({
    demo: true, contexts: [], selectedContextId: null,
    contextPlugins: { state: "ready", settingsError: null, plugins: [{ id: "context-app-areas", enabled: true }] },
  }),
}));
jest.mock("convex/react", () => ({
  useQuery: () => [], useAction: () => async () => ({ ok: true, status: 200 }),
  useMutation: () => async () => null, useConvex: () => ({}),
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}));
jest.mock("../../../../features/agent/useConsoleGrant", () => ({
  useConsoleGrant: () => async () => { throw new Error("Offline"); },
}));

const data = "data/pulse";
const path = data + "/about.md";
const listings = {
  listingOf: (folder: string) => {
    const target = folder === "data" ? data : folder === data ? path : null;
    if (!target) return undefined;
    return { path: folder, folderDefault: "team", truncated: false, manifestUsable: true, entries: [{
      path: target, kind: target === data ? "folder" : "file", name: target.slice(folder.length + 1),
      visibility: "team", inherited: "team", exception: false, readOnly: false,
    }] } as FolderListing;
  },
  loadListing: () => undefined,
};
function Slot({ host }: { host: FolderPageHost }) {
  return useAreasAppSlot(false, {
    host, listings, selected: "areas", onSelect: () => undefined, submit: async () => ({ ok: false, message: "Offline" }),
  });
}

function writer(workspaceId: string, save: () => Promise<null>): FolderPageHost {
  return {
    workspaceId, people: [], botOwnerHandle: "@quartz",
    source: {
      load: async (folder) => ({
        notes: folder === "areas" ? [{ path: "areas/pond/about.md", properties: { area: "true" } }] : [],
        complete: true,
      }),
      setProperties: save, setProperty: save,
    },
  };
}

afterEach(() => {
  close();
  forgetPageCache();
  rebuiltAreas.forced = null;
});

beforeEach(() => {
  rebuiltAreas.forced = true;
  setJobFoldersNow({ inbox: "inbox", archive: "archive", projects: "projects", areas: "areas", data: "data" });
});

test("a pending area belongs only to the workspace that created it", async () => {
  let finish!: (answer: null) => void;
  const pending = new Promise<null>((resolve) => { finish = resolve; });
  const first = jest.fn(() => pending);
  const second = jest.fn(async () => null);
  await show(Slot, { host: writer("first", first) });
  await press(one("areas-home-add"));
  await type("new-area-name", "Garden");
  await press(one("new-area-done"));
  expect(first).toHaveBeenCalledTimes(1);
  await show(Slot, { host: writer("second", second) });
  expect(words("areas-home")).toContain("Pond");
  expect(words("areas-home")).not.toContain("Garden");
  await act(async () => finish(null));
  expect(words("areas-home")).not.toContain("Garden");
  expect(second).not.toHaveBeenCalled();
});

test("Done on a later blank visit closes without making an area", async () => {
  const save = jest.fn(async () => null);
  await show(Slot, { host: writer("first", save) });
  await press(one("areas-home-add"));
  expect(isOff("new-area-done")).toBe(false);
  await press(one("new-area-done"));
  expect(words("areas-home")).toContain("Pond");
  expect(save).not.toHaveBeenCalled();
});

const form = [
  "```form", "id: pulse", "responses: data/pulse/answers.csv", "layout: table", "submit: member", "fields:",
  "  - { name: standing, type: select, required: true, options: [Good, Slipping] }",
  "  - { name: happening, type: text, max: 600 }", "```",
].join("\n");

async function pond(create = async (_path: string, _text: string) => {}, reader = false) {
  const host = writer("pond", async () => null);
  const listeners = new Set<() => void>();
  let text = form;
  let paused = false;
  const config = (parseFormBlocks(form) as { config: unknown }[])[0]!.config;
  let sheet: string | null = (renderResponsesFile as (config: unknown, rows: unknown[]) => string)(config, [{
    id: "r-00000001", by: "@finch", at: new Date().toISOString(), votes: [],
    values: { standing: "Good", happening: "Quiet pond." },
  }]);
  const submit = jest.fn(async () => ({ ok: true, message: "Sent" }));
  const onSelect = jest.fn((_path: string) => {});
  const editor = {
    ...host,
    source: {
      ...host.source,
      readBody: async (at: string) => {
        const body = at === path ? text : at === data + "/answers.csv" ? sheet : null;
        return body ? { text: body, encrypted: false } : null;
      },
      subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
      load: async (folder: string) => folder === "areas" ? host.source.load(folder, true) : {
        complete: true, notes: [{ path, properties: {
          source: "check-in", areas: ["areas/pond"], every: "week", on: "Monday", asks: ["@quartz"], paused: String(paused),
        } }],
      },
    },
    tasks: {
      io: {
        create, move: async () => undefined, setProperties: async () => null,
        edit: async (_path: string, change: (body: string) => string | null) => {
          text = change(text) ?? text;
          return null;
        },
      },
      say: () => {}, refresh: () => {},
    },
  } as unknown as FolderPageHost;
  const visible: FolderPageHost = reader ? {
    workspaceId: host.workspaceId, botOwnerHandle: host.botOwnerHandle, people: [],
    source: { load: editor.source.load, subscribe: editor.source.subscribe!, readBody: editor.source.readBody! },
  } : editor;
  function View() {
    return useAreasAppSlot(false, { host: visible, listings, selected: reader ? "areas" : "areas/pond", submit, onSelect });
  }
  await show(View, {});
  return {
    hideSheet: () => { sheet = null; }, submit, onSelect, body: () => text,
    replace: (next: string) => { text = next; },
    update: async (pause: boolean) => {
      paused = pause;
      await act(async () => { listeners.forEach((fn) => fn()); });
    },
  };
}

test.each(["changed", "paused"])("a %s check-in never takes a quick reply started earlier", async (reason) => {
  const w = await pond();
  await press(one("area-say-Good"));
  await type("area-say-words", "The lilies opened.");
  if (reason === "changed") w.replace(form.replace("happening", "cost"));
  await w.update(reason === "paused");
  if (reason === "changed") await press(one("area-say-send"));
  expect(w.submit).not.toHaveBeenCalled();
  expect(valueOf("area-say-words")).toBe("The lilies opened.");
  expect(words("area-say")).toContain("changed");
});

async function question() {
  await press(one("area-check-in-data/pulse"));
  await press(one("check-in-add-question"));
  await type("check-in-ask-words", "How many lilies?");
}

test("a question started on one form never gets appended to its replacement", async () => {
  const w = await pond();
  await question();
  const replacement = form.replace("id: pulse", "id: replacement");
  w.replace(replacement);
  await press(one("check-in-ask-save"));
  expect(w.body()).toBe(replacement);
  expect(valueOf("check-in-ask-words")).toBe("How many lilies?");
  expect(words("check-in-ask")).toContain("changed");
});

test("finishing a creation leaves a subsequently opened question draft in place", async () => {
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => { finish = resolve; });
  const w = await pond(() => pending);
  await press(one("area-add-check-in"));
  await question();
  await act(async () => finish());
  expect(w.onSelect).not.toHaveBeenCalled();
  expect(valueOf("check-in-ask-words")).toBe("How many lilies?");
});

test.each(["form", "sheet"])("an open reader flow stops showing answers when the %s disappears", async (part) => {
  const w = await pond(undefined, true);
  await press(one("areas-home-check-in"));
  expect(words("check-in-last")).toContain("Quiet pond.");
  if (part === "form") w.replace("");
  else w.hideSheet();
  await w.update(false);
  expect(document.body.textContent).not.toContain("Quiet pond.");
});
