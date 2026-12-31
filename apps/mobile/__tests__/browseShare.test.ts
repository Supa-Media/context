/**
 * @jest-environment jsdom
 */

/**
 * SHARE IS REACHABLE FROM THE NOTE.
 *
 * The class of bug this file exists to prevent, and it shipped once: **the
 * control being correct in `menu.ts` and unreachable on a screen.**
 *
 * `fileMenu.test.ts` proves the row's menu offers Share to an owner and hides
 * it from everybody else. All of that was true while the feature was, in
 * practice, missing — on a phone the menu opens on a long press *on a file
 * row*, so somebody reading a note had no row to press and no button to find,
 * and the moment they decide to send a note to a colleague is exactly the
 * moment they are reading it. `BrowsePane`'s own `Empty` copy already states
 * the rule that was broken: "a right-click menu nobody discovers is a feature
 * nobody has."
 *
 * So this mounts the real pane and asserts on what is on the screen. A menu
 * test cannot fail for the reason this one exists.
 *
 * ## This file is the pointer layout's half
 *
 * On a phone the control is no longer in the pane at all. The row it sat in was
 * a breadcrumb, and a breadcrumb is the second band of chrome Obsidian spends
 * nothing on — so the name became an inline title inside the document and Share
 * moved into the top bar's trailing group, where the reference puts its ⋯.
 * `noteChrome.test.ts` is the same claim on that surface, and the two together
 * are what stop the capability going missing on one of them.
 *
 * Everything here therefore mounts at a **pointer width**. Left at jsdom's
 * default the window measures 0, which reads as `compact`, and every assertion
 * below would be about a layout that no longer draws this button.
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";

/*
  The notch and the home indicator, as a number.

  Every screen now clears them through `features/app/Screen.tsx`, which reads
  `useSafeAreaInsets` — and that hook throws outside a `SafeAreaProvider`
  rather than answering zero. Mocking the hook is the same trade
  `appFrameRender.test.ts` makes: the insets are the platform's business, and a
  provider here would be a second thing under test.
*/
/**
 * `BrowsePane` now instantiates its own passphrase controller
 * (`useNoteEncryption`, for the "Password-encrypt content" advanced option
 * and a locked note's own view), which calls `useAction`. None of these
 * renders wrap the tree in a real `ConvexProvider` -- nothing here exercises
 * encryption -- so a stub that refuses if actually called is enough to let
 * the pane mount.
 */
// These layout fixtures have no authenticated gateway session.
jest.mock("../features/agent/useConsoleGrant", () => ({
  useConsoleGrant: () => async () => { throw new Error("No fixture gateway session"); },
}));

let mockShareListAnswer: unknown = { version: 1, kind: "file", base: null, tier: "team", from: null, domains: [], grantees: [] };
let mockShareListArgs: unknown[] = [];

jest.mock("convex/react", () => ({ // useConvex feeds an owner picker, which nothing here opens
  useQueries: () => ({}), useConvex: () => ({ query: async () => undefined }), useMutation: () => async () => ({ ok: true }),
  useQuery: () => undefined,
  // Link controls are available once the owner's access list has loaded: answered in the same turn, so it has.
  useAction: (ref: never) =>
    jest.requireActual<typeof import("convex/server")>("convex/server").getFunctionName(ref).endsWith(":shareListNow")
      ? (args: unknown) => {
          mockShareListArgs.push(args);
          return { then: (land: (answer: unknown) => void) => (land({ list: mockShareListAnswer }), Promise.resolve()) };
        }
      : async () => Promise.reject(new Error("not used in this test")),
}));

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));

// React refuses to run `act` without this, and warns on every call otherwise.
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { BrowsePane } from "../features/console/panes/BrowsePane";
import type { ConsoleData } from "../features/console/types";
import type { FileBrowser } from "../features/console/files/browser";
import type { FolderListing } from "../features/console/files/types";
import { emptyEditor } from "../features/console/files/editor";

const roots: (() => void)[] = [];
afterEach(() => {
  while (roots.length > 0) roots.pop()!();
  document.body.innerHTML = "";
});

/**
 * A pointer window.
 *
 * react-native-web measures `document.documentElement.clientWidth`, which jsdom
 * reports as 0 — see `appFrameRender.test.ts` for the full trap. Zero reads as
 * `compact`, which is the one density this file is *not* about.
 */
