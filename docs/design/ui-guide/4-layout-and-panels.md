# 4. Layout and panels

By Urkel, Dec 9, 2026. Approved Dec 9, 2026. The text of the [Context UI/UX guide](./README.md); its live mocks and review comments stay in `resources/design/ui-guide/` in Context, which leads this copy.

**Rule: one window, drawn from the same five parts everywhere: the explorer on the left, the page in the middle, an optional side panel, the right rail, and the status bar. A new screen is a page or a side panel inside it, never a new frame.** **Call 4 picked** (Sayo, Dec 8): rows that run past the screen edge scroll, with a fade (A). **Account menu picked** (Sayo, Dec 8): trimmed, with a blue highlight.

## The window

```csv
Part,Size (layout.ts),Rule
Explorer (file tree),"260 wide, drag 200 to 460","Folds away; the page takes its room. Not on a phone."
Page,"Centred column; note text 640 (section 12); folder pages 800; settings 600; lists and boards go wide","The title shares the content's left edge (A-H13)"
Side panel,"340 wide, drag 300 to 520","Opens beside the page and pushes it; never floats over it on desktop"
"Agent Mail's columns","chat list 300, drag 220 to 460; threads 340; details 300, drag 260 to 520","Dragged narrower, the chat list becomes a 72 strip of faces (Dev, 2026-12-22). The device keeps the widths. Not on a phone."
Right rail,56,"Apps above the divider open a full page (Search, Map, Agent Mail); apps below open the side panel (Calendar, Tex, Vault, a bot). One list: railApps.ts"
Status bar,26,"Saved, synced, who is here; never an action that matters"
Breakpoints,"phone under 880, wide from 1180","Under 880 is the phone layout (section 5), whatever the device"
```

**The frame around the page is beige in light** (Dev, 2026-12-22): the explorer, the tab bar, the side panel, the right rail and the status bar are `chromeSurface` #F4F1EA, and the page is `noteSheet` #FBF8F1, for a folder as for a note. This reverses the one flat near-white window of the Dec 9 chrome mock (#681); keep the beige when drawing from that mock. On the frame, quiet words are `frameMuted`, a hovered row is `rowSelected`, and a hovered rail icon is `chipFill`. In dark the frame is #191715 and the page #1C1A17, and a phone, which has no frame beside its page, is the same `noteSheet` throughout.

## The big +

