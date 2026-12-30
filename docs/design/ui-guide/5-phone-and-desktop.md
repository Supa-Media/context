# 5. Phone and desktop

By Urkel, Dec 9, 2026. Approved Dec 9, 2026. The text of the [Context UI/UX guide](./README.md); its live mocks and review comments stay in `resources/design/ui-guide/` in Context, which leads this copy.

**Rule: one design at two densities. Under 880 wide is the phone layout, on any device: the touch type scale, 44 targets, menus that open from their button, and the phone shell. Nothing is cut or overlaps at 390.** **Sayo's picks (Dec 8):** the paper look on the phone too (R15); wide tables become stacked rows with labels and a thin divider, no card boxes (call 3); menus open from the button you tapped. **Call 9, picked A (Sayo, 11:46 PM ET Dec 8):** a short question is a small centred card; a form is a full page with Back. No bottom sheets.

## What changes under 880

```csv
Thing,Desktop,Phone
Colours,"Paper (light) and graphite (dark)","The same paper and graphite (R15: Sayo, Dec 8; Seyi, 7:49 AM ET Dec 9). This replaces the Oct 15 rule of Apple's system white, black and greys (phoneColors.ts), which the code still uses until it is rolled out"
Type,"Pointer scale: ui 13, title 30","Touch scale: ui 16, lede and body 17, title 28, page titles 34"
Targets,"Pointer; row height 36","44 everywhere (hard floor 24); row height 48"
Navigation,"Explorer, path, right rail","A glass bar of four tabs, Home, Mail, Work and Profile, with one round New button of the same glass beside it (three tabs: Sayo, 3:29 PM ET Dec 24: 'yes'; a fourth: Dev2, 9:14 PM ET Dec 24; these four: Dev, 2:15 AM ET Dec 27). Tex is the first chat in Mail. Work is Projects and Organization, switched at the top left where a title would be. New makes what the page is for, at once where that is one thing and from a menu titled New where it is several. The bar shows on those four only: an open note, a chat in Mail, a project, a position and Settings have nothing at the bottom. Search stays at the top of Home, with ••• beside it for the list itself. This replaces the bar of two keys, Search and New (chrome #681, Steve Jobs, Dec 9). It has no flag: it is the phone's bar, in the apps and in a browser, for anybody signed in (Dev2, 5:16 PM ET Dec 24: 'only staff use the mobile app so there is no need for the flag'). A visitor and the demo keep the two-key bar, on lists only, with New note in an open note's ••• (Quiet, Seyi, Dec 22; section 12). Any other new bar starts as its own mock and goes to Sayo first"
Note actions,"Share and •••","Top right: Share and •••; ••• opens its menu from the button "
Account,"Account button bottom left","Avatar top left; its menu opens from it"
Dialogs and long forms,"Centred card, 460, corner 14","Phone: a centred card for a short question, a full page with Back for a form (call 9 A)"
Menus and pickers,Popover at the pointer,"Opens from the button you tapped (Sayo, Dec 8), sized for 44 rows"
Side panel,"Beside the page","Opens full screen, with a back key"
Board and wide rows,"Fit the page","Scroll sideways with the shared edge (call 4); columns 264"
Fields,"Pointer sizes","16 or more, so focusing never zooms the page"
Gutters,32,16
Hover,"Shows extra controls and names","Does not exist: anything hover shows has another way in"
```

## Rules

- **Design phone and desktop together.** A mock has both; a PR shows both, light and dark. The shots are 390 for phone and 1440 for desktop, plus 1160 when a side panel is involved.
- **One line or an ellipsis, never a cut.** A row that does not fit drops its least important part first (a handle becomes its face, a status keeps its mark on fewer words: "Waiting on Lin" becomes "Waiting"), then ends in an ellipsis. A word is never cut at the screen edge.
- **Long press has two signals** (the menu opens and the platform's haptic fires); never hide the only way to do something behind it.
- **Safe areas:** nothing interactive in the top notch or under the home indicator; anything pinned to the bottom adds the bottom inset.
- **Phone-only screens do not exist.** The phone is a layout of the same pages, so a visitor and a member get the same pieces.

## Call 3 and the phone shell

**Call 3, picked by Sayo (Dec 8):** each row stacks its labels and values, separated by a thin divider, with no card boxes. Nothing scrolls sideways.

## Call 9: dialogs and long forms on a phone (picked: A)

Sayo, Dec 5: "i hate the way modals pop up from the bottom on mobile. there has to be a cleaner way to do this". Menus are settled (they open from their button). Still open: a short question (Delete this?) and a long form (Invite people). Try each with the buttons in the mock.

**Picked A (Sayo, Dec 8):** a short question is a centred card (it is about this moment, so it stays over the page), and anything with fields is a full page with Back (room for the keyboard, and Back is where people already look). B is simpler but makes a two-word question feel like a trip. C is today's sheet, shown for comparison.
