# Context UI/UX guide

By Urkel, Dec 9, 2026. **Status: approved by Sayo, 12:24 AM ET Dec 9. This guide is the rule.**

This is the plain-text copy for the repository. The live mocks and every review comment stay in `resources/design/ui-guide/` in Context; the guide there leads, and a rule changes there first, then here in the pull request that follows it ([section 9](./9-how-agents-use-this.md)).

> **Minimal and stylish at the same time.** Keep the screen quiet, and let one or two hand-drawn marks give it character. If a mark isn't helping, take it out.

Sayo's opening principle, Dec 8, 2026 (added by Claude with Sayo's OK).

**Sayo's picks so far (Dec 8, from the review comments):** R1 pencil and paper, R8 regular buttons (changed from the stamp at 11:33 PM ET), boxed fields in forms, R15 paper on the phone, calls 2 to 8 (below, each marked "picked"), seven pencil moments for motion (section 6), the trimmed account menu with a blue highlighter on the workspace you are in (section 4), and the hard rule **no status pills, anywhere**: status is a small drawn icon, then plain words (section 2; Dev, 2026-12-24, replacing the coloured pencil marks). Sayo also liked the sign-in and sign-up direction in the sign-in sketch (animated Tex, the dizzy reaction); Steve scopes it, and its screens join this guide then.

**Every call answered (Sayo, 11:46 PM ET Dec 8):** keep R2 to R7 and R9 to R14 as they are; call 1 the step track; call 9 A; call 10 the note page #FBF8F1, note titles 32 and wiki-style blue links; call 11 all six behaviour rules. Also confirmed: the motion limits, the blue highlight on the open note in the file list, and bold names instead of dots in the account menu. Sayo approved the guide at 12:24 AM ET Dec 9, so it is the rule: nobody, person or agent, builds or changes Context's UI without reading the section that covers it first ([section 9](./9-how-agents-use-this.md); enforcing it is Steve's process call).

**Freeze:** Sayo froze UI and UX changes at 9:28 PM ET Dec 8 and lifted the freeze when he approved this guide (12:24 AM ET Dec 9). Held UI pull requests are re-checked against the guide before they move.

**The style in one line: pencil and paper** (R1, Sayo, Dec 8, confirmed in review). Warm paper and ink on every screen, one blue that means "yours" and "do this", regular buttons with 10 corners and boxed fields, status as a small drawn icon and plain words, picks marked with a highlighter swipe, serif titles over a plain sans interface, hairlines instead of shadows, and motion you barely notice. It is built only from the app's own tokens and components. Nothing on screen should look like a template.

## Everything decided so far

Sayo, 9:37 PM ET Dec 8: re-evaluate what has already been defined. He answered every row the same night; the last column says what he picked. Each row is today's rule, who decided it and when, the alternatives, and my recommendation.

