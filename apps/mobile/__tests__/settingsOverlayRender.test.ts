/**
 * @jest-environment jsdom
 */

/**
 * The settings overlay, actually rendered.
 *
 * Everything else about this feature is covered by pure functions — the
 * section catalogue, the URL parsing — and two adversarial reviews made the
 * same point about that: with only those, whole limbs of the feature can be
 * deleted and the suite stays green. Mutations that were green before this
 * file existed:
 *
 *  - `const show = () => true` in `SettingsPane` — every section renders the
 *    whole scroll again, and sectioning is gone;
 *  - making the section list's `onSelect` a no-op — the list stops navigating;
 *  - `Overlay`'s compact branch dropping `children` — no settings content is
 *    reachable on a phone at all, which is a bug that actually shipped in this
 *    PR's first commit and was found by reading rather than by testing.
 *
 * So this asserts the three things that are the feature: one section at a
 * time, the list moves between them, and the phone reaches content rather than
 * only a menu.
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";

/*
  The whole of `convex/react` that any settings panel reaches for, not just
  `useAction`.

  Two screens could not be mounted at all until this grew: the machines card
  at the foot of Profile calls `useConvexAuth` and `PremiumPanel` calls
  `useConvex`, and a narrower mock meant the sweep below could not even
  *render* the two screens whose headings it was written to check. Each stub answers the way an unauthorised,
  clientless console does, which is the state these panels already handle.
*/
jest.mock("convex/react", () => ({
  useAction: () => async () => {
    throw new Error("not used in this test");
  },
  useMutation: () => async () => {
    throw new Error("not used in this test");
  },
  useConvexAuth: () => ({ isAuthenticated: false, isLoading: false }),
  useConvex: () => undefined,
  useQuery: () => undefined,
}));

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { useDemoConsoleData } from "../features/console/useDemoConsoleData";
import { SettingsOverlay } from "../features/console/settings/SettingsOverlay";
import { SharedLinksPanel } from "../features/console/settings/panels/SharedLinksPanel";
import { ActivityPanel } from "../features/console/settings/panels/ActivityPanel";
import type { ConsoleData } from "../features/console/types";
import {
  SETTINGS_SECTIONS,
  type SettingsSectionKey,
} from "../features/console/settings/sections";

const roots: (() => void)[] = [];
afterEach(() => {
  while (roots.length > 0) roots.pop()!();
  document.body.innerHTML = "";
});

function mount(render: () => ReturnType<typeof createElement>): HTMLElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  roots.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  act(() => {
    root.render(render());
  });
  return container;
}

/** The demo console, resolved before mounting — an `act` inside an `act` never flushes. */
function demoData(): ConsoleData {
  let data: ConsoleData | null = null;
  function Probe() {
    data = useDemoConsoleData();
    return null;
  }
  mount(() => createElement(Probe));
  if (data === null) throw new Error("the demo console did not resolve");
  return data;
}

/**
 * Mounts and hands back `document.body`, not the container.
 *
 * `Modal` on react-native-web renders through a portal appended to the body,
 * so the mount container is empty — asserting against it would have been a
 * test that passes on an overlay that draws nothing.
 */
function overlay(
  section: SettingsSectionKey,
  onSelect: (next: SettingsSectionKey) => void = () => {},
  onDismiss: () => void = () => {},
  extra: Partial<Parameters<typeof SettingsOverlay>[0]> = {},
): HTMLElement {
  /*
    The demo console has no `deleteAccount` and no `invitations` — it is the
    landing page's data, where there is no account to act on. Supplying both
    here is what lets these assert the *controls* rather than the headings
    around them: an account section whose card never renders still prints its
    own title, so "the heading is there" passed on a screen with nothing on it.
  */
  const data: ConsoleData = {
    ...demoData(),
    deleteAccount: async () => {},
    invitations: [{ slug: "tomi", token: "invite-token" }],
  };
  mount(() =>
    createElement(SettingsOverlay, { data, section, onSelect, onDismiss, ...extra }),
  );
  return document.body;
}


function toHome(host: HTMLElement): void {
  act(() => {
    (host.querySelector('[data-testid="settings-overlay-back"]') as HTMLElement).click();
  });
}

