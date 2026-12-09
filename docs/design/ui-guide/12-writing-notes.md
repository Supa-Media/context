# 12. Writing notes

By Urkel, Dec 9, 2026. Part of the [Context UI/UX guide](./README.md). Added Dec 8 from a review comment. Source: Note editor audit (Paper, Sayo's pick of Dec 1).

**Rule: a note is a sheet of paper you write on. The editor follows the Paper spec Sayo picked on Dec 1, inside this guide's tokens.** Notes are the core of Context, so the editor gets the same care as every other screen. **Call 10, picked by Sayo (11:46 PM ET Dec 8):** the note page is its own paper, #FBF8F1, note titles are 32, and links are wiki-style blue words.

## The note, in short

```csv
Part,Rule
Page,"The note sheet is #FBF8F1 in light; the rest of the app stays #FFFDF9 (call 10a). In dark the sheet is #1C1A17, one step deeper than the app's #201E1B, so it reads as a sheet the same way"
Title,"Libron 600, 32 (28 on a phone) (call 10b)"
Body,"Libron 16/24 on every screen, phone included; paragraphs 16 apart; reading measure 50em"
Headings,"Libron semibold. H2 32 above, 16 below; H3 24 above, 8 below; headings stay serif on the phone"
Links to notes that exist,"Link blue words, #3B5BDB in light and #657CE6 in dark, regular weight, no underline. The underline shows only on hover or keyboard focus, because underlines now mean status (call 10c)"
Links to notes that don't exist,"The same blue, faded: 55% in light, 75% in dark so it stays readable. Pressing one makes the note"
Tex blue,"Stays for buttons, highlights and the logo; never for link text"
Tasks,"A checkbox only, no bullet; done tasks at 50% with a line through"
Lists,"24 indent per level, 8 between items"
Quote,"A 2px ink bar, italic, 85% ink"
Callout,"Tinted, corner 8; it ends at the first blank line"
Code,"Mono 13/24, ink at 5% behind, the language small at the top right; fences hidden when not editing"
Rule (---),"A 1px line at 15% ink, 32 above and below"
Table,"Stays in the text column; on a phone it stacks (call 3, picked)"
Tags,"Masking tape (section 2), not a filled chip"
Phone toolbar,"Never covers the line being typed (section 11)"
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

