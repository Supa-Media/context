/**
 * @jest-environment jsdom
 *
 * The console's side of "show another app's things if they exist" (`features/sdk/together.ts`), with made-up rows.
 *
 * Sabotage, confirmed: each guard in that file taken out in turn (19 of them) fails a test here.
 */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { NotePage, NoteQueryInput } from "@context/sdk/data";
import { createParts, TogetherProvider } from "@context/sdk/together";
import { announceBucketWrite } from "../features/console/files/bucketWrites";
import { ReadCancelled } from "../features/console/files/folderReadQueue";
import type { ContextPluginsView } from "../features/console/plugins/contextPlugins";
import { LIST_SIGNAL_FLOOR_MS } from "../features/offline/folderListSource";
import { publishMirrorListed, publishMirrorNotesChanged } from "../features/offline/mirrorEvents";

const mockReport = jest.fn();
jest.mock("../features/observability/client", () => ({ reportError: (error: unknown) => mockReport(error) }));
let mockReachability = "online";
jest.mock("../features/offline/reachability", () => ({ useReachability: () => mockReachability }));
import { togetherData, togetherFault, togetherHost, useTogetherHost } from "../features/sdk/together";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const page = (...names: string[]): NotePage => ({
  kind: "noteQuery", nextCursor: null, rows: names.map((name) => ({ noteId: name, path: `work/${name}.md`, properties: { title: name } })),
});
const QUESTION: NoteQueryInput = { folder: "work", select: ["title"], limit: 5 };
const query = jest.fn<(input: NoteQueryInput) => Promise<NotePage>>();
let offline = false;
const reads = { queryNotes: query, isOffline: () => offline };

beforeEach(() => {
  jest.useFakeTimers();
  offline = false;
  mockReachability = "online";
  query.mockReset().mockResolvedValue(page("one"));
  mockReport.mockReset();
});
afterEach(() => {
  jest.useRealTimers();
});

describe("reading", () => {
  const answer = async (error: unknown) => {
    query.mockRejectedValue(error);
    return (await togetherData("w1", reads).data.ask([QUESTION]))[0];
  };

  test("answers every question in order, one failing on its own", async () => {
    query.mockImplementation(async ({ folder }) => {
      if (folder === "b") throw new Error("retry_query");
      return page(folder);
    });
    const answers = await togetherData("w1", reads).data.ask(["a", "b", "c"].map((folder) => ({ ...QUESTION, folder })));
    expect(answers).toEqual([{ page: page("a") }, { error: "retry_query" }, { page: page("c") }]);
  });

  test("a question about an app's index goes its own way, and is no answer where that isn't there", async () => {
    const offer = { offer: "garden.pickings", select: ["title"], limit: 5 };
    const queryOffer = jest.fn(async () => page("picked"));
    expect(await togetherData("w1", { ...reads, queryOffer }).data.ask([QUESTION, offer])).toEqual([{ page: page("one") }, { page: page("picked") }]);
    expect(queryOffer).toHaveBeenCalledWith(offer);
    expect(query).toHaveBeenCalledTimes(1);
    expect(await togetherData("w1", reads).data.ask([offer])).toEqual([{ error: "offline" }]);
  });

  test("no access is `refused`, and an error's own words never leave", async () => {
    expect(await answer(new Error("folder_query_refused"))).toEqual({ error: "refused" });
    expect(await answer(new Error("folder_too_large"))).toEqual({ error: "folder_too_large" });
    expect(await answer(new Error("Can't read work/secret plan.md"))).toEqual({ error: "unavailable" });
    expect(await answer("nothing")).toEqual({ error: "unavailable" });
    expect(await answer(new ReadCancelled())).toEqual({ error: "offline" });
    expect(await answer(new Error("note_query_unreached"))).toEqual({ error: "offline" });
    expect(await answer(new Error("note_query_unavailable"))).toEqual({ error: "note_query_unavailable" });
  });

  test("a read the connection was lost under is no answer, whatever it says", async () => {
    query.mockImplementation(async () => {
      offline = true;
      throw new Error("folder_query_refused");
    });
    expect(await togetherData("w1", reads).data.ask([QUESTION])).toEqual([{ error: "offline" }]);
  });

  test("offline, or in a console that can't query, nothing is sent", async () => {
    offline = true;
    expect(await togetherData("w1", reads).data.ask([QUESTION])).toEqual([{ error: "offline" }]);
    expect(await togetherData("w1", {}).data.ask([QUESTION])).toEqual([{ error: "offline" }]);
    expect(query).not.toHaveBeenCalled();
  });
});

