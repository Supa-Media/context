/**
 * @jest-environment jsdom
 */

/**
 * AN OWNER IS PICKED, NEVER TYPED.
 *
 * Reported from a folder's List view, whose owner cells are gone since
 * (the owner, 2026-10-10); an owner is now picked in the side panel a Board
 * card opens, and on a project's own page. The owner menu offered `Tess`, `Nora`,
 * `Nora Okafor` and "New value…", so one person had three spellings and
 * anybody could type a fourth. An owner is now somebody in the workspace, one
 * of the workspace's agents (optionally somebody's: `@shay's Ledger`), or "any
 * agent", with people found by a search the server runs — a workspace of a
 * hundred people is not a list to scroll.
 *
 * The properties with teeth: there is nowhere to type a new owner; what is
 * offered is what the search returned; typing asks the server rather than
 * filtering a roster; and an owner already written by hand is kept and shown
 * for what it is, with the member it most likely meant offered first.
 */

import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { FolderView } from "../features/console/files/FolderView";
import type { FolderPageHost } from "../features/console/files/folderPage/FolderPage";
import { forgetViews } from "../features/console/files/folderPage/viewMemory";
import { OWNER_SEARCH_DELAY_MS } from "../features/console/files/folderPage/OwnerPicker";
import type { ListNote } from "../features/console/files/listBlock/model";
import { ANY_AGENT, localOwnerSearch, ownerRows, ownersInUse, type OwnerResults } from "../features/console/files/owners";
import type { FileEntry, FolderListing } from "../features/console/files/types";
import { clearBots, setBots } from "../features/console/faces/botIdentity";

const roots: (() => void)[] = [];

function windowOf(width: number, height: number) {
  Object.defineProperty(document.documentElement, "clientWidth", { value: width, configurable: true });
  Object.defineProperty(document.documentElement, "clientHeight", { value: height, configurable: true });
  window.dispatchEvent(new Event("resize"));
}

beforeEach(() => {
  windowOf(1280, 800);
  // The workspace's bots: the agents a folder offers while none is declared (Seyi, 2026-12-03: never a model's name).
  setBots([
    { name: "Ledger", keys: ["ledger"] },
    { name: "Scout", keys: ["scout"] },
  ]);
  forgetViews();
  // A view another test switched to is remembered here; each test starts on the page's own.
  try {
    localStorage.clear();
  } catch {
    // no storage in this environment
  }
});
function unmountAll() {
  while (roots.length > 0) roots.pop()!();
  document.body.innerHTML = "";
}
afterEach(() => {
  unmountAll();
  clearBots();
});

const strip = (text: string | null | undefined): string => (text ?? "").replace(/[\u2066-\u2069]/g, "");

const entry = (kind: "file" | "folder", path: string): FileEntry => ({
  kind,
  path,
  name: path.split("/").pop()!,
  visibility: "team",
  inherited: "team",
  exception: false,
  readOnly: false,
});

const PROJECTS: FolderListing = {
  path: "projects",
  folderDefault: "team",
  entries: [entry("folder", "projects/web"), entry("folder", "projects/app"), entry("file", "projects/loose.md")],
  truncated: false,
  manifestUsable: true,
};

const NOTES: ListNote[] = [
  { path: "projects/web/overview.md", updatedAt: 50, properties: { id: "WS-1", status: "active", owner: "Nora" }, heading: "Website" },
  { path: "projects/app/overview.md", updatedAt: 40, properties: { id: "WS-2", status: "active", owner: "Tess" }, heading: "App" },
  { path: "projects/loose.md", updatedAt: 20, properties: { id: "WS-3", status: "active" } },
];

const MEMBERS = ["Tess", "Nora Okafor", "John Adé"];

type Write = [path: string, key: string, value: string | null];
type Asked = [query: string, prefer: readonly string[]];

/** A server that answers like `owners.searchOwners`: members matching, and an agent the folder's list replaces. */
function server(asked: Asked[], suggests = false) {
  return async (query: string, prefer: readonly string[]): Promise<OwnerResults> => {
    asked.push([query, prefer]);
    const q = query.toLowerCase();
    const preferred = (name: string) => {
      const at = prefer.findIndex((word) => word.toLowerCase() === name.split(" ")[0].toLowerCase());
      return at === -1 ? prefer.length : at;
    };
    const people = MEMBERS.filter((name) => name.toLowerCase().includes(q))
      .sort((a, b) => preferred(a) - preferred(b) || a.localeCompare(b))
      .map((value) => ({ value, isMe: value === "Tess" }));
    return { people, agents: "ledger".includes(q) ? ["Ledger"] : [], truncated: false, suggests };
  };
}

