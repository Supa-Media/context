# 12. Writing notes

By Urkel, Dec 9, 2026. Part of the [Context UI/UX guide](./README.md). Added Dec 8 from a review comment. Source: Note editor audit (Paper, Sayo's pick of Dec 1).

**Rule: a note is a sheet of paper you write on. The editor follows the Paper spec Sayo picked on Dec 1, inside this guide's tokens.** **Quiet, approved by Seyi (11:01 AM ET Dec 22, 2026)**, set how the page is laid out: one narrow column, one line of details, one bar, and a window that steps back while you type. Where the two differ, Quiet leads. Notes are the core of Context, so the editor gets the same care as every other screen. **Call 10, picked by Sayo (11:46 PM ET Dec 8):** the note page is its own paper, #FBF8F1, note titles are 32, and links are wiki-style blue words.

## The note, in short

```csv
Part,Rule
Page,"Every page in the console is one sheet, `noteSheet`: #FBF8F1 in light, #1C1A17 in dark. Notes, folders, mail and activity share it, and so does the tab in front (Dev, 2026-12-22, widening call 10a, which gave it to notes only)"
Title,"Libron 600, 32/40 (28/34 on a phone) (call 10b); its lines balance. A note named only by its file shows that name here, as a field"
Details line,"One line under the title, 13 in Instrument Sans, muted: owner, date and status first, three values at most, then '3 more'. The status is plain words with its mark (section 7). 'Add a property' shows on a new note, and under the pointer on any other; on a phone it is in •••"
Body,"Libron 16/24 (17/26 on a phone); paragraphs 16 apart; one column 640 wide at most, gutters 20 on a phone"
Headings,"Libron semibold. H2 23/32 (22 on a phone), 32 above, 16 below; H3 24 above, 8 below; headings stay serif on the phone"
Links to notes that exist,"Link blue words, #3B5BDB in light and #657CE6 in dark, regular weight, no underline. The underline shows only on hover or keyboard focus, because underlines now mean status (call 10c)"
Links to notes that don't exist,"The same blue, faded: 55% in light, 75% in dark so it stays readable. Pressing one makes the note"
Tex blue,"Stays for buttons, highlights and the logo; never for link text"
Tasks,"A checkbox only, no bullet; done tasks at 50% with a line through"
Lists,"24 indent per level, 8 between items; small muted bullets, hollow inside another item; numbers line up on their right"
Quote,"A 2px ink bar, italic, 85% ink"
Callout,"Ink at 5% behind, corner 6, no coloured box, its name in Instrument Sans 600; it ends at the first blank line"
Code,"Mono 13/24, ink at 5% behind, the language small at the top right; fences hidden when not editing"
Rule (---),"A 1px line at 15% ink, 32 above and below"
Table,"The full column, a small muted header over one rule, a hairline between rows, no box. Its controls show only under the pointer; on a phone it stacks (call 3, picked)"
Footnote,"A small raised number in link blue; the line that answers it is 14, muted"
Empty note,"Title, then 'Start writing, or press / for headings, lists and tasks', both faded"
Tags,"Masking tape (section 2), not a filled chip"
Phone toolbar,"Never covers the line being typed (section 11)"
```

## Around the note

```csv
Part,Rule
The bar,"48 tall on the page's own colour: ‹ › and the folders on the left; who is here, Share (outline) and ••• on the right. Everything else is a row in •••"
What it says,"Nothing when all is well. Otherwise one line of plain words: 'Offline' with an amber mark, 'Tex is writing', or 'You can read this. Alpha Morgan can let you edit.' (on a phone, 'View only')"
On a phone,"One bar, 52 tall, at the top: ‹ and the folder, Share, •••. Nothing at the bottom while reading; New note is the first row of •••, and Search the second. Lists keep their bottom bar (section 5)"
Writing on a phone,"A 48 row over the keyboard, flush, with a hairline on top: tasks, list, Aa, microphone, Done"
While typing,"On desktop the file tree, tabs, rail and bar fade to 35%. They return when the pointer moves, the caret leaves the note, or 4 seconds after the last key"
```

The audit's bugs (raw `>` quotes, raw code fences, raw `---`, raw footnotes, the clipped title, the toolbar covering text) are findings, fixed in the order Steve sets.

## Call 10, as picked

```csv
#,Question,Picked (Sayo, Dec 8),Not picked
10a,The page colour,"B: the note page #FBF8F1 (dark #1C1A17), the rest of the app #FFFDF9","A: one paper everywhere with a grain"
10b,The note title size,"B: 32 (28 on a phone)","A: the title token, 30"
10c,Links,"Replaced: wiki-style link blue words, no underline until hover or focus","Tex blue underline; ink pencil underline; rust underline"
```

## See it

The note as picked, in light and dark. Hover a link to see its underline; press Tab to see focus. The second link goes to a note that doesn't exist yet.

