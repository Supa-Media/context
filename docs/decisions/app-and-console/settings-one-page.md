# Settings is one page

### Settings is one scrolling page, each row one line and one action (2026-11-12)

Dev2, with screenshots of another assistant's settings: *"can we make tex/context
settings as sleek and simple as this? using our existing styling"*. Five mockups
later (v5 approved, *"nice, build"*), settings opens on one page instead of a
searchable index beside a panel.

- **One page, every setting.** Sections: Text Tex, Your account, Tex, Workspace,
  Your data. The pages people rarely open sit under one "More" line at the foot
  of their section, so the page is about two phone screens rather than five,
  and nothing is reachable only by typing its name. The search box is gone.
- **A row is a name, one line and one action.** The action either happens in
  place (copy an address, pick a look, download, sign out) or opens that
  section's page, which is the same panel and the same `?settings=<key>`
  address as before. Never two controls on one row.
- **(Replaced 2026-11-13, see below.) The brand's look, not a phone's grouped list.** Paper ground, Libron
  headings, "Settings." with the blue period, lettermark tiles for things
  (you, the vault, people, apps), small type (15/13). Dev2 on the grouped grey
  cards with capital labels: *"feels ai"*; on the app's own sans-only version:
  *"doesn't fully feel like it's in a context style"*. Colours are
  `design/tokens/settingsHomeColors.ts`, light and dark.
- **A wide window opens on the same page.** No sidebar: a section is a page
  pushed over the home, and the bar's left control says "Settings" to go back.
- **The Tex rows are the list Tex reads.** The Tex section's "More" draws the
  same settings list Tex uses when someone texts it a change, so the page and
  the chat never name different settings. Rows with a page of their own (how Tex talks, the vault, the apps
  Tex uses) are not drawn twice.