/** Nothing is folded since the 2026-11-13 rebuild; kept so each test still reads as the steps a person takes. */
function openMore(_host: HTMLElement, _section: string): void {}

/*
  jsdom reports a viewport width of 0, so every mount here takes `Overlay`'s
  **compact** branch. That is the right half to spend a render test on: the
  wide branch shows the list and the content together, where a mistake is
  visible, while compact shows one at a time — and the bug that actually
  shipped in this PR's first commit was compact rendering the list forever and
  the settings never.
*/

describe("a phone reaches the settings, not just a menu", () => {
  test("opens on the section, because that is what was asked for", () => {
    // The regression: `sidebar ?? children` with a sidebar always supplied
    // meant no section content was reachable below 880pt at all.
    const text = overlay("storage").textContent ?? "";
    expect(text).toContain("Cloudflare storage");
  });

  test("one section at a time — storage is not the people screen", () => {
    const text = overlay("storage").textContent ?? "";
    expect(text).not.toContain("Write access is never implied by read");
  });

  test("and the index has no block on it: fast search is on for everyone", () => {
    // Fast search is on for every workspace (2026-10-20): no switch.
    // Mounted alone: a second `overlay()` would assert against both screens.
    const text = overlay("storage").textContent ?? "";
    expect(text).not.toContain("Fast search");
    expect(text).not.toContain("Turn it on");
  });

  test("the workspace page answers which context this is before anything else", () => {
    const text = overlay("workspace").textContent ?? "";
    expect(text).toContain("General");
    expect(text).toContain("Address@ada");
  });

  test("one screen answers who can see it, in four blocks", () => {
    /*
      People, Groups, Shared links and Privacy were four sections, so finding
      out who could read a note meant visiting all four. The point of the
      merge is that the whole answer is on one screen — so this asserts all of
      it, not that a heading exists.
    */
    const host = overlay("sharing");
    act(() => (host.querySelector('[data-testid="shares-view"]') as HTMLElement).click());
    const text = host.textContent ?? "";
    expect(text).toContain("People");
    expect(text).toContain("Groups");
    expect(text).toContain("Shared links2 open");
    expect(text).toContain("Who sees each folder");
    // The demo's own shared link, and the privacy block's live reading.
    expect(text).toContain("Board update");
    expect(text).toContain("Anyone with the link");
    expect(text).toContain("How privacy works");
  });

  test("and it is still the context's own settings, not an app-level pane", () => {
    const text = overlay("sharing").textContent ?? "";
    expect(text).not.toContain("Cloudflare storage");
  });

  test("the demo console cannot pretend to revoke a link", () => {
    // The demo has no `shares.actions`, so a real Revoke button must never
    // appear — only the arming label with nothing behind it would be a demo
    // console pretending to act.
    const host = overlay("sharing");
    expect(host.querySelector('[data-testid^="share-revoke-"]')).toBeNull();
  });

  test("activity is its own section, and the demo offers no key export anywhere", () => {
    // The trail left General in the settings cleanup; General keeps only the
    // workspace itself, and the key export (owner-only, absent in the demo)
    // moved to Storage with no heading left behind when it is absent.
    const activity = overlay("activity");
    expect(activity.querySelectorAll('[data-testid="audit-row"]').length).toBeGreaterThan(0);
    const general = overlay("workspace").textContent ?? "";
    expect(general).not.toContain("Audit trail");
    expect(general).not.toContain("Advanced");
    const storage = overlay("storage");
    expect(storage.textContent ?? "").not.toContain("Encryption keys");
    expect(storage.querySelector('[data-testid="advanced-export-keys"]')).toBeNull();
  });

  test("the binding's health is stated on the list, not as a pill in the bar", () => {
    // The bar's "Connected" pill went in the 2026-10-10 cleanup. A phone still
    // states the bucket's health: the Storage row in the list says it.
    const host = overlay("storage");
    expect(host.querySelector('[data-testid="settings-health"]')).toBeNull();
    toHome(host);
    openMore(host, "workspace");
    const row = host.querySelector('[data-testid="settings-section-storage"]');
    expect((row!.textContent ?? "").replace("Storage", "").trim()).not.toBe("");
  });
});

