import { useMemo, useState } from "react";
import { installE2EEncryptionFixture } from "./e2eEncryptionFixture";
import { useDemoConsoleData } from "./useDemoConsoleData";
import type { ConsoleData } from "./types";

/**
 * The demo console, made editable in memory, for `app/e2e-fixture.tsx` alone.
 *
 * The landing page's `useDemoConsoleData` is deliberately read-only — a
 * visitor is never offered a control that would lie, see that file's header —
 * and one of the five WebKit cases this fixture exists for needs the opposite:
 * a checkbox only toggles when `EditorState.readOnly` is false, which
 * `editability()` sets from `canEdit`. So this flips the same three
 * capability flags `apps/mobile/scripts/design-shots.ts`'s `mockOwner` flips
 * for the same reason, in the same place — `files.canEdit`, `canShare`,
 * `canSetVisibility` — and touches nothing else. `save`, `share`, `destroy`
 * and every other mutating method on `files` stay the demo's no-ops: this
 * makes typing and the checkbox real, not persistence.
 *
 * Nothing here is reachable from the product. See `app/e2e-fixture.tsx` for
 * the gate.
 *
 * `encryptionWriters` is the one exception to "touches nothing else,
 * persistence included" — see `e2eEncryptionFixture.ts`'s own header for why
 * the passphrase flows need a write path that actually persists, and why that
 * does not weaken the rule for everything else here.
 */