function pointerWidth(): void {
  Object.defineProperty(document.documentElement, "clientWidth", {
    value: 1440,
    configurable: true,
  });
  Object.defineProperty(document.documentElement, "clientHeight", {
    value: 900,
    configurable: true,
  });
  window.dispatchEvent(new Event("resize"));
}

function mount(element: ReturnType<typeof createElement>): HTMLElement {
  pointerWidth();
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  roots.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  act(() => {
    root.render(element);
  });
  return container;
}

const NOTE = "1-projects/plan.md";
/** A note no listing in the fixture holds — a link followed on a cold load. */
const UNLOADED = "3-resources/mcp/granola.md";

const LISTING: FolderListing = {
  path: "1-projects",
  folderDefault: "team",
  entries: [
    {
      kind: "file",
      path: NOTE,
      name: "plan.md",
      visibility: "team",
      inherited: "team",
      exception: false,
      readOnly: false,
    },
  ],
  truncated: false,
  manifestUsable: true,
};

/**
 * A console with one note open.
 *
 * A literal rather than the demo hook, because the two things under test —
 * `canShare` and `readOnly` — are exactly the fields the demo pins to `false`.
 */
function dataWith(over: Partial<FileBrowser> = {}, entry: Partial<FolderListing["entries"][number]> = {}): ConsoleData {
  const path = entry.path ?? NOTE;
  /**
   * The listing is keyed by the entry's **parent folder**, because that is how
   * `findEntry` looks it up — the root is `""`, not the folder name.
   *
   * The first version of this fixture always keyed `"1-projects"`, so the
   * `privacy.md` case found no entry at all and the pane rendered no button for
   * the wrong reason. Sabotaging the read-only check turned nothing red, which
   * is how that surfaced: the test was asserting the absence of a control on a
   * screen that had no note open.
   */
  const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  const files = {
    canEdit: true,
    /*
      The browser has caught up with the context the console selected, which is
      what a console anybody is looking at looks like. `BrowsePane` draws no
      breadcrumb and no note action row until it has — the pill and the folders
      come from two places, and for the commits after a switch they name two
      different contexts. Absent here, this fixture was a console mid-switch.
    */
    contextId: "w1",
    loading: false,
    busy: false,
    listings: {
      [folder]: {
        ...LISTING,
        path: folder,
        entries: [{ ...LISTING.entries[0], ...entry, path }],
      },
    },
    expanded: new Set<string>(),
    toggleFolder: () => {},
    selectedPath: path,
    opening: null,
    select: () => {},
    editor: emptyEditor,
    setDraft: () => {},
    save: () => {},
    useTheirs: () => {},
    keepMine: () => {},
    conflict: null,
    resolveWith: () => {},
    discard: () => {},
    notice: null,
    dismissNotice: () => {},
    clipboard: null,
    copy: () => {},
    cut: () => {},
    paste: () => {},
    copyTo: () => {},
    createNote: () => {},
    createFolder: () => {},
    rename: () => {},
    move: () => {},
    duplicate: () => {},
    archive: () => {},
    destroy: () => {},
    setVisibility: () => {},
    canSetVisibility: true,
    canShare: true,
    shares: [],
    share: () => {},
    revokeShare: () => {},
    setSharePreviewTitle: () => {},
    ...over,
  // No move into another context is running. `BrowsePane` reads this on
  // every render, so a fixture without it crashes the pane rather than
  // failing the assertion the test was written for.
  contextMoves: [],
  } as unknown as FileBrowser;

  const data = {
    loading: false,
    contexts: [{ id: "w1", slug: "nora", displayName: "nora", role: "owner" }],
    selectedContextId: "w1",
    selectContext: () => {},
    storage: { status: "connected" },
    files,
    members: { rows: [], invitations: [] },
  } as unknown as ConsoleData;

  return data;
}

function paneWith(
  over: Partial<FileBrowser> = {},
  entry: Partial<FolderListing["entries"][number]> = {},
): HTMLElement {
  return mount(createElement(BrowsePane, { data: dataWith(over, entry) }));
}

/**
 * A pane that can be re-rendered, which is the only way to reach the case
 * below: `<Slot/>` in `app/(app)/(workspace)/_layout.tsx` reconciles by component
 * type with **no `key`**, so this component and its `sharing` state survive
 * `/console/@a` → `/console/@b`. A fresh mount per assertion cannot see that.
 */