describe("every setting is on the one page", () => {
  // No search box and nothing folded (2026-11-13). What belongs to one page is a row on it: General
  // opens Meetings, Custom emoji and Built-in folders, and the Tex page opens Messages (2026-12-22).
  test("every page is a row on the home, or on the page it belongs to", () => {
    const host = overlay("workspace");
    toHome(host);
    expect(host.querySelector('[data-testid="settings-search"]')).toBeNull();
    expect(host.querySelector('[data-testid^="settings-more-"]')).toBeNull();
    for (const key of ["profile", "spelling", "tex", "integrations", "workspace", "sharing", "website", "storage", "activity", "feedback"]) {
      expect(host.querySelector(`[data-testid="settings-section-${key}"]`)).not.toBeNull();
    }
    act(() => (host.querySelector('[data-testid="settings-section-workspace"]') as HTMLElement).click());
    const general = overlay("workspace");
    for (const key of ["folders", "meetings", "emoji"]) {
      expect(general.querySelector(`[data-testid="overview-${key}-manage"]`)).not.toBeNull();
    }
  });
});

describe("the list is one press away, and it navigates", () => {
  test("back reveals every section", () => {
    const host = overlay("storage");
    const back = host.querySelector('[data-testid="settings-overlay-back"]');
    expect(back).not.toBeNull();
    act(() => {
      (back as HTMLElement).click();
    });
    openMore(host, "workspace");
    const text = host.textContent ?? "";
    for (const label of ["General", "People & sharing", "Connected apps", "Storage", "Website"]) {
      expect(text).toContain(label);
    }
    expect(host.querySelector('[data-testid="settings-section-premium"]')).toBeNull(); // Context is free (2026-10-20).
  });

  test("pressing a section asks for that section", () => {
    const chosen: string[] = [];
    const host = overlay("storage", (next) => chosen.push(next));
    toHome(host);
    openMore(host, "workspace");
    const row = host.querySelector('[data-testid="settings-section-storage"]');
    expect(row).not.toBeNull();
    act(() => {
      (row as HTMLElement).click();
    });
    expect(chosen).toEqual(["storage"]);
  });

  test("closing asks to close, rather than navigating", () => {
    let closed = 0;
    const host = overlay("storage", () => {}, () => {
      closed += 1;
    });
    // One or the other, never both (Dev, 2026-12-24): a section has its Back, the list its Close.
    expect(host.querySelector('[data-testid="settings-overlay-close"]')).toBeNull();
    toHome(host);
    expect(host.querySelector('[data-testid="settings-overlay-back"]')).toBeNull();
    act(() => (host.querySelector('[data-testid="settings-overlay-close"]') as HTMLElement).click());
    expect(closed).toBe(1);
  });
});

describe("the list is the context switcher too", () => {
  /*
    The old list was the *selected* context's sections and nothing else, so
    changing a workspace's storage meant closing settings, switching contexts
    in the rail, and opening settings again — on a phone, three screens away
    from a setting the person was already looking at the name of.
  */
  function list(onSwitchContext: (slug: string) => void) {
    const host = overlay("workspace", () => {}, () => {}, { onSwitchContext });
    act(() => {
      (host.querySelector('[data-testid="settings-overlay-back"]') as HTMLElement).click();
    });
    act(() => {
      (host.querySelector('[data-testid="settings-workspace-switcher"]') as HTMLElement).click();
    });
    return host;
  }

  test("every context this person can reach is a row", () => {
    const host = list(() => {});
    for (const slug of ["ada", "kim", "town-choir"]) {
      expect(document.querySelector(`[data-testid="settings-context-${slug}"]`)).not.toBeNull();
    }
  });

  test("pressing another context asks to switch to it", () => {
    const asked: string[] = [];
    const host = list((slug) => asked.push(slug));
    act(() => {
      (
        document.querySelector('[data-testid="settings-context-town-choir"]') as HTMLElement
      ).click();
    });
    expect(asked).toEqual(["town-choir"]);
  });

  test("pressing the context you are already in is not a navigation", () => {
    const asked: string[] = [];
    const host = list((slug) => asked.push(slug));
    act(() => {
      (document.querySelector('[data-testid="settings-context-ada"]') as HTMLElement).click();
    });
    expect(asked).toEqual([]);
  });

  test("Switch opens a menu over the page, named and closed by a press outside", () => {
    list(() => {});
    const menu = document.querySelector('[data-testid="settings-workspace-menu"]')!;
    expect([menu.getAttribute("role"), menu.getAttribute("aria-label")]).toEqual(["menu", "Workspace"]);
    act(() => (document.querySelector('[data-testid="settings-workspace-menu-scrim"]') as HTMLElement).click());
    expect(document.querySelector('[data-testid="settings-workspace-menu"]')).toBeNull();
  });

  test("only the open context carries its sections", () => {
    const host = list(() => {});
    openMore(host, "workspace");
    // Two contexts' worth of Storage rows in one list is two answers to "what
    // is my bucket", which is the question the row is there to settle.
    expect(host.querySelectorAll('[data-testid="settings-section-storage"]')).toHaveLength(1);
  });
});


