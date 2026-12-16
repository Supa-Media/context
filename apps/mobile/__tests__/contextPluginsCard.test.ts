/**
 * @jest-environment jsdom
 *
 * THE CONTEXT PLUGINS BLOCK, AND THE PANEL AROUND IT.
 *
 * Three properties carry this screen, and everything below is one of them:
 *
 *  1. **The built-ins are drawn in every state the vault half can be in.**
 *     This is the structural claim the whole restructure rests on. Every early
 *     return in `PluginsPanel` used to end the panel — a member got "only an
 *     owner can read this", a bucket with no `.obsidian/` got "no plugins" —
 *     while the context was running four plugins the whole time.
 *  2. **A switch says what it costs before it is pressed.** `switchConsequence`
 *     prints in both states, and its words come from the gateway's own
 *     catalogue, so the promise on screen and the behaviour of the tool gate
 *     cannot drift apart.
 *  3. **A reader who cannot change anything is told so, and shown no control.**
 *     Not a disabled button: a greyed switch invites somebody to go looking for
 *     the permission that enables it, and the answer is "ask an owner".
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { ContextPluginsCard } from "../features/console/settings/panels/ContextPluginsCard";
import { PluginsPanel } from "../features/console/settings/panels/PluginsPanel";
import type { ManagedInstallsView } from "../features/console/plugins/managedInstalls";
import {
  contextCountLabel,
  contextEmptyNote,
  contextToolLine,
  filterContextPlugins,
  manageBlocker,
  matchesVaultQuery,
  settingsErrorNote,
  showsContext,
  showsObsidian,
  switchConsequence,
  switchLabel,
  type ContextPlugin,
  type ContextPluginsView,
} from "../features/console/plugins/contextPlugins";
import type { PluginsView } from "../features/console/plugins/plugins";
import type { GrantsView } from "../features/console/plugins/grants";
import type { BrowseView } from "../features/console/plugins/lifecycle";
import type { RuntimeView } from "../features/console/plugins/runtime";

/** No scan, nothing installed — the state a bucket with no plugins is really in. */
const NO_INSTALLS: ManagedInstallsView = {
  state: "ready",
  installs: [],
  truncated: false,
  read: async () => {},
};

const roots: Array<() => void> = [];
afterEach(() => {
  while (roots.length) roots.pop()?.();
});

function mount(element: ReturnType<typeof createElement>): HTMLElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  roots.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  act(() => root.render(element));
  return container;
}

function plugin(over: Partial<ContextPlugin> & { id: string }): ContextPlugin {
  return {
    name: over.name ?? "Markdown forms",
    description: over.description ?? "Collects answers into a sister note.",
    version: "1.0.0",
    author: "Context",
    enabled: over.enabled ?? true,
    defaultEnabled: true,
    tools: over.tools ?? ["submit_form", "vote_form"],
    surfaces: over.surfaces ?? ["Notes", "Editor"],
    offMeans:
      over.offMeans ??
      "Form blocks stop being drawn and the four form tools disappear. Every file is left exactly as it is.",
    ...over,
  };
}

const FORMS = plugin({ id: "context-forms" });
const MEETINGS = plugin({
  id: "context-meetings",
  name: "Meetings",
  enabled: false,
  tools: ["list_meetings", "read_meeting"],
  surfaces: ["Console"],
  offMeans: "The meeting tools disappear and the console stops listing meetings. Nothing is deleted.",
});
const DRAWINGS = plugin({
  id: "context-drawings",
  name: "Drawings",
  tools: [],
  surfaces: ["Notes", "Console"],
  offMeans: "A drawing stops being drawn and opens as the file it is. It is still never overwritten.",
});

function ready(over: Partial<Extract<ContextPluginsView, { state: "ready" }>> = {}): ContextPluginsView {
  return {
    state: "ready",
    plugins: [FORMS, MEETINGS, DRAWINGS],
    settingsError: null,
    canManage: true,
    actions: { setEnabled: () => {} },
    ...over,
  };
}