function paneRoot(): {
  container: HTMLElement;
  render: (data: ConsoleData) => void;
} {
  pointerWidth();
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  roots.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  return {
    container,
    render: (data: ConsoleData) =>
      act(() => {
        root.render(createElement(BrowsePane, { data }));
      }),
  };
}

function press(testID: string): void {
  pressIn(document.body, testID);
}

/**
 * A trigger measures itself on a zero-delay timer, then its menu opens: the
 * shared `Menu`, portalled to the page.
 */
async function pressMenu(testID: string): Promise<void> {
  press(testID);
  await act(async () => {
    await new Promise((done) => setTimeout(done, 0));
  });
}

/**
 * The same press, scoped to one pane.
 *
 * `paneRoot` appends to `document.body`, so a test that mounts two panes has
 * two of every control in the document and a body-wide query answers about the
 * first one. Scoping is the difference between comparing two states and
 * pressing the same one twice.
 */
function pressIn(scope: ParentNode, testID: string): void {
  const node = scope.querySelector<HTMLElement>(`[data-testid="${testID}"]`);
  if (node === null) throw new Error(`no element with testID ${testID}`);
  act(() => {
    for (const type of ["mousedown", "mouseup", "click"]) {
      node.dispatchEvent(new MouseEvent(type, { bubbles: true }));
    }
  });
}

/**
 * By its label, for the controls that carry no `testID`.
 *
 * The dialog's buttons are addressed the way a person addresses them, which is
 * also what a screen reader announces — and it is the assertion that survives
 * the label changing, because it fails loudly rather than silently matching
 * nothing.
 */
function pressLabel(label: string): void {
  const node = document.body.querySelector<HTMLElement>(`[aria-label="${label}"]`);
  if (node === null) throw new Error(`no control labelled ${label}`);
  for (const type of ["mousedown", "mouseup", "click"]) {
    node.dispatchEvent(new MouseEvent(type, { bubbles: true }));
  }
}

/** The dialog names the note it is about; that is what makes a stale one visible. */
const shareDialogFor = (name: string) =>
  document.body.querySelector(`[aria-label="Share ${name}"]`);

describe("an owner reading a note can share it", () => {
  /**
   * THE test. Remove the button from `BrowsePane` and this fails while every
   * assertion in `fileMenu.test.ts` stays green — which is exactly what
   * happened.
   */
  test("the open note carries a Share control", () => {
    const pane = paneWith();
    expect(pane.querySelector('[data-testid="browse-share"]')).not.toBeNull();
  });

  /**
   * It used to read "Share…" in words, and the ellipsis was the assertion: a
   * button that promises a dialog rather than an immediate act.
   *
   * The control is a glyph now, matching the phone, so the words are in the
   * accessible name instead of the text. That is the half worth pinning — a
   * screen reader and an end-to-end test both reach for the label, and an icon
   * with no name is the failure this check exists to catch. What is gone is the
   * ellipsis, which cannot be drawn in a padlock-sized target.
   */
  /**
   * The padlock beside it is not coming back.
   *
   * `_layout.tsx` took it off the phone for a reason it states at length: two
   * controls for one question, overlapping on the dangerous state, with
   * audience moved inside `ShareDialog` as named positions and the public step
   * confirmed in words. An earlier version drew it here as an icon while claiming to match
   * the phone, which reintroduced on a pointer layout exactly what the phone
   * had removed.
   *
   * Nothing became unreachable: the dialog this row opens takes `onSetScope`.
   * That is what makes this check an assertion about *where* the control is
   * rather than about whether it exists.
   */
  test("and the row carries no second control for the same question", () => {
    const pane = paneWith();
    expect(pane.querySelector('[data-testid="browse-visibility"]')).toBeNull();
  });

  test("and it names itself, for anything that cannot see a glyph", () => {
    const pane = paneWith();
    const share = pane.querySelector('[data-testid="browse-share"]');
    expect(share?.getAttribute("aria-label")).toBe("Share");
  });

  /**
   * AND IT IS NOT ON THE EDGE OF THE WINDOW.
   *
   * The gutter was written — as `noteHeadCompact` — and applied by
   * `compact && styles.noteHeadCompact`, on a row whose only render site is
   * gated on `!compact`. So the one density that draws this row got none of
   * it, and the style sat in the sheet looking like the problem was handled.
   * The owner's report was that Share sits "a little too close to the edge".
   *
   * That is a guard nobody had checked, and the reason this is an assertion
   * about a *number* rather than about a class being present: the padding
   * moving back onto a branch that cannot fire would read the same in a diff
   * and fail here.
   */
  test("and the row holds it off the trailing edge", () => {
    const pane = paneWith();
    const share = pane.querySelector<HTMLElement>('[data-testid="browse-share"]');
    const row = share?.parentElement;
    if (row == null) throw new Error("Share is not in a row");

    // react-native-web writes `StyleSheet.create` values into an injected
    // sheet, so this is read off the row's resolved style rather than off an
    // inline attribute — `padding-right` is the claim, however it arrives.
    expect(Number.parseFloat(window.getComputedStyle(row).paddingRight)).toBeGreaterThan(0);
  });
});