/**
 * The redesign, in the four claims that are the whole of it.
 *
 * Every one of these was green before this block existed, which is the same
 * complaint this file's header opens with: the list rendered, the sections
 * navigated, and none of that noticed that nineteen rows said nothing about
 * what they were set to, or that the section's name was drawn twice.
 *
 * Mutations these catch, and the old suite did not:
 *
 *  - `settingsPreview` returning `null` for everything — the rows go back to
 *    being labels, and the reason for the whole change is gone;
 *  - the workspace switcher leaving "This workspace", or the sections nesting
 *    inside a context row again;
 *  - `Overlay` rendering `title` on a phone's section screen again;
 *  - a second row lit at the same time as the section, which is what the two
 *    stacked highlight bands were.
 */
describe("a row says what it is set to", () => {
  test("Storage carries its verdict, in the list", () => {
    const host = overlay("workspace");
    toHome(host);
    openMore(host, "workspace");
    const row = host.querySelector('[data-testid="settings-section-storage"]');
    expect(row).not.toBeNull();
    // The words are `previews.ts`'s to pin; this pins that the row carries them.
    expect(row!.textContent ?? "").toContain("Storage");
    expect((row!.textContent ?? "").replace("Storage", "").trim()).not.toBe("");
  });

  test("a row with nothing to report says what it is, never an invented value", () => {
    // How Tex talks has no state on `ConsoleData`, by design — so the row
    // carries its one line and its one action, and nothing else.
    const host = overlay("storage");
    toHome(host);
    const row = host.querySelector('[data-testid="settings-section-tex"]');
    expect(row).not.toBeNull();
    expect((row!.textContent ?? "").trim()).toBe("Voice and check-insChange");
  });
});

describe("the workspace is one switcher, under This workspace", () => {
  function listed(host: HTMLElement, selector: string): number {
    const node = host.querySelector(selector);
    if (node === null) throw new Error(`no ${selector}`);
    // Document order, which is what "above" means to a reader and to a
    // screen reader both.
    return Array.prototype.indexOf.call(host.querySelectorAll("*"), node);
  }

  test("after your account's rows and before the workspace's", () => {
    const host = overlay("workspace");
    act(() => {
      (host.querySelector('[data-testid="settings-overlay-back"]') as HTMLElement).click();
    });
    const switcher = listed(host, '[data-testid="settings-workspace-switcher"]');
    expect(listed(host, '[data-testid="settings-section-profile"]')).toBeLessThan(switcher);
    expect(switcher).toBeLessThan(listed(host, '[data-testid="settings-section-sharing"]'));
  });

  test("one thing is lit at a time", () => {
    /*
      The open context used to wear `surface3` and its open section
      `accentDim`, stacked directly on top of each other — the old
      `contextOn`/`rowOn` pair, whose comment worried the two "read as one
      selection spanning both". With the contexts lifted out there is one
      selection left, and this is what says so.
    */
    const host = overlay("storage");
    act(() => {
      (host.querySelector('[data-testid="settings-overlay-back"]') as HTMLElement).click();
    });
    // None on a phone: its list is a menu (settingsPhoneList.test.ts).
    const selected = host.querySelectorAll('[data-testid^="settings-section-"][aria-current="true"]');
    expect(selected).toHaveLength(0);

    /*
      `aria-current` rather than `aria-selected`, and that is the assertion
      rather than an incidental choice of selector: react-native-web drops
      `accessibilityState={{ selected }}` for `role="button"`, so a test
      reading `aria-selected` here would have passed on a list that announced
      nothing. Checked against the rendered DOM before this was written.
    */
    act(() => {
      (host.querySelector('[data-testid="settings-workspace-switcher"]') as HTMLElement).click();
    });
    const chips = document.querySelectorAll('[data-testid^="settings-context-"][aria-checked="true"]');
    expect(chips).toHaveLength(1);
  });
});

