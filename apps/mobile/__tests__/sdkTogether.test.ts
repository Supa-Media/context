/**
 * @jest-environment jsdom
 *
 * One app shows another's things only if they are there (`packages/sdk/together.tsx`), drawn by two made-up apps:
 * Garden offers its beds and "Plant something"; Kitchen has a recipe page that shows both and needs neither.
 *
 * Sabotage, confirmed: each guard in `together.tsx` and `togetherAsk.ts` taken out in turn (24 of them) fails a test here.
 */
import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, lazy, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { NoteRow } from "@context/sdk/operations";
import {
  createParts, IfAction as RealIfAction, IfRows as RealIfRows, TogetherProvider, type FromNote, type TogetherData, type TogetherHost,
} from "@context/sdk/together";
import type { Answer } from "@context/sdk/togetherAsk";
import { togetherCases } from "@context/sdk/togetherCases";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// What `scripts/sdk-offers.mjs` would write for Garden, which once called "garden.plant" "garden.sow".
const offered = {
  actions: { "garden.plant": { permission: "notes.write", was: ["garden.sow"] }, "garden.look": { permission: "notes.read" } },
  folders: { beds: { columns: { title: { text: true }, crops: { list: true }, recipe: { text: true, filter: true } } } },
  indexes: { "garden.pickings": { columns: { title: { text: true }, weight: { text: true }, recipe: { text: true, filter: true } } } },
} as const;
const { IfAction, IfFolder, IfRows } = createParts(offered);
const kitchen = { uses: [{ id: "garden.plant" }, { folder: "beds" }] };

const RECIPE: FromNote & { id?: string } = { path: "recipes/soup.md", noteId: "n1", id: "KIT-1" };
const row = (name: string, properties: NoteRow["properties"]): NoteRow => ({ noteId: name, path: `beds/${name}.md`, properties });
const BEDS = [row("north", { title: "North", crops: ["leeks", "kale"] }), row("south", { title: "South", crops: "peas" })];

function RecipePage({ note = RECIPE, otherwise }: { note?: typeof RECIPE; otherwise?: ReactNode }) {
  return createElement("main", null,
    createElement("h1", null, "Soup"),
    createElement(IfFolder, { folder: "beds", otherwise, children: (path: string) => createElement("a", { href: path }, "Open the garden") }),
    createElement(IfRows<"beds", "title" | "crops">, {
      folder: "beds", where: { recipe: note.id }, sort: { title: "asc" }, select: ["title", "crops"], limit: 2, otherwise,
      children: (rows, more) => createElement("ul", null, ...rows.map((bed) =>
        createElement("li", { key: bed.noteId }, `${bed.properties.title ?? "Untitled"}: ${(bed.properties.crops ?? []).join(" and ")}`)), more ? "and more" : null),
    }),
    createElement(IfAction, { id: "garden.plant", from: note, otherwise }),
  );
}

const roots: Array<() => void> = [];
afterEach(() => {
  while (roots.length) roots.pop()?.();
  jest.restoreAllMocks();
});

async function draw(host: TogetherHost | null, page: ReactNode = createElement(RecipePage)) {
  const at = document.createElement("div");
  const root = createRoot(at);
  roots.push(() => act(() => root.unmount()));
  const show = (next: TogetherHost | null, what: ReactNode = page) => act(async () => root.render(createElement(TogetherProvider, { value: next }, what)));
  await show(host);
  return { at, show, root };
}