describe("hearing what changed", () => {
  const stops: (() => void)[] = [];
  afterEach(() => {
    while (stops.length) stops.pop()!();
  });
  const listen = () => {
    const heard: (readonly string[] | null)[] = [];
    const { data, returned } = togetherData("w1", reads);
    const stop = data.subscribe((paths) => void heard.push(paths));
    stops.push(stop);
    return { heard, stop, data, returned };
  };

  test("a save here names its note, and another workspace's says nothing", () => {
    const { heard } = listen();
    announceBucketWrite({ workspaceId: "w2", path: "work/a.md" });
    publishMirrorListed("w2");
    expect(heard).toEqual([]);
    announceBucketWrite({ workspaceId: "w1", path: "work/a.md" });
    expect(heard).toEqual([["work/a.md"]]);
  });

  test("the background sync is heard at once, then once a wait, the last one kept", () => {
    const { heard } = listen();
    publishMirrorListed("w1");
    publishMirrorNotesChanged("w1");
    publishMirrorListed("w1");
    publishMirrorNotesChanged("w1");
    expect(heard).toEqual([null]);
    jest.advanceTimersByTime(LIST_SIGNAL_FLOOR_MS);
    expect(heard).toEqual([null, null]);
    jest.advanceTimersByTime(LIST_SIGNAL_FLOOR_MS * 3);
    expect(heard).toHaveLength(2);
  });

  test("offline it says nothing, so what is drawn stays", () => {
    const { heard, returned } = listen();
    offline = true;
    announceBucketWrite({ workspaceId: "w1", path: "work/a.md" });
    publishMirrorListed("w1");
    expect(heard).toEqual([]);
    offline = false;
    returned();
    expect(heard).toEqual([null]);
  });

  test("the last one to stop listening leaves nothing behind", () => {
    const { heard, stop, data } = listen();
    const other = jest.fn();
    const stopOther = data.subscribe(other);
    publishMirrorListed("w1");
    publishMirrorListed("w1");
    stop();
    stop();
    announceBucketWrite({ workspaceId: "w1", path: "work/a.md" });
    expect(other).toHaveBeenCalledTimes(2);
    stopOther();
    expect(jest.getTimerCount()).toBe(0);
    announceBucketWrite({ workspaceId: "w1", path: "work/a.md" });
    expect(heard).toHaveLength(1);
    expect(other).toHaveBeenCalledTimes(2);
  });
});

const folder = (path: string, role?: string) => ({ kind: "folder", path, name: path, ...(role ? { role } : {}) });
const LISTINGS = { "": { entries: [folder("work", "projects"), folder("areas", "areas")] } };
const app = (enabled: boolean) => ({ state: "ready", canManage: true, settingsError: null, plugins: [{ id: "context-app-garden", enabled }] }) as unknown as ContextPluginsView;

describe("what is here", () => {
  const { data } = togetherData("w1", reads);
  const host = (over: Partial<Parameters<typeof togetherHost>[0]> = {}) =>
    togetherHost({ data, listings: LISTINGS, role: "editor", plugins: app(true), buttons: {}, ...over });

  test("a folder is found by its job, whatever its name, and never guessed", () => {
    expect(host().folder("projects")).toBe("work");
    expect(host().folder("inbox")).toBeNull();
    expect(host({ listings: {} }).folder("projects")).toBeNull();
    expect(host().folder("work")).toBeNull();
    expect(host().folder("constructor")).toBeNull();
  });

  test("an app counts as on once the workspace's settings say so", () => {
    expect(host().appOn("garden")).toBe(true);
    expect(host({ plugins: app(false) }).appOn("garden")).toBe(false);
    expect(host({ plugins: { state: "loading" } }).appOn("garden")).toBe(false);
  });

  test("only who may edit here may use a button that writes", () => {
    expect(["owner", "editor", "member", undefined].map((role) => host({ role }).canWrite)).toEqual([true, true, false, false]);
  });

  test("a fault is told once a visit", () => {
    const fault = { part: "rows", name: "projects", why: "folder_too_large" } as const;
    togetherFault(fault);
    togetherFault(fault);
    expect(mockReport.mock.calls).toEqual([[new Error("together rows projects: folder_too_large")]]);
  });
});

describe("around a page", () => {
  const { IfRows } = createParts({ actions: {}, indexes: {}, folders: { projects: { columns: { title: { text: true }, meeting: { text: true, filter: true } } } } });
  const Page = ({ workspaceId }: { workspaceId?: string }) => createElement(TogetherProvider, {
    value: useTogetherHost({ workspaceId, reads, listings: LISTINGS, role: "member", plugins: undefined, buttons: NO_BUTTONS }),
  }, createElement(IfRows<"projects", "title">, {
    folder: "projects", where: { meeting: "M-1" }, select: ["title"], limit: 5, children: (rows) => rows.map(({ properties }) => properties.title).join(),
  }));
  const NO_BUTTONS = {};

  test("draws the rows, asks once, keeps them offline and asks again when the connection is back", async () => {
    jest.useRealTimers();
    const at = document.createElement("div");
    const root = createRoot(at);
    const show = async (workspaceId?: string) => {
      act(() => root.render(createElement(Page, { workspaceId })));
      await act(() => new Promise<void>((done) => setTimeout(done, 5)));
    };
    await show();
    expect(query).not.toHaveBeenCalled();
    await show("w1");
    expect(at.textContent).toBe("one");
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0]![0]).toMatchObject({ folder: "work", where: { meeting: { eq: "M-1" } }, limit: 5 });

    offline = true;
    mockReachability = "offline";
    await show("w1");
    expect(at.textContent).toBe("one");
    query.mockResolvedValue(page("one", "two"));
    offline = false;
    mockReachability = "online";
    await show("w1");
    expect(at.textContent).toBe("one,two");
    expect(query).toHaveBeenCalledTimes(2);
    act(() => root.unmount());
  });
});