function card(view: ContextPluginsView, query = ""): HTMLElement {
  return mount(createElement(ContextPluginsCard, { view, query }));
}

function controlLabels(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll("[role='button']")).map(
    (node) => (node.getAttribute("aria-label") ?? node.textContent) ?? "",
  );
}

describe("the wording, without mounting anything", () => {
  test("the count says both halves once anything is off", () => {
    expect(contextCountLabel([FORMS, MEETINGS, DRAWINGS])).toBe("2 on · 1 off");
    expect(contextCountLabel([FORMS, DRAWINGS])).toBe("2 on");
  });

  test("the consequence is printed for both states, worded for the one it is in", () => {
    expect(switchConsequence(FORMS)).toContain("If you turn this off");
    expect(switchConsequence(FORMS)).toContain(FORMS.offMeans);
    expect(switchConsequence(MEETINGS)).toContain("Off.");
    expect(switchConsequence(MEETINGS)).toContain(MEETINGS.offMeans);
  });

  test("the button says what pressing it does, never what the state is", () => {
    // A control labelled "On" is a control whose press is a guess. The label is
    // the verb, so a screen reader gets the action without an extra attribute
    // restating the pill beside it.
    expect(switchLabel(FORMS)).toBe("Turn off");
    expect(switchLabel(MEETINGS)).toBe("Turn on");
  });

  test("a plugin that adds no tool claims none", () => {
    // Drawings changes how a file is read. A row printing "Tools:" with nothing
    // after it would be the panel telling a small lie about it.
    expect(contextToolLine(DRAWINGS)).toBeNull();
    expect(contextToolLine(FORMS)).toContain("submit_form");
  });

  test("the box matches a tool name, not only a title", () => {
    // Somebody who read `submit_form` in an agent's output and wants to know
    // where it came from types that, not "Markdown forms".
    expect(filterContextPlugins([FORMS, MEETINGS], "submit_form")).toEqual([FORMS]);
    expect(filterContextPlugins([FORMS, MEETINGS], "meet")).toEqual([MEETINGS]);
    expect(filterContextPlugins([FORMS, MEETINGS], "context-forms")).toEqual([FORMS]);
    expect(filterContextPlugins([FORMS, MEETINGS], "")).toHaveLength(2);
  });

  test("and the same box narrows the vault's list", () => {
    const vault = { id: "obsidian-git", name: "Obsidian Git", author: "Vinzent" };
    expect(matchesVaultQuery(vault, "git")).toBe(true);
    expect(matchesVaultQuery(vault, "vinzent")).toBe(true);
    expect(matchesVaultQuery(vault, "forms")).toBe(false);
    expect(matchesVaultQuery(vault, "  ")).toBe(true);
  });

  test("the filter shows one half, the other, or both", () => {
    expect([showsContext("all"), showsObsidian("all")]).toEqual([true, true]);
    expect([showsContext("context"), showsObsidian("context")]).toEqual([true, false]);
    expect([showsContext("obsidian"), showsObsidian("obsidian")]).toEqual([false, true]);
  });

  test("an empty list says which kind of empty it is", () => {
    expect(contextEmptyNote("")).not.toContain('""');
    expect(contextEmptyNote("templater")).toContain("templater");
  });

  test("an unreadable settings file is named, and says nothing was changed", () => {
    expect(settingsErrorNote(null)).toBeNull();
    const note = settingsErrorNote("not valid JSON") ?? "";
    expect(note).toContain("not valid JSON");
    expect(note).toContain("default");
    expect(note).toContain("Nothing was changed");
  });

  test("a reader who cannot manage is told who can", () => {
    expect(manageBlocker(true)).toBeNull();
    expect(manageBlocker(false)).toContain("owner");
  });
});