describe("the section is named once", () => {
  test("a phone's title bar does not repeat the heading below it", () => {
    /*
      `Overlay`'s bar used to draw `chosen.label`, and `PanelHead` draws the
      same word as the panel's title twenty-four points underneath — about
      seventy points of the first screenful spent restating a word already on
      it. The bar names where Back goes instead.
    */
    const host = overlay("workspace");
    const headings = Array.from(host.querySelectorAll('[role="heading"]')).map(
      (node) => node.textContent ?? "",
    );
    expect(headings.filter((text) => text === "General")).toHaveLength(1);
    expect(headings).not.toContain("Settings");

    // And the way back is named, not a bare chevron.
    const back = host.querySelector('[data-testid="settings-overlay-back"]');
    expect(back?.textContent ?? "").toContain("Settings");
  });

  test("the list screen is titled, because nothing under it is", () => {
    const host = overlay("workspace");
    act(() => {
      (host.querySelector('[data-testid="settings-overlay-back"]') as HTMLElement).click();
    });
    const headings = Array.from(host.querySelectorAll('[role="heading"]')).map(
      (node) => node.textContent ?? "",
    );
    expect(headings).toContain("Settings");
  });
});

describe("the workspace page answers rather than listing properties", () => {
  test("the name and the address, and no second health strip", () => {
    // Storage & search leads with the verdict and the list row says it too.
    const host = overlay("workspace");
    expect(host.querySelector('[data-testid="overview-health"]')).toBeNull();
    expect(host.querySelector('[data-testid="overview-name-value"]')?.textContent).toBe("ada");
  });

  test("it does not repeat the settings list as a card of links", () => {
    // The "This workspace" card linked to Storage and Sharing & Access, which
    // are rows in the list beside this page. It went in the settings cleanup.
    const host = overlay("workspace");
    expect(host.querySelector('[data-testid^="overview-fact-"]')).toBeNull();
  });

  test("it is rows, each a name and its value, with no sentence about the workspace", () => {
    // What kind of workspace this is and the role held in it are on the home, under the workspace picker.
    const text = overlay("workspace").querySelector('[data-testid="overview-identity"]')?.textContent ?? "";
    expect(text).toContain("@ada");
    expect(text).not.toContain("You're the owner");
    expect(text).not.toMatch(/\bowner\b/);
  });
});


describe("every section names itself exactly once", () => {
  /*
    A sweep rather than a sample, because the defect this catches is a whole
    *class* and a spot check is how nine screens of it survived being written.

    Removing the compact title bar's `title` took away the only heading a
    phone's section screen had, and the replacement went into `PanelHead` —
    which nine sections did not use. Measured in jsdom before this was
    written: groups, privacy, apps, profile, invitations, appearance,
    account, devices and premium each returned zero headings, and `groups`
    had no section title of any kind, so its name survived only as a row
    title inside a card.

    "Exactly one" rather than "at least one" is the other half of the change:
    a bar titled "Overview" over a panel titled "Overview" is what this
    started as.
  */
  // Plan is listed only where something is sold; `?settings=premium` lands on General.
  test.each(SETTINGS_SECTIONS.map((e) => [e.key, e.key === "premium" || e.key === "organization" ? "General" : e.label] as const))(
    "%s",
    (key, label) => {
      const host = overlay(key);
      // The page's own title is first and said once; the headings under it are its groups of rows.
      const headings = Array.from(host.querySelectorAll('[role="heading"]')).map(
        (node) => node.textContent ?? "",
      );
      expect(headings[0]).toBe(label);
      expect(headings.filter((heading) => heading === label)).toHaveLength(1);
    },
  );
});