/** A garden whose answers the test gives by hand, and what was asked. */
function garden(over: Partial<TogetherHost> = {}) {
  const asked: { inputs: readonly { folder?: string; offer?: string; where?: unknown }[]; answer: (answers: readonly Answer[] | Error) => Promise<void> }[] = [];
  const listeners = new Set<(paths: readonly string[] | null) => void>();
  const data: TogetherData = {
    ask: (inputs) => new Promise((resolve, reject) => {
      asked.push({ inputs, answer: (answers) => act(async () => (answers instanceof Error ? reject(answers) : resolve(answers))) });
    }),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
  const onFault = jest.fn<TogetherHost["onFault"]>();
  const host: TogetherHost = {
    data, onFault, folder: (job) => (job === "beds" ? "beds" : null), appOn: () => true, canWrite: true,
    buttons: { "garden.plant": ({ from }) => createElement("button", null, `Plant something for ${from.path}`) }, ...over,
  };
  return { host, asked, onFault, listeners, changed: (paths: readonly string[] | null) => act(async () => listeners.forEach((hear) => hear(paths))) };
}
const page = (rows: NoteRow[], nextCursor: string | null = null): Answer => ({ page: { kind: "noteQuery", rows, nextCursor } });

const SOUP = "Soup";
const LINK = "Open the garden";
const LIST = "North: leeks and kaleSouth: peas";
const BUTTON = "Plant something for recipes/soup.md";

describe("a page with and without what it uses", () => {
  test("draws in every case, and only what is there", async () => {
    const cases = togetherCases(kitchen, { beds: BEDS });
    expect(cases.map(({ name }) => name)).toEqual(["with nothing it uses", "without garden.plant", "without beds", "with all it uses"]);
    const texts: Record<string, string | null> = {};
    for (const { name, host, faults } of cases) {
      texts[name] = (await draw(host)).at.textContent;
      expect(faults).toEqual([]);
    }
    expect(texts).toEqual({
      "with nothing it uses": SOUP,
      "without garden.plant": SOUP + LINK + LIST,
      "without beds": `${SOUP}garden.plant`,
      "with all it uses": `${SOUP}${LINK}${LIST}garden.plant`,
    });
  });

  test("with no host around it, everything is missing", async () => {
    expect((await draw(null)).at.textContent).toBe(SOUP);
  });

  test("the folder's rows and link don't need its app on; the button does", async () => {
    const { host, asked } = garden({ appOn: (app) => app !== "garden" });
    const { at } = await draw(host);
    await asked[0]!.answer([page(BEDS)]);
    expect(at.textContent).toBe(SOUP + LINK + LIST);
  });
});

describe("missing looks the same every time", () => {
  const otherwise = createElement("i", null, "-");
  const missing: [string, Answer[] | Error][] = [
    ["no rows", [page([])]],
    ["no access", [{ error: "refused" }]],
    ["a failed read", [{ error: "note_query_unavailable" }]],
    ["a read that never came back", new Error("offline")],
    ["an answer short of one", []],
  ];
  test.each(missing)("%s", async (name, answers) => {
    const { host, asked, onFault } = garden({ buttons: {} });
    const { at } = await draw(host, createElement(RecipePage, { otherwise }));
    // Nothing yet, and nothing standing in for it.
    expect(at.textContent).toBe(`${SOUP}${LINK}-`);
    await asked[0]!.answer(answers);
    expect(at.textContent).toBe(`${SOUP}${LINK}--`);
    // Only a fault is told. No access says nothing on the reader's device.
    expect(onFault).toHaveBeenCalledTimes(["no rows", "no access"].includes(name) ? 0 : 1);
  });

  test("a folder the reader can't see asks nothing at all", async () => {
    const { host, asked, onFault } = garden({ folder: () => null });
    const { at } = await draw(host, createElement(RecipePage, { otherwise }));
    expect(at.textContent).toBe(`${SOUP}--${BUTTON}`);
    expect(asked).toEqual([]);
    expect(onFault).not.toHaveBeenCalled();
  });

  test("a note with no ID matches no rows, never all of them", async () => {
    const { host, asked, onFault } = garden();
    const { at, show } = await draw(host, createElement(RecipePage, { note: { path: "recipes/soup.md" } }));
    expect(at.textContent).toBe(SOUP + LINK + BUTTON);
    await show(host, createElement(IfRows<"beds", "title">, { folder: "beds", where: { recipe: "KIT-1", title: { eq: undefined } }, select: ["title"], limit: 1, children: () => "rows" }));
    expect(at.textContent).toBe("");
    expect(asked).toEqual([]);
    expect(onFault).not.toHaveBeenCalled();
  });

  test("a question the page got wrong is told, and nothing is drawn", async () => {
    const { host, asked, onFault } = garden();
    const { at } = await draw(host, createElement(IfRows<"beds", "title">, { folder: "beds", where: { recipe: "KIT-1" }, select: ["title"], limit: 1000, children: () => "rows" }));
    expect(at.textContent).toBe("");
    expect(asked).toEqual([]);
    expect(onFault).toHaveBeenCalledWith({ part: "rows", name: "beds", why: "invalid_question" });
  });
});

describe("another app's button", () => {
  const button = (over: Partial<TogetherHost>, id: string = "garden.plant") =>
    draw(garden(over).host, createElement(IfAction, { id: id as "garden.plant", from: RECIPE })).then(({ at }) => at.textContent);

  test("needs its app on, in the build, and a reader who may use it", async () => {
    expect(await button({})).toBe(BUTTON);
    expect(await button({ appOn: () => false })).toBe("");
    expect(await button({ buttons: {} })).toBe("");
    expect(await button({ canWrite: false })).toBe("");
    const look = { buttons: { "garden.look": () => createElement("button", null, "Look") }, canWrite: false };
    expect(await button(look, "garden.look")).toBe("Look");
  });

  test("still works by a name it used to have, and is missing by one nobody offers", async () => {
    expect(await button({}, "garden.sow")).toBe(BUTTON);
    expect(await button({}, "garden.dig")).toBe("");
    expect(await button({}, "constructor")).toBe("");
  });

  test("that loads late draws nothing until it is there", async () => {
    let arrive = (_: { default: () => ReactNode }) => {};
    const Late = lazy(() => new Promise<{ default: () => ReactNode }>((resolve) => (arrive = resolve)));
    const { at } = await draw(garden({ buttons: { "garden.plant": Late as never } }).host, createElement(IfAction, { id: "garden.plant", from: RECIPE }));
    expect(at.textContent).toBe("");
    await act(async () => arrive({ default: () => createElement("button", null, "Plant") }));
    expect(at.textContent).toBe("Plant");
  });
});

test("a section that breaks goes alone, tells its kind of error and no words, and tries again with new rows", async () => {
  jest.spyOn(console, "error").mockImplementation(() => {});
  const { host, asked, onFault, changed } = garden({
    buttons: { "garden.plant": () => { throw new RangeError("secret words"); } },
  });
  const children = (rows: readonly { properties: { title?: string } }[]) => rows.map(({ properties }) => {
    if (properties.title === "North") throw new TypeError("secret words");
    return properties.title;
  });
  const { at } = await draw(host, createElement("main", null, "Soup",
    createElement(IfRows<"beds", "title">, { folder: "beds", where: { recipe: "KIT-1" }, select: ["title"], limit: 5, otherwise: "-", children }),
    createElement(IfAction, { id: "garden.plant", from: RECIPE, otherwise: createElement(() => { throw new Error("this too"); }) })));
  await asked[0]!.answer([page([BEDS[0]!])]);
  expect(at.textContent).toBe("Soup-");
  expect(onFault.mock.calls.map(([fault]) => fault)).toEqual([
    { part: "action", name: "garden.plant", why: "RangeError" }, { part: "rows", name: "beds", why: "TypeError" },
  ]);
  await changed(["beds/north.md"]);
  await asked[1]!.answer([page([BEDS[1]!])]);
  expect(at.textContent).toBe("SoupSouth");
});

describe("an app's index", () => {
  const list = createElement(IfRows<"garden.pickings", "title">, {
    index: "garden.pickings", where: { recipe: "KIT-1" }, select: ["title"], limit: 5, otherwise: "-",
    children: (found) => found.map(({ properties }) => properties.title).join(),
  });
  const picked = (name: string): NoteRow => ({ noteId: name, path: `2026/05/${name}.md`, properties: { title: name } });

  test("asks by its public name, only while the app is on", async () => {
    const { host, asked, onFault } = garden({ folder: () => null });
    const { at, show } = await draw(host, list);
    expect(asked[0]!.inputs).toEqual([{ offer: "garden.pickings", where: { recipe: { eq: "KIT-1" } }, sort: {}, select: ["title"], limit: 5 }]);
    await asked[0]!.answer([page([picked("leeks")])]);
    expect(at.textContent).toBe("leeks");
    await show({ ...host, appOn: (app) => app !== "garden" });
    expect(at.textContent).toBe("-");
    expect(asked).toHaveLength(1);
    expect(onFault).not.toHaveBeenCalled();
  });

  test("asks again when a row it shows changes or anything may have, and not at every save elsewhere", async () => {
    const { host, asked, changed } = garden();
    await draw(host, list);
    await asked[0]!.answer([page([picked("leeks")])]);
    await changed(["recipes/soup.md"]);
    expect(asked).toHaveLength(1);
    await changed(["2026/05/leeks.md"]);
    await asked[1]!.answer([{ error: "offline" }]);
    // Nobody answered, so the row is still shown and still listened for.
    await changed(["2026/05/leeks.md"]);
    await asked[2]!.answer([page([])]);
    await changed(["2026/05/leeks.md"]);
    expect(asked).toHaveLength(3);
    await changed(null);
    expect(asked).toHaveLength(4);
  });

  test("is one of the things a page is drawn without", async () => {
    const cases = togetherCases({ uses: [{ index: "garden.pickings" }] }, { "garden.pickings": [picked("leeks")] });
    const texts = [];
    for (const { host } of cases) texts.push((await draw(host, list)).at.textContent);
    expect([cases.map(({ name }) => name), texts]).toEqual([["with nothing it uses", "without garden.pickings", "with all it uses"], ["-", "-", "leeks"]]);
  });
});

test("rows stay while nobody answers, and go when the reader is refused", async () => {
  const { host, asked, onFault, changed } = garden({ buttons: {} });
  const { at } = await draw(host);
  await asked[0]!.answer([page(BEDS)]);
  await changed(null);
  await asked[1]!.answer([{ error: "offline" }]);
  expect(at.textContent).toBe(SOUP + LINK + LIST);
  expect(onFault).not.toHaveBeenCalled();
  await changed(null);
  await asked[2]!.answer([{ error: "note_query_unavailable" }]);
  expect(at.textContent).toBe(SOUP + LINK + LIST);
  expect(onFault.mock.calls).toEqual([[{ part: "rows", name: "beds", why: "note_query_unavailable" }]]);
  await changed(null);
  await asked[3]!.answer([{ error: "refused" }]);
  expect(at.textContent).toBe(SOUP + LINK);
  await changed(null);
  await asked[4]!.answer([{ error: "offline" }]);
  expect(at.textContent).toBe(SOUP + LINK);
  expect(onFault).toHaveBeenCalledTimes(1);
});

describe("what a page costs", () => {
  const rows = (recipe: string, key: string) => createElement(IfRows<"beds", "title">, {
    key, folder: "beds", where: { recipe }, select: ["title"], limit: 5, children: (found) => found.map(({ properties }) => properties.title).join(),
  });

  test("its questions go in one request, the same one once, and each gets its own answer", async () => {
    const { host, asked, onFault } = garden();
    const { at } = await draw(host, [rows("a", "1"), rows("b", "2"), rows("a", "3"), rows("c", "4")]);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.inputs.map(({ where }) => where)).toEqual([{ recipe: { eq: "a" } }, { recipe: { eq: "b" } }, { recipe: { eq: "c" } }]);
    await asked[0]!.answer([page([BEDS[0]!]), { error: "refused" }, page([BEDS[1]!])]);
    expect(at.textContent).toBe("NorthNorthSouth");
    expect(onFault).not.toHaveBeenCalled();
  });

  test("no request carries more than eight, and they go one after another", async () => {
    const { host, asked } = garden();
    await draw(host, Array.from({ length: 9 }, (_, n) => rows(String(n), String(n))));
    expect(asked.map(({ inputs }) => inputs.length)).toEqual([8]);
    await asked[0]!.answer([]);
    expect(asked.map(({ inputs }) => inputs.length)).toEqual([8, 1]);
  });

  test("only a question told to ask again is asked again, and not for ever", async () => {
    const { host, asked, onFault } = garden();
    const { at } = await draw(host, [rows("a", "1"), rows("b", "2")]);
    await asked[0]!.answer([{ error: "retry_query" }, page([BEDS[1]!])]);
    expect(at.textContent).toBe("South");
    expect(asked[1]!.inputs.map(({ where }) => where)).toEqual([{ recipe: { eq: "a" } }]);
    await asked[1]!.answer([{ error: "retry_query" }]);
    jest.useFakeTimers({ doNotFake: ["queueMicrotask"] });
    try {
      await asked[2]!.answer([{ error: "retry_query" }]);
      // A workspace still being got ready is no fault. It is asked again in a while, three times each.
      expect(asked).toHaveLength(3);
      for (let wait = 1; wait <= 10; wait += 1) {
        await act(async () => void jest.advanceTimersByTime(2_999));
        expect(asked).toHaveLength(3 * wait);
        await act(async () => void jest.advanceTimersByTime(1));
        expect(onFault).not.toHaveBeenCalled();
        for (let tries = 0; tries < 3; tries += 1) await asked.at(-1)!.answer([{ error: "retry_query" }]);
      }
      await act(async () => void jest.advanceTimersByTime(60_000));
      expect(asked).toHaveLength(33);
      expect(onFault).toHaveBeenCalledWith({ part: "rows", name: "beds", why: "retry_query" });
    } finally {
      jest.useRealTimers();
    }
  });

  test("rows stay while the workspace is got ready, and nothing is asked once the page is gone", async () => {
    const { host, asked, changed, onFault } = garden();
    const { at, show } = await draw(host, rows("a", "1"));
    await asked[0]!.answer([page([BEDS[0]!])]);
    jest.useFakeTimers({ doNotFake: ["queueMicrotask"] });
    try {
      await changed(null);
      for (let tries = 0; tries < 3; tries += 1) await asked.at(-1)!.answer([{ error: "retry_query" }]);
      expect(at.textContent).toBe("North");
      // A change meanwhile asks at once, and once.
      await changed(null);
      expect(asked).toHaveLength(5);
      await asked[4]!.answer([page([BEDS[1]!])]);
      expect(at.textContent).toBe("South");
      await act(async () => void jest.advanceTimersByTime(60_000));
      expect(asked).toHaveLength(5);
      await changed(null);
      for (let tries = 0; tries < 3; tries += 1) await asked.at(-1)!.answer([{ error: "retry_query" }]);
      await show(host, "gone");
      await act(async () => void jest.advanceTimersByTime(60_000));
      expect(asked).toHaveLength(8);
      expect(onFault).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  test("a change is read once more, however many come while it is being read, and only in that folder", async () => {
    const { host, asked, changed, listeners } = garden();
    const { at, show } = await draw(host, rows("a", "1"));
    await asked[0]!.answer([page([])]);
    await changed(["recipes/soup.md", "beds-old/x.md"]);
    expect(asked).toHaveLength(1);
    // The first row is added: it appears without a reload.
    await changed(["beds/north.md"]);
    await changed(["beds/north.md"]);
    await changed(null);
    expect(asked).toHaveLength(2);
    await asked[1]!.answer([page([BEDS[0]!])]);
    expect(at.textContent).toBe("North");
    expect(asked).toHaveLength(3);
    await asked[2]!.answer([page([BEDS[0]!])]);
    expect(asked).toHaveLength(3);
    await show(host, "gone");
    expect(listeners.size).toBe(0);
  });
});

test("rows stay on screen while they are read again, and another person's or question's never do", async () => {
  const first = garden();
  const { at, show } = await draw(first.host);
  await first.asked[0]!.answer([page(BEDS)]);
  await first.changed(["beds/north.md"]);
  expect(at.textContent).toContain("North");
  // Turning Garden off takes its button at once and asks nothing again.
  await show({ ...first.host, appOn: () => false });
  expect(at.textContent).toBe(SOUP + LINK + LIST);
  expect(first.asked).toHaveLength(2);
  const second = garden();
  await show(second.host);
  expect(at.textContent).toBe(SOUP + LINK + BUTTON);
  await second.asked[0]!.answer([page([BEDS[1]!])]);
  // The first person's late answer lands nowhere.
  await first.asked[1]!.answer([page(BEDS)]);
  expect(at.textContent).toBe(`${SOUP}${LINK}South: peas${BUTTON}`);
  await show(second.host, createElement(RecipePage, { note: { ...RECIPE, id: "KIT-2" } }));
  expect(at.textContent).not.toContain("South");
});

test("a value is the type its app offers, or missing, and a cut list says so", async () => {
  const { host, asked } = garden();
  const { at } = await draw(host);
  await asked[0]!.answer([page([row("odd", { title: ["two", "titles"], crops: "peas" })], "next")]);
  expect(at.textContent).toContain("Untitled: peasand more");
});

/** Never run: the app's typecheck reads it, and fails if one of these starts to compile. */
export function compileOnly() {
  const children = () => null;
  return [
    createElement(IfAction, { id: "garden.plant", from: RECIPE }),
    // @ts-expect-error A renamed action's old name still works, and doesn't compile.
    createElement(IfAction, { id: "garden.sow", from: RECIPE }),
    // @ts-expect-error Nobody offers it.
    createElement(IfAction, { id: "garden.dig", from: RECIPE }),
    // @ts-expect-error A folder no app offers.
    createElement(IfFolder, { folder: "sheds", children }),
    // @ts-expect-error A column Garden doesn't offer, to show.
    createElement(IfRows<"beds", "soil">, { folder: "beds", where: { recipe: "KIT-1" }, select: ["soil"], limit: 1, children }),
    // @ts-expect-error A column Garden doesn't offer, to filter by.
    createElement(IfRows<"beds", "title">, { folder: "beds", select: ["title"], where: { recipe: "KIT-1", soil: "clay" }, limit: 1, children }),
    // @ts-expect-error The whole folder.
    createElement(IfRows<"beds", "title">, { folder: "beds", select: ["title"], limit: 1, children }),
    // @ts-expect-error Only a column Garden doesn't offer as a filter.
    createElement(IfRows<"beds", "title">, { folder: "beds", select: ["title"], where: { title: "North" }, limit: 1, children }),
    // @ts-expect-error The filter, but not by one value.
    createElement(IfRows<"beds", "title">, { folder: "beds", select: ["title"], where: { recipe: { ne: "KIT-1" } }, limit: 1, children }),
    createElement(IfRows<"beds", "title">, { folder: "beds", select: ["title"], where: { recipe: "KIT-1", title: { ne: "North" } }, limit: 1, children }),
    // @ts-expect-error A list always has a limit.
    createElement(IfRows<"beds", "title">, { folder: "beds", where: { recipe: "KIT-1" }, select: ["title"], children }),
    createElement(IfRows<"beds", "title">, {
      folder: "beds", where: { recipe: "KIT-1" }, select: ["title"], limit: 1,
      // @ts-expect-error A column that wasn't asked for.
      children: ([bed]) => bed!.properties.crops,
    }),
    // As a page writes it, with nothing said about types, from a list with both.
    IfRows({ folder: "beds", where: { recipe: "KIT-1" }, sort: { crops: "asc" }, select: ["crops"], limit: 1, children: ([bed]) => bed!.properties.crops!.join() }),
    IfRows({ index: "garden.pickings", where: { recipe: "KIT-1" }, sort: { weight: "asc" }, select: ["weight"], limit: 1, children: ([bed]) => bed!.properties.weight!.trim() }),
    // @ts-expect-error A column only the index has.
    IfRows({ folder: "beds", where: { recipe: "KIT-1" }, select: ["weight"], limit: 1, children }),
    // @ts-expect-error A column only the folder has.
    IfRows({ index: "garden.pickings", where: { recipe: "KIT-1" }, select: ["crops"], limit: 1, children }),
    // @ts-expect-error An index isn't a folder.
    createElement(IfRows<"garden.pickings", "title">, { folder: "garden.pickings", where: { recipe: "KIT-1" }, select: ["title"], limit: 1, children }),
    // @ts-expect-error Nor a folder an index.
    createElement(IfRows<"beds", "title">, { index: "beds", where: { recipe: "KIT-1" }, select: ["title"], limit: 1, children }),
    // @ts-expect-error Everything the index holds.
    createElement(IfRows<"garden.pickings", "title">, { index: "garden.pickings", where: { weight: "3" }, select: ["title"], limit: 1, children }),
    // @ts-expect-error The real list, where nobody offers this.
    createElement(RealIfAction, { id: "garden.plant", from: RECIPE }),
    // @ts-expect-error The real list, where nobody offers this.
    createElement(RealIfRows, { folder: "beds", select: [], limit: 1, children }),
  ];
}