describe("the card", () => {
  test("draws every plugin with its state marked twice", () => {
    const container = card(ready());
    const text = container.textContent ?? "";
    expect(text).toContain("Markdown forms");
    expect(text).toContain("Meetings");
    expect(text).toContain("2 on · 1 off");
    // Not colour alone: the switch carries the state (aria-checked), and the
    // consequence under it says it in words ("Off." when it is off).
    const forms = container.querySelector("[data-testid='context-plugin-toggle-context-forms']");
    expect(forms?.getAttribute("aria-checked")).toBe("true");
    expect(container.querySelector("[data-testid='context-plugin-context-meetings']")?.textContent).toContain("Off.");
    // A reader with no switch is told the state in words.
    const member = card(ready({ canManage: false, actions: undefined })).textContent ?? "";
    expect(member).toContain("On");
    expect(member).toContain("Off");
  });

  test("the consequence is on screen before anything is pressed", () => {
    const text = card(ready()).textContent ?? "";
    expect(text).toContain("If you turn this off");
    expect(text).toContain("the four form tools disappear");
  });

  test("a member sees the list, no switches, and why", () => {
    const container = card(ready({ canManage: false, actions: undefined }));
    expect(container.textContent).toContain("Markdown forms");
    expect(container.textContent).toContain("Only an owner of this context");
    // No control at all rather than a disabled one.
    expect(controlLabels(container)).toHaveLength(0);
  });

  test("a change in flight offers nothing to press twice", () => {
    /*
      Two switches pressed in the same second are two read-modify-writes of one
      file, and the loser of that race is a decision somebody made and did not
      get. `pending` is what `useContextPlugins` sets while the write is out,
      and it withholds `actions` at the same time.
    */
    const container = card(ready({ pending: "context-forms", actions: undefined }));
    /*
      The word moved into the control's name when the button became a switch —
      a switch has no label to overwrite, and "Saving…" on a row whose state
      has not changed yet is exactly the kind of thing that is easier to read
      than to see. What this case is for is the *other* half: while one write
      is in flight, nothing on this card can start a second one.
    */
    for (const node of Array.from(
      container.querySelectorAll("[role='button'], [role='switch']"),
    )) {
      expect(node.getAttribute("aria-disabled")).toBe("true");
    }
  });

  test("a switch sends the opposite of what the row shows", () => {
    const sent: Array<[string, boolean]> = [];
    const container = card(ready({ actions: { setEnabled: (id, on) => sent.push([id, on]) } }));
    const off = container.querySelector("[data-testid='context-plugin-toggle-context-forms']");
    act(() => {
      off?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const on = container.querySelector("[data-testid='context-plugin-toggle-context-meetings']");
    act(() => {
      on?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(sent).toEqual([
      ["context-forms", false],
      ["context-meetings", true],
    ]);
  });

  test("an unreadable settings file says every row is a default", () => {
    const container = card(ready({ settingsError: "not valid JSON" }));
    expect(container.querySelector("[data-testid='context-plugins-settings-error']")).not.toBeNull();
    expect(container.textContent).toContain("not valid JSON");
  });

  test("a failure here says the notes are unaffected", () => {
    const container = card({ state: "failed", reason: "storage: 403" });
    expect(container.textContent).toContain("storage: 403");
    expect(container.textContent).toContain("notes are unaffected");
  });

  test("typing narrows the list and says so when nothing is left", () => {
    expect(card(ready(), "meet").textContent).not.toContain("Markdown forms");
    const empty = card(ready(), "templater");
    expect(empty.querySelector("[data-testid='context-plugins-empty']")).not.toBeNull();
    expect(empty.textContent).toContain("templater");
  });
});

/*
  `egress: false` because nothing in this file asks for the network, and false
  is the honest default for a deployment that has not configured one — the
  flag arrived with a later change and is a property of the deployment, not of this panel.
*/
const NO_GRANTS: GrantsView = { grants: [], loading: false, egress: false };
const NO_BROWSE: BrowseView = { query: "", limit: 20, searching: false, failure: null };
const NO_RUNTIME: RuntimeView = { states: [], loading: false };

function panel(view: PluginsView, contextPlugins: ContextPluginsView = ready()): HTMLElement {
  return mount(
    createElement(PluginsPanel, {
      view,
      contextPlugins,
      installs: NO_INSTALLS,
      grants: NO_GRANTS,
      browse: NO_BROWSE,
      runtime: NO_RUNTIME,
    }),
  );
}

describe("the built-ins survive every state the vault half can be in", () => {
  /*
    The property the restructure exists for. Each of these used to end the
    panel, in a context that was running four plugins at the time — so each one
    is checked by name rather than by a loop, because a loop over states is the
    thing a future early return would silently pass.
  */
  test("a reader the inventory is withheld from still sees what their context runs", () => {
    const container = panel({ state: "withheld" });
    expect(container.textContent).toContain("Only an owner can read this");
    expect(container.textContent).toContain("Markdown forms");
  });

  test("a bucket with no .obsidian/ at all still shows its Context plugins", () => {
    const container = panel({
      state: "ready",
      inventory: { found: 0, scanned: 0, truncated: false, checkedAt: "2026-09-14", plugins: [] },
    });
    // Reworded when the panel stopped claiming it only looks in `.obsidian/`.
    // What this test is about is unchanged: the vault half's empty state is on
    // screen and the built-ins beside it survived it.
    expect(container.textContent).toContain("No plugins in this bucket");
    expect(container.textContent).toContain("Markdown forms");
  });

  test("a storage failure reading the vault does not take them down with it", () => {
    const container = panel({ state: "failed", reason: "storage: 403" });
    expect(container.textContent).toContain("storage: 403");
    expect(container.textContent).toContain("Markdown forms");
  });

  test("a scan nobody has run does not hide them behind a button", () => {
    const container = panel({ state: "idle" });
    expect(container.textContent).toContain("Check my plugins");
    expect(container.textContent).toContain("Markdown forms");
  });
});

describe("one box and one filter over both halves", () => {
  function press(container: HTMLElement, testID: string) {
    const node = container.querySelector(`[data-testid='${testID}']`);
    act(() => {
      node?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  }

  test("the Context filter puts the vault half away, and back", () => {
    const container = panel({ state: "withheld" });
    press(container, "plugins-filter-context");
    expect(container.textContent).toContain("Markdown forms");
    expect(container.textContent).not.toContain("Only an owner can read this");
    press(container, "plugins-filter-all");
    expect(container.textContent).toContain("Only an owner can read this");
  });

  test("the Obsidian filter puts the built-ins away", () => {
    const container = panel({ state: "withheld" });
    press(container, "plugins-filter-obsidian");
    expect(container.textContent).not.toContain("Markdown forms");
    expect(container.textContent).toContain("Only an owner can read this");
  });

  test("the current filter is marked by the ink loop and its state, not a tint", () => {
    // The mock's choice: plain words, a hand loop round the picked one, and
    // the pick said to a screen reader too. No chip, no accent fill.
    const container = panel({ state: "withheld" });
    const all = container.querySelector("[data-testid='plugins-filter-all']");
    expect(all?.getAttribute("aria-pressed")).toBe("true");
    expect(all?.getAttribute("aria-label")).toContain("showing");
    expect(all?.textContent).not.toContain("✓");
    expect(container.querySelector("[data-testid='plugins-filter-obsidian']")?.getAttribute("aria-pressed")).toBe("false");
  });
});

/**
 * THE SHAPE OF THE SCREEN, WHICH IS THE PART A SCREENSHOT ARGUES ABOUT.
 *
 * Reported about this pane: *"the app looks nothing like [the design], the
 * only thing changed was colours."* Two of those differences are structural
 * rather than decorative, and both are here.
 *
 * **The control is a switch.** This card's own header used to say there was no
 * `Switch` in the design system and that this was not the screen to invent one
 * on; a later change added one, so the reason is spent. A row that answers "is it on"
 * with a button reading "Turn off" makes the reader compute the state from the
 * verb — and the pill beside it, which does say the state, then disagrees in
 * tense with the control next to it.
 *
 * **What does not change is the consequence.** `switchConsequence` prints in
 * both states and stays on the row, above the control. That is property 2 in
 * this file's header and it is why these rows are taller than the design's:
 * these plugins change what every connected client of every member can do, and
 * a cost that appears only after the press is a switch somebody presses to
 * find out. The design drew the vault list, where the depth is one press away
 * on a screen of its own; this list has no such screen.
 *
 * **The search box is a toolbar, not a card.** It was a full-width `Card` with
 * a labelled field and three chips under it — the first thing on the pane,
 * above every plugin, at a moment when nobody has typed anything.
 */
describe("the pane is shaped like the design, except where the design is wrong about it", () => {
  const control = (container: HTMLElement, id: string) =>
    container.querySelector(`[data-testid='context-plugin-toggle-${id}']`) as HTMLElement | null;

  test("a row's control is a switch, and it reads the state rather than the verb", () => {
    const container = card(ready());
    const off = control(container, "context-forms");
    expect(off).not.toBeNull();
    expect(off!.getAttribute("role")).toBe("switch");
    expect(off!.getAttribute("aria-checked")).toBe("true");
    expect(control(container, "context-meetings")!.getAttribute("aria-checked")).toBe("false");
  });

  test("the switch is named for the plugin, since the state rides on checked", () => {
    const label = control(card(ready()), "context-forms")!.getAttribute("aria-label") ?? "";
    expect(label).toContain("Markdown forms");
    expect(label).not.toContain("Turn off");
  });

  /*
    The rule this file's header calls property 2, held against the redraw that
    is most likely to drop it: a compact row is exactly what you get by moving
    this sentence somewhere else.
  */
  test("the consequence is still on the row, in both states", () => {
    const text = card(ready()).textContent ?? "";
    expect(text).toContain(switchConsequence(FORMS));
    expect(text).toContain(switchConsequence(MEETINGS));
  });

  test("a reader with no switch gets the two-line row, without the consequence", () => {
    const text = card(ready({ canManage: false, actions: undefined })).textContent ?? "";
    expect(text).toContain("Markdown forms");
    expect(text).not.toContain(switchConsequence(FORMS));
  });

  test("a reader who cannot manage is shown no switch at all", () => {
    const container = card(ready({ canManage: false, actions: undefined }));
    expect(container.querySelectorAll("[role='switch']").length).toBe(0);
  });

  test("a press in flight disables the switch and says so in its name", () => {
    const container = card(ready({ pending: "context-forms", actions: undefined }));
    const busy = control(container, "context-forms")!;
    expect(busy.getAttribute("aria-disabled")).toBe("true");
    expect((busy.getAttribute("aria-label") ?? "").toLowerCase()).toContain("saving");
  });

  test("the search and its filters are a toolbar, not a card above the plugins", () => {
    const container = panel({ state: "idle" });
    const toolbar = container.querySelector("[data-testid='plugins-toolbar']") as HTMLElement | null;
    expect(toolbar).not.toBeNull();
    expect(toolbar!.querySelector("[data-testid='plugins-query']")).not.toBeNull();
    for (const value of ["all", "context", "obsidian"]) {
      expect(toolbar!.querySelector(`[data-testid='plugins-filter-${value}']`)).not.toBeNull();
    }
    const style = window.getComputedStyle(toolbar!);
    const paint = style.backgroundColor;
    expect(paint === "" || paint === "rgba(0, 0, 0, 0)" || paint === "transparent").toBe(true);
    expect(style.borderTopWidth === "" || style.borderTopWidth === "0px").toBe(true);
  });
});