/** `owners.suggestOwner`: who each note names, and every note it was asked about. */
function suggester(named: Record<string, string | null>, askedAbout: string[]) {
  return async (path: string) => {
    askedAbout.push(path);
    return named[path] ?? null;
  };
}

function host(
  writes: Write[],
  asked: Asked[] | null,
  suggestion?: { suggests: boolean; named: Record<string, string | null>; askedAbout: string[] },
): FolderPageHost {
  return {
    workspaceId: "ws_test",
    people: ["Demo Person"],
    source: {
      load: async () => ({ notes: NOTES, complete: true }),
      setProperty: async (path: string, key: string, value: string | null) => {
        writes.push([path, key, value]);
        return null;
      },
      ...(asked === null ? {} : { searchOwners: server(asked, suggestion?.suggests ?? false) }),
      ...(suggestion === undefined ? {} : { suggestOwner: suggester(suggestion.named, suggestion.askedAbout) }),
    },
  };
}

async function mount(folder: FileEntry, list: FolderListing, page: FolderPageHost) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  roots.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  await act(async () => {
    root.render(
      createElement(SafeAreaProvider, {
        initialMetrics: { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } },
        children: createElement(FolderView, {
          entry: folder,
          listing: list,
          canSetVisibility: true,
          contextLabel: "@team",
          onSelect: () => {},
          page,
        }),
      }),
    );
  });
  await act(async () => {});
}

const all = (testID: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(`[data-testid="${testID}"]`)];
const one = (testID: string): HTMLElement => {
  const found = all(testID)[0];
  if (found === undefined) throw new Error(`no ${testID}`);
  return found;
};