export function useE2EFixtureConsoleData(): ConsoleData {
  const demo = useDemoConsoleData();
  // Once per mount — a real `page.reload()` is a fresh mount and re-seeds
  // from `localStorage`; nothing within one page load needs a second call.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const encryptionWriters = useMemo(() => installE2EEncryptionFixture(), []);
  // An owner's app switches, kept for this page load: `apps.spec.ts` turns Projects off and on.
  const [appsOff, setAppsOff] = useState<readonly string[]>(["context-chats"]);
  return {
    ...demo,
    contextPlugins:
      demo.contextPlugins.state !== "ready"
        ? demo.contextPlugins
        : {
            ...demo.contextPlugins,
            canManage: true,
            plugins: demo.contextPlugins.plugins.map((plugin) => ({ ...plugin, enabled: !appsOff.includes(plugin.id) })),
            actions: { setEnabled: (id, on) => setAppsOff((off) => (on ? off.filter((each) => each !== id) : [...off, id])) },
          },
    files: { ...demo.files, canEdit: true, canShare: true, canSetVisibility: true },
    /*
      One other context with something new in it.

      The shared one, because that is the question the meeting actually asked
      — "especially in shared workspaces too" — and because `town-choir`
      is the demo's `warn` row, so this draws the one collision worth looking
      at: a context in storage trouble carries `WorkspaceMark`'s own alarm and
      this dot at the same time, on opposite corners. A fixture that put the
      dot on a healthy row could not show that they do not overlap.
    */
    contexts: demo.contexts.map((context) =>
      context.slug === "town-choir" ? { ...context, hasNewActivity: true } : context,
    ),
    /*
      An activity view with something unread in it.

      The feature this holds on to is the one a green suite cannot see: the
      foot of the tree says how much is new, a row carries a dot, and the list
      opens over the column. `activityRender.test.ts` proves the component
      against a hand-made prop; this is the console, drawn, with the prop the
      console actually passes — which is the difference the visual fixture's
      own header is about ("a fixture that cannot show the thing under review
      is reporting on itself").

      Two entries rather than one, and one of them from a client, because a
      change that came through an AI client must still read as the person's
      ("@grace added 2 notes", never "@grace's Claude": `actorLabel`), and a
      fixture that only draws a person's own edit is not showing that.
    */
    activity: {
      entries: [
        {
          at: new Date(Date.now() - 4 * 60_000).toISOString(),
          kind: "added",
          // One folder, because the merge rule only ever groups within one —
          // a fixture drawing a group that spans two is drawing something the
          // product cannot produce.
          paths: ["2-areas/architecture-map.md", "2-areas/weekly-review.md"],
          n: 2,
          vis: "team",
          by: "@grace",
          via: "Claude",
          note: "screenshots of the editor bugs from the call",
        },
        /*
          Two notes an agent filed out of the Inbox today, so the phone's
          Inbox draws its Filed today rows (board 2 of the 2026-10-17 phone
          boards). Destinations the demo tree has; a row whose note is gone is
          not drawn.
        */
        {
          at: new Date(Date.now() - 20 * 60_000).toISOString(),
          kind: "moved",
          paths: ["2-areas/weekly-review.md"],
          n: 1,
          vis: "team",
          by: "@ada",
          via: "Tex",
          note: null,
          moves: [["0-inbox/weekly-review.md", "2-areas/weekly-review.md"]],
        },
        {
          at: new Date(Date.now() - 35 * 60_000).toISOString(),
          kind: "moved",
          paths: ["1-projects/dc-chapter.md"],
          n: 1,
          vis: "team",
          by: "@ada",
          via: "Claude",
          note: null,
          moves: [["0-inbox/dc-chapter.md", "1-projects/dc-chapter.md"]],
        },
        /*
          Notes people edited by hand, at a spread of ages, so the phone's
          Inbox draws Today, Previous 7 Days, Previous 30 Days and a month
          (Dev2, 2026-10-18). The app's own client is a person's hand; the
          Claude line above is not, so its notes stay off those sections.
        */
        {
          at: new Date(Date.now() - 60 * 60_000).toISOString(),
          kind: "revised",
          paths: ["0-inbox/voice-memo-2026-08-24.md"],
          n: 1,
          vis: "team",
          by: "@ada",
          via: "Context (this app)",
          note: null,
        },
        {
          at: new Date(Date.now() - 3 * 60 * 60_000).toISOString(),
          kind: "revised",
          paths: ["1-projects/summer-sing-2026-rider.md"],
          n: 1,
          vis: "team",
          by: "@ada",
          via: "Context (this app)",
          note: null,
        },
        {
          at: new Date(Date.now() - 26 * 60 * 60_000).toISOString(),
          kind: "meeting",
          paths: ["0-inbox/meetings/2026-09-19-steering.md"],
          n: 1,
          vis: "team",
          by: null,
          via: null,
          note: null,
        },
        {
          at: new Date(Date.now() - 3 * 24 * 60 * 60_000).toISOString(),
          kind: "revised",
          paths: ["3-resources/matthew-13-soil.md"],
          n: 1,
          vis: "team",
          by: "@ada",
          via: "Context (this app)",
          note: null,
        },
        {
          at: new Date(Date.now() - 12 * 24 * 60 * 60_000).toISOString(),
          kind: "revised",
          paths: ["2-areas/town-choir/board-notes.md"],
          n: 1,
          vis: "team",
          by: "@ada",
          via: "Context (this app)",
          note: null,
        },
        {
          at: new Date(Date.now() - 50 * 24 * 60 * 60_000).toISOString(),
          kind: "revised",
          paths: ["3-resources/doxology-framework.md"],
          n: 1,
          vis: "team",
          by: "@ada",
          via: "Context (this app)",
          note: null,
        },
      ],
      seenAt: Date.now() - 18 * 60 * 60_000,
      unseen: 1,
      /*
        Two, and deliberately on opposite sides of the rule.

        `1-projects` is open in this fixture, so its note carries the dot
        itself; `2-areas` is closed, so the folder carries one for what is
        under it. A fixture that only showed the first would be a fixture
        that cannot show the half of the rule most likely to be got wrong —
        and both are paths this demo tree actually has, which the first draft
        of this data got wrong: it named three notes in a folder the demo has
        never had, so the console drew no dot at all and the board reported
        on itself.
      */
      unseenPaths: new Set([
        "1-projects/dc-chapter.md",
        "2-areas/architecture-map.md",
      ]),
      loaded: true,
      refresh: () => {},
      markSeen: () => {},
    },
    /*
      One managed install, and the vault scan left where a real first visit
      leaves it: `idle`, nobody having pressed anything.

      That pair is the bug this fixture exists to hold on to. An install is in
      the bucket and no scan has run, which is every visit after the one that
      installed it — and the panel used to name nothing at all in that state, so
      people installed the same plugin again and reported that installs do not
      stick. `pluginsInstalled.spec.ts` opens this in a real browser and looks.
    */
    pluginInstalls: {
      state: "ready",
      truncated: false,
      read: async () => {},
      installs: [
        {
          id: "obsidian-bible-reference",
          version: "26.08.07",
          repository: "tim-hub/obsidian-bible-reference",
        },
      ],
    },
    plugins: { state: "idle" },
    encryptionWriters,
  };
}