/**
 * **The button was the whole test, and everything past it was unpinned.**
 *
 * Nothing pressed it. Measured: pointing `onPress` at `"privacy.md"` — so that
 * the button on any note opens a dialog for the access map — left all 1,668
 * checks green, as did making the button inert, as did rendering the dialog
 * unconditionally for every open note. The file's own read-only test is *about*
 * `privacy.md`, which is what makes the first of those worth naming.
 */
/**
 * **Copy link did nothing, said nothing, and left you in a modal.**
 *
 * Three complaints, one press. The copy itself is `copyShareLink.test.ts` —
 * this is what the dialog does with the answer.
 *
 * The old shape relabelled its own button "Copied" and stayed open, which puts
 * the confirmation inside a modal the person has just finished with and then
 * throws it away when they close it. Closing is what says the copy landed; a
 * line saying so as well stayed above the note (Sayo, 2026-12-15).
 */
describe("copying a link finishes the job", () => {
  test("a copy that landed closes the dialog", async () => {
    const pane = paneRoot();
    pane.render(dataWith({ copyShareLink: async () => ({ ok: true, message: null }) }));
    press("browse-share");
    expect(shareDialogFor("plan.md")).not.toBeNull();

    await act(async () => {
      pressLabel("Copy link");
    });

    expect(shareDialogFor("plan.md")).toBeNull();
  });

  test("…and a copy that did not stays open", async () => {
    /*
      The positive control, and a real state rather than a defensive one: a
      browser can refuse the clipboard, and a private window or blocked site
      data can take it away entirely. The notice raised in that case carries
      the URL, and closing the one surface that could show it again would be
      the unhelpful half of honesty.
    */
    const pane = paneRoot();
    pane.render(
      dataWith({
        copyShareLink: async () => ({
          ok: false,
          message: "Couldn't reach the clipboard. The link is https://context.lc/x",
        }),
      } as never),
    );
    press("browse-share");

    await act(async () => {
      pressLabel("Copy link");
    });

    expect(shareDialogFor("plan.md")).not.toBeNull();
    /*
      **And it says so inside the dialog.** The pane's notice line is *behind*
      this modal, so raising the failure there is a message nobody can read —
      which, on a platform where every copy failed, made Copy link a button
      that did nothing at all. The URL rides along because the clipboard is the
      only part that failed and the person still wants the link.
    */
    const problem = document.body.querySelector('[data-testid="share-copy-problem"]');
    expect(problem).not.toBeNull();
    expect(problem!.textContent).toContain("https://context.lc/x");
  });

  test("a link that could not be made says nothing here, because the server did", async () => {
    // `message: null` means `createTeamShare` refused and its own sentence is
    // already in the pane. Repeating a symptom over a real refusal is worse
    // than saying nothing.
    const pane = paneRoot();
    pane.render(
      dataWith({ copyShareLink: async () => ({ ok: false, message: null }) } as never),
    );
    press("browse-share");
    await act(async () => {
      pressLabel("Copy link");
    });

    expect(shareDialogFor("plan.md")).not.toBeNull();
    expect(document.body.querySelector('[data-testid="share-copy-problem"]')).toBeNull();
  });

  test("the press mints and copies in one call, naming this note", async () => {
    // One call, not "get a URL then write it" — see `copyShareLink.test.ts`
    // for why that order is the whole bug. Asserted on the argument because
    // the dialog is what decides *which* note is being copied.
    const asked: unknown[] = [];
    const pane = paneRoot();
    pane.render(
      dataWith({
        copyShareLink: async (target: unknown) => {
          asked.push(target);
          return { ok: true, message: null };
        },
      } as never),
    );
    press("browse-share");
    await act(async () => {
      pressLabel("Copy link");
    });

    expect(asked).toEqual([{ kind: "team", path: NOTE }]);
  });
});