async function press(node: HTMLElement) {
  await act(async () => {
    node.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    node.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    node.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

async function settle() {
  await act(() => new Promise((resolve) => setTimeout(resolve, OWNER_SEARCH_DELAY_MS + 30)));
  // Opening measures the value first (a timer), then the picker asks; wait for it to have answered.
  for (let tries = 0; tries < 50 && all("owner-picker-note").some((node) => strip(node.textContent) === "Searching…"); tries += 1) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  }
}

async function type(text: string) {
  const input = one("owner-picker-field") as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}

const options = () => all("owner-picker-option").map((node) => strip(node.textContent));
const card = (label: string) => all("folder-card").find((node) => strip(node.textContent).includes(label))!;
const listRow = (label: string) => all("folder-row").find((node) => strip(node.textContent).includes(label))!;

/** Opens the named card in the side panel, from the Board. */
async function openCard(label: string) {
  if (all("folder-card").length === 0) await press(one("folder-view-board"));
  await press(card(label));
}

/** Opens the named card and the panel's owner picker on it: "Add an owner". */
async function addOwner(label: string) {
  await openCard(label);
  await press(one("task-panel-owner-add"));
}

const WEB: FolderListing = { ...PROJECTS, path: "projects/web", entries: [entry("file", "projects/web/overview.md")] };

describe("the owner picker in the side panel", () => {
  test("offers people and agents from the search, and nowhere to type a new owner", async () => {
    const writes: Write[] = [];
    await mount(entry("folder", "projects"), PROJECTS, host(writes, []));
    await addOwner("loose");
    await settle();
    expect(all("owner-picker")).toHaveLength(1);
    expect(all("menu-root")).toHaveLength(0);
    expect(options()).toEqual(["Nora Okafor", "Tess (you)", "John Adé", "Ledger", "Scout", "Any agentWhichever picks it up"]);
    expect(strip(one("owner-picker").textContent)).not.toContain("New value");

    await press(all("owner-picker-option")[0]);
    expect(writes).toEqual([["projects/loose.md", "owner", "Nora Okafor"]]);
    expect(all("owner-picker")).toHaveLength(0);
  });

  test("typing asks the server, with the folder's own owners as the ones to prefer", async () => {
    const asked: Asked[] = [];
    await mount(entry("folder", "projects"), PROJECTS, host([], asked));
    await addOwner("loose");
    await settle();
    await type("jo");
    expect(asked.map(([query]) => query)).toEqual(["", "jo"]);
    // Both owners the folder uses are passed; neither is dropped for being hand-typed.
    expect([...asked[1][1]].sort()).toEqual(["Nora", "Tess"]);
    expect(options()).toEqual(["John Adé"]);
  });

  test("an owner typed by hand is kept, marked, and its likely member offered first", async () => {
    const writes: Write[] = [];
    const asked: Asked[] = [];
    // Where the owner is one value to replace: the project's own page.
    await mount(entry("folder", "projects/web"), WEB, host(writes, asked));
    await press(one("folder-property-owner"));
    await settle();
    // The current word leads what is preferred, so "Nora" finds Nora Okafor.
    expect(asked[0][1][0]).toBe("Nora");
    expect(options().slice(0, 2)).toEqual(["NoraNot a member", "Nora Okafor"]);
    expect(options()).toContain("No owner");
    await press(all("owner-picker-option")[1]);
    expect(writes).toEqual([["projects/web/overview.md", "owner", "Nora Okafor"]]);
  });

  test("any agent is a choice of its own", async () => {
    const writes: Write[] = [];
    await mount(entry("folder", "projects"), PROJECTS, host(writes, []));
    await addOwner("loose");
    await settle();
    await type("agent");
    expect(options()).toEqual(["Any agentWhichever picks it up"]);
    await press(one("owner-picker-option"));
    expect(writes).toEqual([["projects/loose.md", "owner", ANY_AGENT]]);
  });

  test("with no server to ask, it picks from the people it was handed, still without typing", async () => {
    await mount(entry("folder", "projects"), PROJECTS, host([], null));
    await addOwner("loose");
    await settle();
    expect(options()).toEqual(["Demo Person", "Ledger", "Scout", "Any agentWhichever picks it up"]);
  });
});

describe("an agent owner", () => {
  test("opens whose it is, and writes somebody's agent", async () => {
    const writes: Write[] = [];
    await mount(entry("folder", "projects"), PROJECTS, host(writes, []));
    await addOwner("loose");
    await settle();
    await press(all("owner-picker-option").find((node) => strip(node.textContent) === "Ledger")!);
    expect(writes).toEqual([]);
    expect(strip(one("owner-picker-step").textContent)).toBe("Whose Ledger?");
    await settle();
    expect(options()).toEqual(["Just Ledgeranyone’s", "Nora Okafor's Ledger", "Tess's Ledgeryou", "John Adé's Ledger"]);
    await press(all("owner-picker-option")[1]);
    expect(writes).toEqual([["projects/loose.md", "owner", "Nora Okafor's Ledger"]]);
    expect(all("owner-picker")).toHaveLength(0);
  });

  test("can be nobody's in particular, and back goes back", async () => {
    const writes: Write[] = [];
    await mount(entry("folder", "projects"), PROJECTS, host(writes, []));
    await addOwner("loose");
    await settle();
    await press(all("owner-picker-option").find((node) => strip(node.textContent) === "Scout")!);
    await press(one("owner-picker-back"));
    expect(all("owner-picker-step")).toHaveLength(0);
    expect(options()).toContain("Scout");
    await press(all("owner-picker-option").find((node) => strip(node.textContent) === "Scout")!);
    await settle();
    await press(all("owner-picker-option")[0]);
    expect(writes).toEqual([["projects/loose.md", "owner", "Scout"]]);
  });

  test("a new agent is typed once, kept in the projects folder's front note, then asked whose", async () => {
    const writes: Write[] = [];
    await mount(entry("folder", "projects"), PROJECTS, host(writes, []));
    await addOwner("loose");
    await settle();
    expect(all("owner-picker-add-hint")).toHaveLength(1);
    await type("Cursor");
    await press(one("owner-picker-add"));
    await act(async () => {});
    expect(writes).toEqual([["projects/about.md", "agents", "Ledger, Scout, Cursor"]]);
    expect(strip(one("owner-picker-step").textContent)).toBe("Whose Cursor?");
    await settle();
    await press(all("owner-picker-option")[0]);
    expect(writes[1]).toEqual(["projects/loose.md", "owner", "Cursor"]);
  });

  test("is marked as an agent on its List row and its card, a person is not", async () => {
    const notes: ListNote[] = [
      { path: "projects/web/overview.md", updatedAt: 50, properties: { id: "WS-4", status: "active", owner: "@shay's Ledger" }, heading: "Website" },
      { path: "projects/app/overview.md", updatedAt: 40, properties: { id: "WS-5", status: "active", owner: "Tess" }, heading: "App" },
    ];
    const page = host([], []);
    page.source.load = async () => ({ notes, complete: true });
    await mount(entry("folder", "projects"), PROJECTS, page);
    // An AI helper's face is the robot; a person's is their initials.
    for (const of of [listRow, card]) {
      if (of === card) await press(one("folder-view-board"));
      // The List calls a project by its folder's name in words ("Web"); the Board's card by its heading (the approved mock, 2026-12-06).
      expect(of(of === card ? "Website" : "Web").querySelectorAll('[data-testid="owner-face-agent"]')).toHaveLength(1);
      expect(of("App").querySelectorAll('[data-testid="owner-face-agent"]')).toHaveLength(0);
      expect(of("App").querySelectorAll('[data-testid="owner-face-person"]')).toHaveLength(1);
    }
  });

  test("that noted its thread is still the robot, and shown by name", async () => {
    const notes: ListNote[] = [
      { path: "projects/web/overview.md", updatedAt: 50, properties: { id: "WS-6", status: "active", owner: "Ledger (faster CI/CD project thread)" }, heading: "Website" },
      { path: "projects/app/overview.md", updatedAt: 40, properties: { id: "WS-7", status: "active", owner: "Nora's Scout (release thread)" }, heading: "App" },
    ];
    const page = host([], []);
    page.source.load = async () => ({ notes, complete: true });
    await mount(entry("folder", "projects"), PROJECTS, page);
    await openCard("Website");
    const web = one("task-panel-owners");
    expect(web.querySelectorAll('[data-testid="owner-face-agent"]')).toHaveLength(1);
    expect(web.querySelectorAll('[data-testid="owner-face-person"]')).toHaveLength(0);
    expect(strip(web.textContent)).toBe("Ledger");
    await press(card("App"));
    expect(strip(one("task-panel-owners").textContent)).toBe("Nora's Scout");
    expect(one("task-panel-owners").querySelectorAll('[data-testid="owner-face-agent"]')).toHaveLength(1);
  });
});

describe("an owner written before handles", () => {
  test("shows as the member it names, in the panel and checked in the picker, without a write", async () => {
    const writes: Write[] = [];
    const resolved: (readonly string[])[] = [];
    const page = host(writes, []);
    // As `owners.resolveOwners` answers: the old word, and the value the picker writes today.
    page.source.resolveOwners = async (words) => {
      resolved.push(words);
      return words.includes("Nora") ? [{ word: "Nora", value: "Nora Okafor" }] : [];
    };
    await mount(entry("folder", "projects"), PROJECTS, page);
    expect([...resolved[0]].sort()).toEqual(["Nora", "Tess"]);
    // The name is the member's, not the word written.
    await openCard("Website");
    expect(strip(one("task-panel-owners").textContent)).toBe("Nora Okafor");
    await press(card("App"));
    expect(strip(one("task-panel-owners").textContent)).toBe("Tess");
    unmountAll();
    // Checked where the picker replaces the owner: the project's own page.
    await mount(entry("folder", "projects/web"), WEB, page);
    expect(strip(one("folder-property-owner").textContent)).toContain("Nora Okafor");
    await press(one("folder-property-owner"));
    await settle();
    expect(options()).not.toContain("NoraNot a member");
    expect(options()[0]).toBe("Nora Okafor");
    expect(all("owner-picker-option")[0].getAttribute("aria-selected")).toBe("true");
    // The pick is the shared menu's: marked behind the name, with no tick beside it.
    expect(all("owner-picker-option")[0].querySelector('[data-icon="check"]')).toBeNull();
    expect(getComputedStyle(all("owner-picker-option")[0].querySelector('[data-testid^="menu-label-"]')!).fontWeight).toBe("600");
    expect(writes).toEqual([]);
  });
});

describe("the suggested owner", () => {
  test("leads the picker, named in the note, and is not offered twice", async () => {
    const writes: Write[] = [];
    const askedAbout: string[] = [];
    const named = { "projects/loose.md": "John Adé" };
    await mount(entry("folder", "projects"), PROJECTS, host(writes, [], { suggests: true, named, askedAbout }));
    await addOwner("loose");
    await settle();
    await act(async () => {});
    expect(askedAbout).toEqual(["projects/loose.md"]);
    expect(options()).toEqual(["John AdéNamed in the note", "Nora Okafor", "Tess (you)", "Ledger", "Scout", "Any agentWhichever picks it up"]);
    expect(strip(one("owner-picker").textContent)).toContain("Suggested");
    await press(all("owner-picker-option")[0]);
    expect(writes).toEqual([["projects/loose.md", "owner", "John Adé"]]);
  });

  test("is not asked for where the search says it is not offered", async () => {
    const askedAbout: string[] = [];
    await mount(entry("folder", "projects"), PROJECTS, host([], [], { suggests: false, named: { "projects/loose.md": "John Adé" }, askedAbout }));
    await addOwner("loose");
    await settle();
    expect(askedAbout).toEqual([]);
    expect(strip(one("owner-picker").textContent)).not.toContain("Suggested");
  });

  test("goes once something is typed, and is not suggested when it is already the owner", () => {
    const results: OwnerResults = { people: [{ value: "Tess", isMe: true }, { value: "Bola", isMe: false }], agents: [], truncated: false };
    expect(ownerRows("", "", results, "Tess").slice(0, 2)).toEqual([
      { kind: "heading", label: "Suggested" },
      { kind: "choice", value: "Tess", label: "Tess (you)", detail: "Named in the note", checked: false },
    ]);
    expect(ownerRows("b", "", results, "Tess").some((row) => row.kind === "heading" && row.label === "Suggested")).toBe(false);
    expect(ownerRows("", "tess", results, "Tess").some((row) => row.kind === "heading" && row.label === "Suggested")).toBe(false);
    expect(ownerRows("", "", results, ANY_AGENT).filter((row) => row.kind === "choice" && row.value === ANY_AGENT)).toHaveLength(1);
  });
});

describe("the owner on a project's own page", () => {
  test("is picked the same way", async () => {
    const writes: Write[] = [];
    await mount(entry("folder", "projects/web"), WEB, host(writes, []));
    await press(one("folder-property-owner"));
    await settle();
    expect(all("owner-picker")).toHaveLength(1);
    await press(all("owner-picker-option").find((node) => strip(node.textContent) === "Tess (you)")!);
    expect(writes).toEqual([["projects/web/overview.md", "owner", "Tess"]]);
  });
});

describe("what the picker offers, as data", () => {
  const results: OwnerResults = { people: [{ value: "Tess", isMe: false }], agents: ["Scout"], truncated: false };

  test("the owners in use, most used first, then most recent", () => {
    const notes = [
      { properties: { owner: "Nora" }, updatedAt: 1 },
      { properties: { owner: "Tess" }, updatedAt: 5 },
      { properties: { owner: "nora " }, updatedAt: 2 },
      { properties: { owner: "John" }, updatedAt: 9 },
      { properties: {}, updatedAt: 10 },
    ];
    expect(ownersInUse(notes)).toEqual(["Nora", "John", "Tess"]);
  });

  test("a task with several owners counts each of them", () => {
    const notes = [
      { properties: { owner: ["Tess", "Ledger"] }, updatedAt: 3 },
      { properties: { owner: "Tess" }, updatedAt: 1 },
      { properties: { owner: ["tess", " "] }, updatedAt: 2 },
    ];
    expect(ownersInUse(notes)).toEqual(["Tess", "Ledger"]);
  });

  test("a known owner is checked in place; an unknown one leads, marked", () => {
    expect(ownerRows("", "tess", results).filter((row) => row.kind === "choice" && row.checked)).toHaveLength(1);
    expect(ownerRows("", "Bob", results)[0]).toEqual({ kind: "choice", value: "Bob", label: "Bob", detail: "Not a member", checked: true });
    expect(ownerRows("", "scout", results).some((row) => row.kind === "choice" && row.detail === "Not a member")).toBe(false);
  });

  test("nothing is offered as a choice before the search answers, but the old owner is not called a stranger", () => {
    expect(ownerRows("", "Bob", null).some((row) => row.kind === "choice" && row.detail === "Not a member")).toBe(false);
  });

  test("the local search prefers the folder's owners by first name", async () => {
    const found = await localOwnerSearch(["Ada Lovelace", "Nora Okafor", "Bola"])("", ["Nora"]);
    expect(found.people.map((person) => person.value)).toEqual(["Nora Okafor", "Ada Lovelace", "Bola"]);
  });
});

describe("the owner picker's box (SUPA-337)", () => {
  const box = () => getComputedStyle(one("owner-picker"));

  test("on a computer it is the shared menu's: no edge, its corner and its rows", async () => {
    await mount(entry("folder", "projects"), PROJECTS, host([], []));
    await addOwner("loose");
    await settle();
    expect(box().borderTopWidth).not.toBe("1px");
    expect(box().borderTopLeftRadius).toBe("14px");
    expect(one("owner-picker-option").getAttribute("role")).toBe("option");
    expect(getComputedStyle(one("owner-picker-option")).height).toBe("30px");
  });

  test("on a phone it is a card with room round it, never a sheet from the bottom, and a row takes a finger", async () => {
    windowOf(390, 844);
    await mount(entry("folder", "projects/web"), WEB, host([], []));
    await press(one("folder-property-owner"));
    await settle();
    expect(box().position).toBe("relative");
    expect(box().width).toBe("374px");
    expect(box().borderTopLeftRadius).toBe("14px");
    expect(getComputedStyle(one("owner-picker").parentElement!).justifyContent).not.toBe("flex-end");
    expect(getComputedStyle(one("owner-picker-option")).minHeight).toBe("44px");
  });
});