/**
 * Plugins is deprecated in the console, and the sweep above cannot see it.
 *
 * The demo console is deliberately a context that *has* plugins — five in its
 * vault, one built-in switched off — so every assertion above draws the row and
 * would go on drawing it if `SettingsOverlay` hard-coded the section back on.
 * `pluginsExperiment.test.ts` proves the rule; this proves the wire, which is
 * the half a pure test cannot reach: a real context that has never touched a
 * plugin, rendered, with no row on its list.
 */
describe("the Plugins row is off a list that has no plugins behind it", () => {
  /** The demo console with its three plugin views wound back to untouched. */
  function untouched(): ConsoleData {
    const data = demoData();
    return {
      ...data,
      deleteAccount: async () => {},
      invitations: [{ slug: "tomi", token: "invite-token" }],
      plugins: { state: "idle" },
      pluginInstalls: { state: "ready", installs: [], truncated: false, read: async () => {} },
      contextPlugins:
        data.contextPlugins.state === "ready"
          ? {
              ...data.contextPlugins,
              // Every built-in back at its shipped default — on, and chosen by
              // nobody. The row must not survive that.
              plugins: data.contextPlugins.plugins.map((plugin) => ({
                ...plugin,
                enabled: plugin.defaultEnabled,
              })),
            }
          : data.contextPlugins,
    };
  }

  function list(data: ConsoleData): HTMLElement {
    mount(() =>
      createElement(SettingsOverlay, {
        data,
        section: "storage",
        onSelect: () => {},
        onDismiss: () => {},
      }),
    );
    const host = document.body;
    toHome(host);
    openMore(host, "workspace");
    return host;
  }

  test("no row, while the rest of the list is untouched", () => {
    const host = list(untouched());
    expect(host.querySelector('[data-testid="settings-section-plugins"]')).toBeNull();
    expect(host.querySelector('[data-testid="settings-section-storage"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="settings-section-workspace"]')).not.toBeNull();
    expect(host.textContent ?? "").not.toContain("Plugins");
  });

  test("and it is there for the demo, which has five of them", () => {
    // The other half of the same wire: this is not a component that stopped
    // rendering the row, it is one that reads what the context has.
    const data: ConsoleData = {
      ...demoData(),
      deleteAccount: async () => {},
      invitations: [{ slug: "tomi", token: "invite-token" }],
    };
    expect(list(data).querySelector('[data-testid="settings-section-plugins"]')).not.toBeNull();
  });
});

/**
 * A `SettingsOverlay` whose `data` is genuinely live.
 *
 * `overlay()` above snapshots `useDemoConsoleData()` **once** and hands that
 * frozen object to a `SettingsOverlay` mounted separately — which is exactly
 * right for asserting a callback fired (the tests above), and wrong for
 * asserting the screen updates: the two trees share no state, so pressing a
 * context row there proves the click reached `onSwitchContext` and nothing
 * about what got drawn afterwards. This wires them into one component
 * instead, so calling `.selectContext(...)` on the object it returns causes a
 * real re-render with the new context's own `shares` and `advanced` already
 * in the `data` the overlay is holding.
 */
function liveOverlay(section: SettingsSectionKey): {
  host: HTMLElement;
  data: () => ConsoleData;
} {
  let latest: ConsoleData | null = null;
  function Harness() {
    const data = useDemoConsoleData();
    latest = data;
    return createElement(SettingsOverlay, {
      data,
      section,
      onSelect: () => {},
      onDismiss: () => {},
    });
  }
  mount(() => createElement(Harness));
  return {
    host: document.body,
    data: () => {
      if (latest === null) throw new Error("the demo console did not resolve");
      return latest;
    },
  };
}

/**
 * The isolation `useLiveConsoleData`'s `selectedContextId` derivation already
 * carries — proven the security-relevant way, at the query layer, elsewhere —
 * has no equivalent guard at the rendering layer for these two new sections.
 * Cheap to lose silently: `shares`/`advanced` keyed by the wrong id, or a
 * stale closure over the previously-selected context, would show one
 * context's rows on another's screen and nothing here would say so.
 */