/**
 * **THE regression.** The lock's third position publishes a note by unlisted
 * link, and the only Copy button within reach of somebody who had just pressed
 * it minted a *team* link — a `/console/@…` URL, which shows nothing at all to
 * the person it was sent to. Reported from a real paste.
 *
 * The dialog holds three audiences now and each has its own control, so the
 * failure this pins is not "the wrong words" but "the wrong link": every check
 * below asserts which target a press asks for, because that is the thing that
 * was wrong and the thing a tidy-up could get wrong again.
 */
describe("the unlisted link has a control of its own", () => {
  const openShare = {
    shareId: "s-open",
    token: "b".repeat(64),
    recipient: "Anyone with the link",
    audience: "anyone" as const,
    entryPath: NOTE,
    titleInPreview: true,
    previewTitle: "Plan",
    collecting: false,
    createdAt: 1,
  };

  test("its press asks for the unlisted link, never the team one", async () => {
    const asked: unknown[] = [];
    const pane = paneRoot();
    pane.render(
      dataWith({
        // The row exists only where a link does — see below.
        shares: [openShare],
        copyShareLink: async (target: unknown) => {
          asked.push(target);
          return { ok: true, message: null };
        },
      } as never),
    );
    press("browse-share");
    await act(async () => {
      press("share-open-link");
    });

    expect(asked).toEqual([{ kind: "link", path: NOTE }]);
  });

  /**
   * One pane per case. `ShareDialog` is a `Modal`, which react-native-web
   * renders outside the pane's own container, so a test that mounted two panes
   * to compare states would be reading one dialog twice.
   */
  /**
   * **This row no longer mints anything, and that is the point.**
   *
   * It used to read "Create link" when there was none — minting exactly the
   * share row the top bar's padlock minted on its third press. Two controls,
   * one state, one screen: the complaint this whole change answers. Whether a
   * link exists is now the audience control's question, and this row's only
   * job is handing you the link that does exist.
   *
   * So with none, the row is **absent** rather than offering to copy nothing —
   * the console's standing rule, applied to a row instead of a button.
   */
  /**
   * THE SHORT LINK'S FIELD, ON THE SCREEN IT IS CLAIMED FROM.
   *
   * It shipped unreachable. `ShareDialog` drew the block correctly and
   * `Explorer` wired it, and this pane — the one the pointer console actually
   * renders — passed every other handler and not `onSetSlug`, so the block's
   * own "absent when nothing is wired to claim with" guard hid it on the
   * surface people use. A component test could not see that, because it
   * supplies the prop itself.
   *
   * Which is the failure this whole file was written about, one control over:
   * correct in the component, unreachable on a screen.
   */
  test("the short link's field is reachable from the pane, not just from the dialog", async () => {
    const pane = paneRoot();
    pane.render(dataWith({ shares: [openShare] } as never));
    press("browse-share");
    await act(async () => {});

    expect(document.body.querySelector('[data-testid="share-short-link"]')).not.toBeNull();
    press("share-short-link-add"); // the editor opens on Add
    expect(
      document.body.querySelector('[data-testid="share-short-link-name"]'),
    ).not.toBeNull();
  });

  /**
   * ANSWER-TAKING, ON THE SCREEN IT IS SWITCHED ON FROM.
   *
   * The short link's field shipped unreachable for exactly this reason: the
   * dialog drew the block, `Explorer` wired it, and this pane — the one the
   * pointer console actually renders — passed every other handler and not the
   * new one. A component test cannot see that, because it supplies the prop
   * itself. This switch is the one control on the screen that hands out a
   * WRITE, so it gets the check the last one had to earn.
   */
  test("the answer-taking switch is reachable from the pane, not just from the dialog", async () => {
    const pane = paneRoot();
    pane.render(dataWith({ shares: [openShare] } as never));
    press("browse-share");
    await act(async () => {});

    expect(document.body.querySelector('[data-testid="share-collect-row"]')).not.toBeNull();
    expect(document.body.querySelector('[data-testid="share-collect-switch"]')).not.toBeNull();
  });

  test("...and pressing it asks for that row, with the state it is going to", async () => {
    const asked: unknown[] = [];
    const pane = paneRoot();
    pane.render(
      dataWith({
        shares: [openShare],
        setShareCollecting: async (shareId: string, on: boolean) => {
          asked.push([shareId, on]);
          return true;
        },
      } as never),
    );
    press("browse-share");
    await act(async () => {});
    press("share-collect-switch");
    await act(async () => {});
    expect(asked).toEqual([["s-open", true]]);
  });

  test("...and it says what it hands out before it is pressed", async () => {
    // Everything else on this screen gives somebody a read. This one lets a
    // stranger with no account append to a file in the owner's own bucket, and
    // that has to be on the screen rather than in a help page.
    const pane = paneRoot();
    pane.render(dataWith({ shares: [openShare] } as never));
    press("browse-share");
    await act(async () => {});
    const row = document.body.querySelector('[data-testid="share-collect-row"]');
    expect(row?.textContent).toContain("without an account");
  });

  test("with no link yet, there is no row at all — nothing here creates one", () => {
    const pane = paneRoot();
    pane.render(dataWith());
    press("browse-share");
    expect(document.body.querySelector('[data-testid="share-open-link"]')).toBeNull();
    expect(
      document.body.querySelector('[data-testid="share-open-link-revoke"]'),
    ).toBeNull();
    // The positive control: the sheet did open, so this cannot pass on a
    // dialog that failed to mount.
    expect(document.body.querySelector('[data-testid="share-access"]')).not.toBeNull();
  });

  test("with one live, it offers to copy that link and to take it back", async () => {
    const pane = paneRoot();
    pane.render(dataWith({ shares: [openShare] } as never));
    press("browse-share");
    expect(
      document.body.querySelector('[data-testid="share-open-link"]')?.textContent,
    ).toContain("Copy link");
    await pressMenu("share-more"); // turning it off is rarer, so it is in the header menu
    expect(document.body.querySelector('[data-testid="share-open-link-revoke"]')).not.toBeNull();
  });

  test("revoking asks for that row, and not for some other share on the note", async () => {
    const revoked: string[] = [];
    const pane = paneRoot();
    pane.render(
      dataWith({
        shares: [
          { ...openShare, shareId: "s-person", audience: "name", recipient: "@juno" },
          openShare,
        ],
        revokeShare: (id: string) => revoked.push(id),
      } as never),
    );
    press("browse-share");
    await pressMenu("share-more");
    press("share-open-link-revoke");
    expect(revoked).toEqual(["s-open"]);
  });

  /**
   * The sentence next to it says what revoking cannot do. An owner who thinks
   * taking the link back un-publishes the note will hand it out more freely
   * than one who knows it only closes the door.
   */
  test("the copy says a revoke cannot take back a copy already made", async () => {
    const pane = paneRoot();
    pane.render(dataWith({ shares: [openShare] } as never));
    press("browse-share");
    await pressMenu("share-more");
    press("share-help-toggle"); // the long sentences live in "How sharing works"
    const text = document.body.textContent ?? "";
    expect(text).toContain("Anyone with the link");
    expect(text).toMatch(/no account, no sign-in/i);
    expect(text).toMatch(/cannot take back a copy somebody already has/i);
  });
});