```csv
#,Area,Today's rule,Decided,Alternatives,Recommendation,Sayo (Dec 8)
R1,The style,"Pencil and paper (A): today's tokens, Libron serif titles, pencil marks, Tex blue main button","Sayo, Dec 8","B Graphite (cool, precise, black buttons); C Soft (lavender, round, shadows)","Keep A: it is the only one that looks like Context and nobody else",Picked: pencil and paper
R2,Colour,"Warm white ground #FFFDF9, ink text, Tex blue accent; hue only for meaning","Sayo, Dec 4","Brand paper ground #EDE4D3 (the icon's paper); cool neutral white with period blue #2F7BF5","Keep warm white: paper without the beige cast on a full screen","Kept for the page. On desktop the frame around it is beige #F4F1EA (Dev, Dec 22), reversing #681"
R3,Type sizes,"11 / 12 / 13 / 15 / 16 / 19 / 23 / 30 (34 phone page title)","Sayo, Dec 4","Five sizes 12 / 14 / 16 / 20 / 28; roomier 13 / 14 / 18 / 21 / 34","Keep, and fold the four side scales onto it",Kept
R4,Faces,"Instrument Sans interface; Libron for note text and titles; mono only for what you copy","Owner Oct 11; Sayo Dec 8","Titles in Instrument Sans too (one face for everything but note text)","Keep Libron titles: the clearest paper-and-pencil signal",Kept
R5,Spacing,"Option A: 4 / 8 / 12 / 16 / 24 / 32, row height 32, gutters 32","Sayo, Dec 1","B a 4pt scale on a 24 line; a roomier density","Keep A, and drop the stray 20 and 28 tokens",Kept
R6,Corners,"6 / 10 / 14, same on phone (14 for a card, a menu or a dialog: Dev, 2026-12-24, replacing 16); no pill shapes (no status pills, no capsule chips). Three exceptions: on the phone, the bottom bar and its New button are round (R12); the recording pill is one (Dev, 2026-12-27); the big + in the corner of a computer's window is round (Seyi, 2026-12-30)","Sayo, Dec 4 and Dec 8; the phone bar, Dec 24","Crisp 4 / 8 / 12; rounder 10 / 16 / 24","Keep 6 / 10 / 16",Kept
R7,Elevation,"Lines first: hairline cards; shadows only on floating things","Sayo, Dec 4","Soft shadows instead of lines; flat, no shadows at all","Keep lines first",Kept
R8,Buttons,"Regular, 10 corners: solid Tex blue #2A45CF with #FFFDF9 words (light), cream #EDE8E0 with #1A1714 words (dark); other buttons a 1px outline; the final delete outlined with red words (Dev, 2026-12-24, replacing solid red); hover and press subtle","Sayo, Dec 8, 11:33 PM ET","The inked stamp (picked first, then dropped: 'not a fan of the pencil marks here'); today's flat ink boxes","Regular","Picked: regular"
R9,Choice chips,"Plain words, a highlighter swipe behind the pick (Dev, 2026-12-22, replacing the pencil loop)","Sayo, Nov 4 and Dec 8; Dev, Dec 22","Capsules, the pick filled","Keep the pencil loop",Kept
R10,Settings layout,"Like the settings home: one 600 column, flat rows, no cards","Sayo, Dec 4","Grouped cards; a settings sidebar","Keep flat rows",Kept
R11,Right rail,"Above the divider opens a full page; below opens a side panel","Dev, Nov 26","Everything opens in the side panel","Keep: search and mail need the room",Kept
R12,Phone shell,"Bottom bar of four tabs, Home, Mail, Work and Profile, with one round New button beside it, on those four only; nothing at the bottom of an open note, a chat in Mail, a project, a position or Settings. New makes what the page is for: at once where that is one thing, from a short menu where it is several (Dev, Dec 27). Search and ••• at the top of Home. No flag: in the apps and in a phone's browser, for anybody signed in (Dev2, Dec 24); a visitor and the demo keep the two-key bar (section 5). On paper (R15); ••• and the avatar open their menus from the button (not a sheet); phone rows show no step words","Owner, Sep 27; Sayo Dec 8 (menus); Sayo Dec 24 (the bar, t_qwp3 in inbox/mail/direct/pos-12--pos-20.md)","The bar of two keys, Search and New (chrome #681, Steve Jobs, Dec 9), the rule until Dec 24","The four tabs","Two-key bar kept on Dec 8; replaced by three tabs on Dec 24: 'yes'; Tex the fourth the same evening (Dev2); Tex moved into Mail and Work took its place on Dec 27 (Dev)"
R13,Motion,"One curve, 200 ms; pages slide 280 ms; nothing decorative","In code (Sep 27), never picked","See call 6","Keep, plus call 6 B","Call 6 B picked"
R14,Process,"Mocks inside docs; Mock Verifier 85+; shared components only; flags on for everyone","Dev2, Dec 4 to 7","",Keep (Steve's area),Kept
R15,Phone colours,"Paper on the phone: under 880 the app keeps the same paper and graphite palette as desktop. This replaces the Oct 15 Apple system colours (pure white and black grounds, #F2F2F7 greys, phoneColors.ts)","Sayo, Dec 8; Seyi, 7:49 AM ET Dec 9","Paper and graphite on the phone too, the same palette as desktop","Change to paper on the phone: one look on every screen; today the phone does not look like pencil and paper",Picked: paper on the phone
```