describe("a section follows the context it belongs to, not the one beside it", () => {
  test("a shared link belongs to the context that has it, not the one beside it", () => {
    const { host, data } = liveOverlay("sharing");
    const toggle = () => act(() => (host.querySelector('[data-testid="shares-view"]') as HTMLElement).click());
    toggle();
    // @ada is selected first, by `useDemoConsoleData`'s own default.
    expect(host.textContent ?? "").toContain("Board update");
    expect(host.textContent ?? "").not.toContain("Roadmap");

    act(() => {
      data().selectContext("pw");
    });

    const text = host.textContent ?? "";
    expect(text).toContain("Roadmap");
    expect(text).not.toContain("Board update");
  });

  test("an audit row belongs to the context that recorded it, not the one beside it", () => {
    const { host, data } = liveOverlay("activity");
    expect(host.textContent ?? "").toContain("board-update");
    expect(host.textContent ?? "").not.toContain("roadmap");

    act(() => {
      data().selectContext("pw");
    });

    const text = host.textContent ?? "";
    expect(text).toContain("roadmap");
    expect(text).not.toContain("board-update");
  });
});

/**
 * `readOnlyReason` for a non-owner, on both panels directly.
 *
 * Neither the demo console nor any test above ever builds a `SharesView` or
 * an `AuditView` with `actions`/rows absent and `readOnlyReason` set — the
 * demo shows every section's content regardless of the viewed context's role,
 * the same way `DEMO_MEMBERS` always renders. So the sentence a real
 * non-owner is shown had nothing exercising it: dropping it silently renders
 * an empty card with no explanation, and nothing above would have noticed.
 */
describe("what a non-owner is told instead of the controls", () => {
  test("shared links: a non-owner is told whose they are, never that there are none", () => {
    const container = mount(() =>
      createElement(SharedLinksPanel, {
        view: {
          shares: [],
          actions: undefined,
          loading: false,
          failure: null,
          readOnlyReason: "Only an owner of this context can see or revoke the links shared from it.",
        },
      }),
    );
    expect(container.textContent).toBe("Shared linksOnly owners see these");
  });

  test("activity: the reason stands in for the missing audit trail", () => {
    const container = mount(() =>
      createElement(ActivityPanel, {
        view: {
          events: [],
          loading: false,
          failure: null,
          readOnlyReason: "Only an owner of this context can see its audit trail.",
        },
        members: [],
      }),
    );
    expect(container.textContent ?? "").toContain(
      "Only an owner of this context can see its audit trail.",
    );
  });

  /*
    THE PROOF THE PLUGIN CARD PROMISED AND THE PANEL COULD NOT SHOW.

    "Brokered, audited and revocable" is what the consent screen says about a
    network grant, and the audited half was unreadable: `plugin.network` carries
    no path by construction, so the row said only that some plugin reached
    somewhere. The control plane has stored the four fields since the egress
    service landed.

    Both halves are asserted here rather than only the first — a change that
    started drawing every row's `details` would pass a "the line is there" test
    and fail this one.
  */
  test("activity: a plugin's network row names the plugin, the host and what came back", () => {
    const container = mount(() =>
      createElement(ActivityPanel, {
        members: [],
        view: {
            events: [
              {
                eventId: "net-1",
                action: "plugin.network",
                paths: [],
                at: Date.now(),
                actorEmail: "owner@example.test",
                details: {
                  pluginId: "youversion-linker",
                  host: "www.bible.com",
                  method: "GET",
                  status: 200,
                },
              },
              {
                eventId: "write-1",
                action: "file.write",
                paths: ["1-projects/jon-3.md"],
                at: Date.now(),
                actorEmail: "owner@example.test",
                details: { conflictCheck: true },
              },
            ],
            loading: false,
            failure: null,
        },
      }),
    );
    expect(container.textContent ?? "").toContain("A plugin reached the internet");
    expect(
      container.querySelector('[data-testid="audit-detail-net-1"]')?.textContent?.replace(/[\u2066-\u2069]/g, ""),
    ).toBe("youversion-linker · www.bible.com · GET · 200 · just now");
    // And the row beside it, whose details the server also sent, draws only
    // its sentence and when, never those details.
    expect(
      container.querySelector('[data-testid="audit-detail-write-1"]')?.textContent,
    ).toBe("just now");
    expect(container.textContent ?? "").not.toContain("conflictCheck");
  });

});