describe("the dialog is about the note the reader is looking at", () => {
  test("pressing Share opens a dialog named after this note", () => {
    const pane = paneRoot();
    pane.render(dataWith());
    expect(shareDialogFor("plan.md")).toBeNull();
    press("browse-share");
    expect(shareDialogFor("plan.md")).not.toBeNull();
  });

  /**
   * **The one that matters.** `{sharing !== null ? <ShareDialog … />}` re-checks
   * nothing — not `canShare`, not the selection, not `readOnly` — and `<Slot/>`
   * reconciles this pane by component type with no `key`, so `sharing` survives
   * a context switch.
   *
   * Left open, submitting called the *new* context's `share` with the *old*
   * context's path. `createShare` checks `requireWorkspaceRole(owner)` and the
   * path's syntax, and never that the path exists in that workspace — so under
   * PARA conventions, where `1-projects/plan.md` plausibly exists in both, the
   * owner grants a recipient read access to a note they did not aim at.
   *
   * The guard closes the keyboard route too. `BrowsePane` reports no
   * `onOverlayChange`, so every GLOBAL binding fires behind this dialog and the
   * palette can change the selection under it; a dialog pinned to the current
   * selection cannot then act on a stale path.
   */
  test("it does not follow the reader into another context", () => {
    const pane = paneRoot();
    pane.render(dataWith());
    press("browse-share");
    // The positive control: without it, a dialog that never opened would
    // satisfy the assertion below.
    expect(shareDialogFor("plan.md")).not.toBeNull();

    const shareB = jest.fn();
    pane.render(
      dataWith(
        { selectedPath: "1-projects/other.md", share: shareB },
        { path: "1-projects/other.md", name: "other.md" },
      ),
    );

    expect(shareDialogFor("plan.md")).toBeNull();
    expect(shareB).not.toHaveBeenCalled();
  });

  test("nor does it outlive the capability that opened it", () => {
    const pane = paneRoot();
    pane.render(dataWith());
    press("browse-share");
    expect(shareDialogFor("plan.md")).not.toBeNull();

    // Ownership can go away under a mounted console — that is the whole subject
    // of `explorerMenuStaleGate.test.ts`. A dialog is a control like any other:
    // absent, not present-and-refused.
    pane.render(dataWith({ canShare: false }));
    expect(shareDialogFor("plan.md")).toBeNull();
  });
});