## Open calls

```csv
#,Call,Options,Recommendation,Sayo (Dec 8),Where
1,How a project says how it's going (status line),"1 Quiet sentence, 2 Latest update, 3 Step track, 4 One word: all redrawn without pills",1 Quiet sentence,"Picked 3, the step track",[7-patterns-and-states](./7-patterns-and-states.md)
2,Bot picker (Owner and Delegate),"A find-in-panel list grouped by whose bot, B the ⌘K palette, C tidied menu",A,Picked A,bot-picker-options
3,Wide tables on a phone (N-H2),"A each row becomes a card, B a grid that scrolls sideways",A cards,"Picked: stacked rows with labels and a thin divider, no card boxes",[5-phone-and-desktop](./5-phone-and-desktop.md)
4,Rows that run past the screen edge,"A scroll with a soft edge fade, B wrap, C fold into More",A,Picked A,[4-layout-and-panels](./4-layout-and-panels.md)
5,Section labels,"A sentence case, B small capitals",A,Picked A,[1-foundations](./1-foundations.md)
6,How motion feels,"A quiet, B quiet plus the pencil draws itself, C springy",B,"Picked B; plus seven pencil moments (Dec 9), mocks drawn to check",[6-motion](./6-motion.md)
7,Empty pages,"A words and one action, B with the # mark",A,"Picked: the # mark, three words at most, one button only when there is a next step",[7-patterns-and-states](./7-patterns-and-states.md)
8,Shared pages (.page),"A a regular note, B a regular note with a status line, C keep .page",A,"Picked B, no pill",[10-shared-pages](./10-shared-pages.md)
9,Dialogs and long forms on a phone,"A a centred card for a short question, a full page with Back for a form; B always a page; C today's bottom sheet",A,Picked A,[5-phone-and-desktop](./5-phone-and-desktop.md)
10,Three note-editor questions,"10a page colour, 10b title size, 10c link underline colour",One paper; 30; Tex blue,"Picked: note page #FBF8F1 (dark #1C1A17), title 32, wiki-style links in link blue #3B5BDB / #7087EA with no underline until hover or focus",[12-writing-notes](./12-writing-notes.md)
11,The behaviour rules,"Confirm, change or drop each of six rules",Confirm all six,Confirmed all six,[11-behaviour](./11-behaviour.md)
```

## Sections

1. [Foundations](./1-foundations.md): colour, type, spacing, corners, elevation.
2. [Icons and pencil marks](./2-icons-and-marks.md).
3. [Components](./3-components.md): which one to use, and what never to build.
4. [Layout and panels](./4-layout-and-panels.md): the window, pages, side panels, settings.
5. [Phone and desktop](./5-phone-and-desktop.md): what changes below 880.
6. [Motion](./6-motion.md).
7. [Patterns and states](./7-patterns-and-states.md): actions, forms, status, empty, loading and error.
8. [Words on screen](./8-copy.md).
9. [How agents use this guide](./9-how-agents-use-this.md): the check before building, and how the guide changes.
10. [Shared pages](./10-shared-pages.md): the .page format goes; a shared page is a regular note with a status line.
11. [Behaviour](./11-behaviour.md): how things respond when you use them.
12. [Writing notes](./12-writing-notes.md): the note editor, from the Paper spec.

Every value here comes from the code on main (b6b524b, Dec 9) and the decisions named. Where the code disagrees with a decision, the section says so and lists the fix as a finding, never a silent change.