**In the bottom-right corner of the page on a computer** (Seyi, 2026-12-30: "bring it back", reversing its removal in #664). A round 56 button, 24 from the page's edges, on the menu's surface with a hairline, the `floating` shadow and a blue +. It opens the New menu above it: note, table, drawing, meeting, folder. It is on every note, folder and the map; not on a page that fills the window (Agent Mail, the Organization app), not on the page a meeting is being recorded on, and not on a phone, which has its own New button. Do not remove it without Seyi's word.

## Pages

- A page has one head: the title (Libron, title size), an optional one-line description, then the view switch (List / Board / Lanes) on the same line on desktop.
- Content starts 32 under the title. Groups are separated by 24, rows by their own padding, never by a line in a folder's list (Dev, 2026-12-22). Nothing stretches to the window's full width except boards and wide tables, which scroll inside their own box.
- A folder page and a note page share the head. A page never has its own back button on desktop; the explorer and the path do that.
- Lists fit beside a side panel (#431). A board beside a panel scrolls sideways and cuts at a column edge, never through a card (A-H21).

## A meeting's note (Dev, 2026-12-27)

- A meeting is the note page with four additions and no others: one quiet line under the title (when · how long · who) in place of its property chips; the transcript folded to a row at the end, a chevron, "Transcript" and its length; the recorder, floating over the foot; and the recording pill on every other page.
- **The recorder** (Dev2, Dec 29: "a floating bar") is a small bar over the foot of the page while it records, the menu's surface with a hairline and the `floating` shadow: the sound, the clock, an outlined Pause and a solid End, each a mark or word on a shared button. Paused, the sound is still and Resume stands where Pause was. 360 wide in the middle on a computer; the page's width less its gutters on a phone, above the keyboard. The page scrolls clear of it. Ended, it goes, and **Resume** is a blue word after the facts under the title.
- **The recording pill** is at the top of every page while a meeting records and is not the page itself: the moving sound, the time and "Recording"; still and "Paused" when held; and the time alone where the bar is short. A press goes back to the meeting.

## Side panels

- A thing opened from a list (a project, a task, a person) opens in the side panel, with Expand (to a full page), New tab and Close at its top.
- The panel's head is the thing's title in the interface face (it is something you operate, not something you read), then its fields as label and value rows.
- One panel at a time. Opening another replaces it. Closing returns the page to full width with the same scroll position.

## Settings

Every settings page looks like the settings home (Sayo, Dec 4): one 600 column, a plain "‹ Settings" back at the top left, no box, a title, bold sentence-case group headings, flat rows with an icon, a name, its value now and one control on the right. No description under the title, no helper paragraph, no cards, no pills, no sidebar (Dev, 2026-12-22). What a row needs opens under it (`RowDetail`): a field, a short list, a confirm. Every page is built from `features/console/settings/rows/SettingsRow.tsx`, and buttons on a page share one width. Full rules: layout-and-panel-rules.

A page outside Settings that asks for something or lists something (an invitation, sign-up, a new workspace, connecting a source, importing, connecting an AI app, Shared with me, Activity, Not found) is the same page inside `features/flow/Flow.tsx`: a thin bar with the way out and how far along it is, the title, the rows, at most two buttons of one size at the end (Dev, 2026-12-22).

The page shown when a screen breaks is that page too, with one button straight under its one sentence (Reload on the web, Try again on the phone apps) and "Report this problem" beside it, under it on a phone. Never two buttons that mean the same thing, and never the error's own text (Dev, 2026-12-22).

Settings is a full page over the whole window at every width (Sayo, 2026-12-19): the notes and editor pane, the workspace sidebar, the right rail and the tabs are all hidden while it is open, and each screen has one back control: "‹ Notes" on the settings home, "‹ Settings" on a section. Escape closes it. This replaces the Dec 9 page drawn where the note is.

## See it: the window

Press a row to open its side panel; close it from the panel. On Mobile the window becomes the phone page.

## The account menu (picked by Sayo, Dec 8)

The menu under your picture, top left. **Picked: the trimmed menu with a blue highlight.** One sheet that opens from the picture you tapped (on a phone too), no boxes inside it, regular weight words.

- **Top:** your workspaces (your own once, marked "yours"), Shared with me, New workspace. Once one of them lives on a computer, each row ends in a small cloud or laptop saying where it lives, never a second line of words (Dev2, 2026-12-31). Rows are 28 tall on a computer and 44 on a phone.
- **A thin line, then quieter rows:** Settings, Invite friends (3 left), Send feedback, Sign out. Sign out is not red.
- **Where you are:** the current workspace has a highlighter swipe behind its name instead of a checkmark, in the pick's wash (`pickWash`): yellow in light, #2E45BF blue in dark, the same as a chosen row in Settings (Sayo, 2026-12-23, replacing the #C3CDFA light blue). It swipes on when you switch, in the highlight's own slow time (section 6).
- **Moved out:** Tex (already in the right rail), Meetings and Trash. Steve's call (Dec 9): Meetings goes in the right rail, and Trash is the last row of the file list.
- **Confirmed by Sayo (11:46 PM ET Dec 8):** the same highlight marks the open note in the file list ("where you are"), on notes and files only, never on a folder (Sayo, 2026-12-23), and swipes on when you open one; filters and view switches have a highlighter swipe behind the pick (Dev, 2026-12-22 and 24). No pale purple rings or dots on workspace pictures: a workspace with something new shows its name in bold instead.
- Still to check: the dark yellow note highlighter looked brown in the review drawings; Urkel checks the app's own dark yellow before it ships.

## Call 4: rows wider than the screen

Chip rows, board columns, tab rows and history filters run past a phone's edge today and cut words mid-letter with nothing to say there is more (A-H8, A-H15, A-H17). One shared answer for all of them:

**A, picked:** it works the same for chips, board columns and tabs, keeps every row one line tall, and the fade says "there is more" without a control. B makes rows jump in height and cannot work for board columns. C hides choices behind a press.