describe("who does not get it", () => {
  /**
   * Owner-only, and absent rather than disabled — the same rule the menu
   * applies. Sharing decides who reads a note, which is not an editor's to
   * decide, and the server refuses them with `minimum: "owner"` regardless.
   */
  test("an editor does not", () => {
    const pane = paneWith({ canShare: false });
    expect(pane.querySelector('[data-testid="browse-share"]')).toBeNull();
  });

  /**
   * `privacy.md` is the access map. Handing it to somebody enumerates every
   * private folder by name, and `createShare` refuses it — but the control must
   * not be offered in the first place.
   */
  test("a read-only file like privacy.md does not", () => {
    const pane = paneWith({}, {
      path: "privacy.md",
      name: "privacy.md",
      readOnly: true,
    });
    /*
      The note IS open — otherwise this would pass for the wrong reason, which
      is what the first version of this test did.

      This used to prove that by finding `privacy` in the pane: the breadcrumb's
      leaf, minus its extension. The pointer breadcrumb draws folders only now
      — the note's name is the H1 below it and the tab above it, and a line that
      repeats both in a smaller face is a line a reader learns to skip — so this
      file has no folders and therefore no crumbs at all.

      `access map` replaced it, from the visibility clause at the end of the
      path line, until that clause was removed too (2026-09-27). The witness
      now is the note's own bar: `NoteBar` is drawn for a selected *file* only,
      so it cannot appear unless a note is open. `Write in
      markdown…` is the editor's own placeholder, which pins the second half —
      the note is open *in the editor*, not merely selected somewhere.
    */
    expect(pane.querySelector('[data-testid="note-bar"]')).not.toBeNull();
    expect(pane.textContent).toContain("Write in markdown");
    expect(pane.querySelector('[data-testid="browse-share"]')).toBeNull();
  });

  /**
   * The control against the one above: the same fixture, read-only off, shows
   * the button. Without this pair, a fixture that renders no note at all would
   * satisfy the negative test forever.
   */
  test("…and the same file would get one if it were an ordinary note", () => {
    const pane = paneWith({}, { path: "readme.md", name: "readme.md", readOnly: false });
    expect(pane.querySelector('[data-testid="browse-share"]')).not.toBeNull();
  });

  test("a console with nothing open does not", () => {
    const pane = paneWith({ selectedPath: null });
    expect(pane.querySelector('[data-testid="browse-share"]')).toBeNull();
  });
});

/* -------------------------------------------------------------------------- */