- **Leaving stays on the page.** "Download as folders" is a row of Your data,
  never folded under More (non-negotiable #1).
- **Row titles are the pages' own names** ("People & sharing", "Connected
  apps", "General"), because Tex and the help notes send people to
  "Settings → People & sharing".

What a "simplification" would cost: putting the search box or the sidebar back
brings back the index Dev2 asked to replace; drawing the Tex rows by hand
splits the page from what Tex can change by text.
Tests: `__tests__/settingsHomeModel.test.ts` (every section is a row, the Tex
rows equal the shared list), `settingsOverlayRender.test.ts`,
`settingsFrame.test.ts`, `e2e/webkit/settings.spec.ts`.

## Rebuilt from the reviewed prototype (2026-11-13)

Dev2 rejected the first build on sight (2026-11-12: "no way to switch
workspaces or see how settings affect different workspaces, the color does not
match the rest of the app") and the next prototype on its words and layout
(2026-11-13: "way too much jargon and slop text", "the layout is horrendous").
The page was rebuilt to a clickable prototype that went through three UX
reviews against the reference screenshots, and Dev2 said "build". What changed
from the list above, and replaces it where they differ:

- **The app's own colours and type.** `useColors` and Instrument Sans; the
  paper sheet, Libron headings, the blue period and the lettermark tiles are
  gone.
- **A row's line is its value**, never a sentence about the setting: "3
  people", "Healthy", "fixture-person-1@context.lc". A row with nothing to state shows its
  name alone. No section ledes, no scope captions.
- **Nothing is folded.** Every row is on the page as it opens; "More" is gone.
- **The workspace is a section of its own, last before Data controls.** Its
  heading is followed by its picker (the workspace's mark, `@name`, and "Shared
  · Owner"), and every row under it belongs to the workspace picked there.
  Everything above it follows the person into every workspace.
- **Tex settings changed by text are one row** ("Check-ins, quiet hours and
  more", "Text Tex") until the app has their switches, rather than a column of
  rows with nothing to press.

Tests: `settingsHomeModel.test.ts` adds "a row's line is its value" (seven
words at most, no full stop) and "the Workspace section comes after everything
that follows you, and holds only workspace sections".

## Switches for what Tex changes by text (2026-11-13)

The "Text Tex" row is gone: "Check-ins, quiet hours and more" (`panels/TexHabits.tsx`) opens a page with a switch or a
choice for each `via: "setting"` row of `TEX_SETTINGS` (check-ins, quiet hours, texts from their other AIs, the
overnight About me rewrite, the daily tidy). It reads them from the Tex page's `settings` list (`habits`) and changes
them with `setting.set`, which calls the same handler a text does, so a value
the chat would refuse is refused in the app too and the two can't disagree. The person's own chat only, like
`send setting`. `settingsHomeModel.test.ts` fails when the panel and the registry name different switches.

## Every page is the home's rows, and says only its values (2026-12-22)

**Decided by the owner, Dev, 2026-12-22**, on an artboard of all of Settings: the home had been rows since November while its
pages kept cards, helper paragraphs, pills and buttons of several sizes.

- **One row, home and pages alike** (`settings/rows/SettingsRow.tsx`): an icon, a name, what it is set to now, one control. A
  page is a title and groups of rows. Group headings stay bold, "easier to distinguish". Buttons on a page share one width,
  because uneven ones were the owner's first complaint.
- **No helper paragraphs.** A row whose value needs explaining has the wrong value. What stays in words: a consent (cloud
  transcription, a plugin's access), a warning that something will be lost, a failure with its next step, and the promise that
  everything can be taken away on every plan.
- **What a row needs opens under it**, in place: a field, a short list, a confirm. An irreversible button is red and asks once more.
- **Icons are drawn for Settings, in Context blue**, a connected app wears its company's own mark and a person their picture.
- **Three marks changed with it, app-wide.** The pick in a row of words is a highlighter swipe (yellow on light, blue on dark),
  not a pencil loop; a waiting status is a soft amber swipe, not an underline; a switch that is on is Context blue, not ink
  ("why are these black instead of our context blue").
- **Left out on purpose:** the plugins search box and its filters. The list is short, and the built-in, vault and browse rows
  are groups already.

What a "simplification" would cost: a page with its own card or paragraph starts the drift again, which is how the pages came to
look unlike the home. Test: `settingsRows.test.ts` fails when a settings page imports a card, pill, hint or notice, with the two
exceptions named there and why; `switchInk.test.ts` and `sharedPillInput.test.ts` hold the marks.

## The pages outside Settings are drawn the same way (2026-12-22)

**Decided by the owner, Dev, 2026-12-22**, on the "Other pages" tab of the same artboard, after a first try that only cut words
and left the old boxes was sent back: twenty screens that ask for something, or list something, are settings pages with a way
through them. They are the invitation, allowing an AI app, making an account and its code, the username, where notes live, the six
steps of a new workspace, connecting a source, importing notes, connecting an AI app, Shared with me, Activity and Not found.

**Changed 2026-12-30 (Dev2):** the username page left the settings frame for the sign-in's own (`OneSignInFrame`), so it matches the
number and code pages before it. It still draws no card, pill or radio list.

- **One frame** (`features/flow/Flow.tsx`): a thin bar with the way out and "2 of 6", the serif title, groups of
  `SettingsRow`s in the 600 column, and at most two buttons of one size at the end. `FlowPage` is a route, `FlowModal` the same
  page over the console. No card, wordmark, stepper or paragraph under the title.
- **A pick among a few is a row** whose name wears the highlighter and whose button says "Chosen" (`RowPick`), never a radio or
  a card.
- **Back is there only where it goes somewhere.** Where nothing can be taken back (a username claimed, a workspace made) the
  bar has no Back rather than one that lies.
- **What stays in words** is what Settings keeps in words: a consent, a price, a loss, a failure with its next step.
- **The bucket form is the same rows and boxes wherever it opens** (`storage/ConnectForm.tsx`), Settings › Storage included.
  Which providers can lose one of two edits made at once is still said on the provider's own row.
- **Shared with me has no All / Can edit filter.** "Can edit" was always empty, because every share reads for now.
- **Activity and Not found keep the console's own bar**, so they have no second Back of their own. The list in the tree's foot
  popover keeps its narrow form (`ActivityList`).

**Pages a link opens are one of three kinds** (Dev, 2026-12-24, on the vault's "Saved" page, which had kept an older set's
wordmark, card and big title: "purge out all the slop"):

- **It asks for something**: the frame above (`FlowPage`). The vault's add, view and share pages, connecting an app, a texts
  link, an invitation, Gmail, installing the app, and a note or legal page somebody only reads.
- **Nothing is left to do** (saved, connected, expired, refused, not found): `FlowEnd` (`features/flow/FlowEnd.tsx`), which is
  the app's own empty page: one drawing, a short title, one line when it helps and a button only where it goes somewhere.
  While the answer is on its way, `FlowWait`, the writing #.
- **A step of signing in**: `OneSignInFrame`, the # with its eyes over one field.

All three stand on `noteSheet`, the ground the app's own pages have. The static `/legal/` pages take the same sizes and
colours. The older set (`LinkPage`, `Title`, `StageBackdrop`, `SignInPreview`, `AccountSheet`, `BottomBar` and the
`/preview/onboarding` pages) is deleted.

What a "simplification" would cost: a step that draws its own box or intro is the look the owner sent back. Tests:
`flowPages.test.ts` fails when one of these screens imports a card, a notice or a choice list; the screens' own tests hold their
buttons and titles. The same file fails when a page in a link's folder draws the old wordmark, stage or card.

## Notifications is on the list on an iPhone (2026-12-25)

Seyi, sent to turn phone alerts on (SUPA-376): *"I dont even see notification settings"*. The control was only a group low
on Profile. It has its own row under Account and its own page, on the iPhone app alone (`iPhoneOnly` in `sections.ts`),
because no other app is sent alerts. Profile keeps the same control while Tex's directions name it there.
Test: `settingsNotificationsRow.test.ts`.
