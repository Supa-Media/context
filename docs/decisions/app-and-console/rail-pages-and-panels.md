# App and console — the right rail: full pages above the rule, side panels below

## Above the rail's rule, full-page apps; below it, side-panel apps (2026-11-26)

Dev, 2026-11-26, as a standing rule: "above the line these should be full page
apps, below the line side panel apps, also can you make the line a little more
pronounced".

The right rail is one column of buttons split by a rule:

- **Above the rule** (after the panel toggle, which is the panel's own control
  and not an app): **full-page apps**, drawn where the note is: search, the live
  map, Agent Mail and the Organization app (`/org/<workspace>`, Seyi,
  2026-12-25; [organization-app](./organization-app.md)). The older org page was
  taken off the rail on 2026-12-16, and the app is back on it because it is now
  used every day beside Mail. A click in the left sidebar leaves them
  (`layout/leaveFullPage.ts`).
- **Below the rule**: **side-panel apps**, opened in the panel beside the page,
  never replacing it: Calendar (Meetings), Tex, the vault, Computers, an area's
  bot, and the map's Activity and Note tabs.

**Computers is a side panel** (Seyi, 2026-12-24: "do option A", after rejecting
a page in the notes and a tile in mail; [computers](./computers.md)). It sits
before the vault, drawn with the laptop, and is offered only to the owner of a
personal workspace, whose computers it lists (`computersTarget` in
`layout/slots.tsx`, the same condition as the Tex tab). A computer opens under
its own row with one question; Add takes the list's place with one row back, as
a key does in the vault. A phone has no side panel and the tab has no phone page
yet: there the Tex page's machine screens still list and set every computer.

Search opens the ⌘K palette, not the search page, and that fits the rule: the
palette takes over the whole page (Dev, 2026-11-26, asked whether the rail's
magnifier should open the full search page instead: "pop up takes over the
whole page so it still works").

**Where it is encoded:** `apps/mobile/features/console/aside/railApps.ts` is the
one list of which app opens how (`RAIL_PAGE_APPS`, `RAIL_PANEL_APPS`,
`railOpens`); `AsideStrip.tsx` draws the page apps above the rule from it and
the panel tabs below. A new rail app is added there, on the side that matches
how it opens. A new full page also joins `leaveFullPages`.

The rule itself is a full pixel in `lineStrong`, 24 wide, rather than a hairline
in `line`, so the two groups read as two.

**What a simplification would cost:** an app that opens a page drawn below the
rule, or a panel drawn above it, makes the rail lie about what a press will do,
which is the confusion this rule exists to end.

**The test that fails:** `apps/mobile/__tests__/railApps.test.ts` reads the
rail's drawn order and fails when an app sits on the wrong side of the rule,
when a page app's press opens the panel, or when an app is on both lists.

## A bot pressed on the Bots page shows its profile, not its chat (Dev, 2026-12-24)

Dev, 2026-12-24, on a bot's chat open in the side panel: "why are we not showing the bot profile on the right side here".
Since SUPA-267 a press had opened the chat, and the profile was behind an unmarked press on the chat's name. On a
computer a press now shows the bot's profile (`BotPanel.tsx`), its Chat button opens the chat in the same panel, and the
chat's Back returns to the profile. A phone keeps its order: the list is the chat list, a row opens the chat, and the
chat's header opens the settings.

The chat fills the panel to its foot (`aside/SideBody.tsx`, `useFillSide`), and the list, the profile and the chat take
their status from one place (`botStatusNow` in `botHealth.tsx`): the list had said Offline while the chat said Online.

**The test that fails:** `apps/mobile/__tests__/botChatPage.test.ts`, "the side panel on a computer".