describe("a URL that names a note does not say 'choose a note' first", () => {
  /**
   * **Reported from a hard refresh of `/console/@nora?note=…`: an ugly
   * flicker.**
   *
   * The note opens only once the workspace list has landed and the file browser
   * has caught up with it — a whole round trip — and until then this region drew
   * the context's name in a heading over a line telling somebody to choose a
   * note. On a URL that had already chosen one. The copy is right for an empty
   * console and is the opposite of what is happening here, and then it jumps.
   *
   * A render test rather than a pure one, because what was wrong was what was on
   * the screen during a gap that no pure function has a name for.
   */
  test("the empty state is suppressed while the named note is on its way", () => {
    const container = mount(
      createElement(BrowsePane, {
        data: dataWith({ selectedPath: null }),
        pendingNote: "1-projects/plan.md",
      }),
    );
    expect(container.textContent ?? "").not.toContain("Choose a note");
  });

  test("and is still there for a console that really has nothing open", () => {
    // The negative control. Without it, deleting `Empty` outright would pass
    // the test above — and an empty console would have nothing to say at all.
    const container = mount(
      createElement(BrowsePane, { data: dataWith({ selectedPath: null }) }),
    );
    // The mark and the headline, and nothing under them (Sayo, 2026-12-14: the line naming the workspace is gone).
    const empty = container.querySelector('[data-testid="browse-empty"]');
    expect(empty?.textContent).toMatch(/^#?Choose a note$/);
    expect(container.textContent ?? "").not.toMatch(/choose a note to read|right-click/i);
  });

  test("nor once the browser has taken it and is reading the body", () => {
    /**
     * **The half the first fix missed, filmed on a phone.**
     *
     * `pendingNote` is `null` again the instant `select` lands — and at that
     * moment the note's body is still a Convex action away, so `selectedPath`
     * names something `entryAt` cannot answer for and the empty state came
     * straight back. In the recording it is the *longer* of the two gaps: a
     * quarter of a second of "Choose a note to read or edit it" over a URL
     * that had chosen one, on every refresh.
     *
     * The URL's own note is deliberately **not** passed here: this is the
     * state after the browser has taken it, which is exactly where the first
     * fix stopped looking.
     */
    const container = mount(
      createElement(BrowsePane, {
        /*
          A path the listings cannot answer for — which is the state, not a
          contrivance: on a cold load the only folder fetched is the root, and
          the note being opened is two levels down. `entryAt` has nothing, so
          `selected` is null and this is the branch that used to say "Choose a
          note".
        */
        data: dataWith({ selectedPath: UNLOADED, opening: UNLOADED }),
        pendingNote: null,
      }),
    );
    expect(container.textContent ?? "").not.toContain("Choose a note");
  });

  test("but a read that failed lands back on the empty state, not on a blank page", () => {
    /*
      The control on the control. `opening` is not "a path is selected" — it is
      "the contents are on their way" — and a read that comes back refused
      clears it. Were it left set, a note that genuinely will not open would be
      a blank region under a notice, with nothing telling anybody what to do
      next, and no test above would have noticed.
    */
    const container = mount(
      createElement(BrowsePane, {
        data: dataWith({ selectedPath: null, opening: null, notice: "That file does not exist." }),
        pendingNote: null,
      }),
    );
    expect(container.textContent ?? "").toContain("Choose a note");
  });

  test("a note that has opened is the note, not a blank region", () => {
    // The gap closes when the body arrives: `opening` goes back to `null` and
    // the entry is answerable, so this cannot become a pane that is
    // permanently blank.
    const container = mount(
      createElement(BrowsePane, {
        data: dataWith(),
        pendingNote: null,
      }),
    );
    expect(container.textContent ?? "").not.toContain("Choose a note");
    expect(container.textContent ?? "").not.toBe("");
  });
});

describe("the demo console does not wait for a live access list", () => {
  afterEach(() => {
    mockShareListAnswer = { version: 1, kind: "file", base: null, tier: "team", from: null, domains: [], grantees: [] };
    mockShareListArgs = [];
  });

  test("with no answer from Convex, the demo still draws its share dialog", () => {
    /*
      The WebKit suite's encryption cases open Share on the fixture console,
      whose workspace ids are literals ("ada") while the app still mounts a
      Convex client. Asking that client for a grant list left the dialog on
      "Checking who has access" forever and cost the optional full browser run
      six minutes of timeouts (2026-12-30). A demo console has nothing live to
      ask, so it must never make that query and must draw the dialog at once.
    */
    mockShareListAnswer = undefined;
    mockShareListArgs = [];
    const data = dataWith({ contextId: "ada" });
    (data as ConsoleData & { demo?: boolean; selectedContextId?: string }).demo = true;
    (data as ConsoleData & { selectedContextId?: string }).selectedContextId = "ada";
    mount(createElement(BrowsePane, { data }));
    press("browse-share");
    expect(shareDialogFor("plan.md")).not.toBeNull();
    expect(document.body.textContent ?? "").not.toContain("Checking who has access");
    expect(document.body.querySelector('[data-testid="share-more"]')).not.toBeNull();
    expect(mockShareListArgs).toEqual([]);
  });
});
