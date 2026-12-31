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
 *  2. **A row is a name and its switch.** The state is on the switch, and the
 *     group's heading counts both halves (settings board, 2026-12-22).
 *  3. **A reader who cannot change anything reads On or Off, and is shown no control.**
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
  settingsErrorNote,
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

function card(view: ContextPluginsView): HTMLElement {
  return mount(createElement(ContextPluginsCard, { view }));
}

function controlLabels(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll("[role='button']")).map(
    (node) => (node.getAttribute("aria-label") ?? node.textContent) ?? "",
  );
}

describe("the wording, without mounting anything", () => {
  test("the count says both halves once anything is off", () => {
    expect(contextCountLabel([FORMS, MEETINGS, DRAWINGS])).toBe("2 on, 1 off");
    expect(contextCountLabel([FORMS, DRAWINGS])).toBe("2 on");
  });

  test("the button says what pressing it does, never what the state is", () => {
    // A control labelled "On" is a control whose press is a guess. The label is
    // the verb, so a screen reader gets the action without an extra attribute
    // restating the pill beside it.
    expect(switchLabel(FORMS)).toBe("Turn off");
    expect(switchLabel(MEETINGS)).toBe("Turn on");
  });

  test("an unreadable settings file is named, and says nothing was changed", () => {
    expect(settingsErrorNote(null)).toBeNull();
    const note = settingsErrorNote("not valid JSON") ?? "";
    expect(note).toContain("not valid JSON");
    expect(note).toContain("stays on for now");
    expect(note).toContain("Nothing was changed");
  });
});

describe("the card", () => {
  test("draws every plugin with its state on the switch, and in words where there is none", () => {
    const container = card(ready());
    const text = container.textContent ?? "";
    expect(text).toContain("Markdown forms");
    expect(text).toContain("Meetings");
    expect(text).toContain("2 on, 1 off");
    // Not colour alone: the switch carries the state (aria-checked).
    const forms = container.querySelector("[data-testid='context-plugin-toggle-context-forms']");
    expect(forms?.getAttribute("aria-checked")).toBe("true");
    const meetings = container.querySelector("[data-testid='context-plugin-toggle-context-meetings']");
    expect(meetings?.getAttribute("aria-checked")).toBe("false");
    // A reader with no switch is told the state in words.
    const member = card(ready({ canManage: false, actions: undefined })).textContent ?? "";
    expect(member).toContain("On");
    expect(member).toContain("Off");
  });

  test("a member sees the list and its state, and no switches", () => {
    const container = card(ready({ canManage: false, actions: undefined }));
    expect(container.textContent).toContain("Markdown forms");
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
    expect(container.textContent).toContain("These are showing their defaults");
    expect(container.textContent).toContain("not valid JSON");
  });

  test("a failure here says nothing was changed", () => {
    const container = card({ state: "failed", reason: "storage: 403" });
    expect(container.textContent).toContain("storage: 403");
    expect(container.textContent).toContain("Nothing was changed.");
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
    expect(container.textContent).toContain("Only an owner can see these");
    expect(container.textContent).toContain("Markdown forms");
  });

  test("a bucket with no .obsidian/ at all still shows its Context plugins", () => {
    const container = panel({
      state: "ready",
      inventory: { found: 0, scanned: 0, truncated: false, checkedAt: "2026-09-14", plugins: [] },
    });
    expect(container.textContent).toContain("No plugins found");
    expect(container.textContent).toContain("Markdown forms");
  });

  test("a storage failure reading the vault does not take them down with it", () => {
    const container = panel({ state: "failed", reason: "storage: 403" });
    expect(container.textContent).toContain("storage: 403");
    expect(container.textContent).toContain("Markdown forms");
  });

  test("a scan nobody has run does not hide them behind a button", () => {
    const container = panel({ state: "idle" });
    expect(container.textContent).toContain("Check what plugins can do");
    expect(container.textContent).toContain("Markdown forms");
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
 */
describe("a row's control is a switch", () => {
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
});
