# 3. Components

By Urkel, Dec 9, 2026. Approved Dec 9, 2026. The text of the [Context UI/UX guide](./README.md); its live mocks and review comments stay in `resources/design/ui-guide/` in Context, which leads this copy.

**Rule: build every screen from the shared components in `apps/mobile/features/design/components`. Before drawing anything, find the row below for what you need. If none fits, stop: a missing component is a finding for Urkel (and a look call for Sayo), never a one-off.** Sayo picked the look of buttons, fields, the view switch, the on/off switch, the Undo line and phone menus on Dec 8; the mock below is drawn to those picks for him to check. Bot picker: Sayo picked A (call 2).

## Which component

```csv
You need,Use,Look (Sayo's picks marked),Never
"The main action",Button primary,"Sayo (11:33 PM ET Dec 8): a regular solid button, 10 corners. Tex blue #2A45CF with #FFFDF9 words in light; cream #EDE8E0 with #1A1714 words in dark. sm 28, md 36, lg 44; hover and press subtle","The pale #8A9BF2 as a fill; a second primary in one place"
"Any other action",Button,"Sayo: the same button with a 1px outline, no fill","Grey filled boxes; ghost words that look like stray text"
"The last step of a delete that cannot be undone",Button danger,"The outlined button with red words (Dev, 2026-12-24: the solid red was ""too extreme compared to the rest of the app"")","A solid red button; red anywhere before that step"
"A way out or a lighter action",TextLink,"Link-blue words beside the main action (#3B5BDB, dark #7087EA), no underline until hover or focus (Sayo, Dec 8)",A box for Skip or Not now
"Text input","TextField","Sayo (11:33 PM ET Dec 8): a box, 48 tall, 1px line, 10 corners, on sign-in and in every form; `md`, 36, in a dialog or beside a button. The label above, help below. Focus turns the one line accent and adds no second outline (Dev, 2026-12-24). An error turns the edge red and says the fix below. The writing line stays only where people write, like a note title","A box with a glow or a fill; a placeholder as the only label; a bare line in a form (it reads as a divider)"
"A text input with more in it than words",FieldBox,"The same box with tags, a country, the start of an address or a clear button in it; a press anywhere else in it types. A glyph that is only looked at is `leading` on TextField","A box drawn round a bare field"
"One answer out of a few",ChoiceGroup,"A list of rows on hairlines, the highlighter behind the picked name (Dev, 2026-12-24)","Radio dots; a box round each answer"
"One answer out of a few, where the question is small beside the page",SelectField,"The 48 form box with the answer and a chevron in it; a press opens the Menu under it, as wide as the box, the highlighter behind the pick and Clear answer last (Dev2, 2026-12-30)","The browser's own select; a box drawn by hand"
"Some of a few",ToggleGroup and CheckBox,"A 16 box, 5 corners, Context blue with a white tick when on (Dev, 2026-12-24)","The browser's own check box"
"On or off, changed in place",Switch,"36 × 22 with a 44 touch area: a quiet outline when off, Context blue when on (Dev, 2026-12-22, replacing the ink switch: ""why are these black instead of our context blue"")","A checkbox for a setting; a green or black 'on'"
"One of a few views (List / Board / Lanes)",View switch,"The words, the highlighter behind the current one (Dev, 2026-12-24, replacing the pencil underline)","The grey slider; pills as tabs; an underline"
"Pick one filter or scope from words",SwipeChoice,"Words, a highlighter swipe behind the pick: yellow on light, blue on dark (Dev, 2026-12-22)",Capsule chips; filled chips; the pencil loop
"A status",Status words,"A small drawn icon in its tone, then plain words (section 2; Dev, 2026-12-24)","Any pill, badge, tinted tag, coloured dot, underline or swipe"
"A tag",SketchBox look tape,,A pill for a tag
"Actions on a thing",Menu (MenuRow),"Opens from the button you pressed, on desktop and on a phone: its name on top, a drawn icon and the words on each row, hairlines between, corner 14, a soft shadow and no border. It grows from the corner it opened from; on a phone the page behind fades (Dev, 2026-12-24)",A sheet from the bottom for a menu; a custom dropdown
"A question or a form over the page",Dialog,"The same card everywhere, corner 14, in the middle of the page: 460 wide on desktop, the width of the phone less its margins with two equal full-width buttons (Dev, 2026-12-24)","A raw Modal; a sheet from the bottom; a full screen for a short question"
"A picture, full size",`PictureView` (Agent Mail),"A press on a picture in a message opens it over the page on the page's own ground: its name, Close at the right, the whole picture as large as the window lets it and never past its own size. Copy and Download (Share in the phone app) sit by Close, and at the foot on a phone; the arrows, arrow keys or a swipe go through the conversation's other pictures, with ""2 of 5"". A click, a double tap or the plus key goes to its own size and back, a pinch anywhere between, and a drag moves it. Escape, the browser's Back, a swipe down or a press beside it closes it (Dev, 2026-12-25)","A picture that grows inside its message; a preview that crops the picture; one opened larger than its own size"
"The way back to the page before",BackButton,"Top left: a drawn chevron and the place's name, no box; 36, or 44 on a phone (`touch`). `bare` is the chevron alone, in a head with no room for words. Only over a page's cover or the map is it a round key (Dev, 2026-12-24)","A typed ‹, a round key with a fill, a second Back on the same screen"
"Shutting a panel, sheet or notice",CloseButton,"Top right: the drawn ×; 36, 44 on a phone, 28 in a row of small tools. A screen has Back or Close, never both for the same step (Dev, 2026-12-24)","The word Close, a typed ×"
"A side panel on a phone (a bot's chat, its settings)",PushedPage,"Phone only: a full page over the page, no bar of its own (what it holds carries its one Back); the browser's Back and the keyboard handled (Dev, 2026-12-20)","Drawing the panel inside the page's column, under its header and behind its bottom bar"
"Something that just happened, with Undo",Undo line,"Sayo: a quiet line of words with Undo after them, 8 seconds, no floating box. Dev (Dec 22): Undo is a bold word with no underline, the words stay muted, and a line about the trash leads with an 18px brush drawing in Tex blue (the sidebar's trash, a crossed-out cloud when it waits for a connection) or a red '!' when it was refused",An alert dialog for a success; a floating card
"A group of facts",Card + Row + Grow,"Hairline, corner 14, padding 18, a Libron 20 title",A shadowed card; a card inside a card
"The picked one in a list that is not a ListRow (search results, Agent Mail's chats)",PickedName,"The highlighter behind the name, with a status icon left outside it (Dev, 2026-12-24)","A beige or tinted box behind the row; a blue outline"
"A row in a list",ListRow in a ListGroup,"A 26 round face or an 18 drawn icon (20 on a phone), the name with one fact under it, and one thing on the right: a time, a count, a status or one button. 52 tall, 40 with no second line; 60 and 48 on a phone; the hairline starts at the words; bold means new, the highlighter means picked. A group's heading is 13 bold in ink, 16 on a phone (Dev, 2026-12-24)","A card per row; a grey small-caps heading; a typed › at the end; two buttons on one row"
"A list somebody sorts by its columns",TableHead + TableRow (Table),"Column names at 12, muted; pressing one sorts, and it alone carries an arrow. Rows are 44 tall on hairlines, numbers right aligned. On a phone it becomes list rows (Dev, 2026-12-24)","A table that scrolls sideways on a phone; grey header fills"
"A row with a layout of its own",PressRow,Full row is the target,Nested buttons inside a row
"Someone's picture",Face (Avatar),"20 / 24 / 28; falls back to a brush drawing",Initials in a coloured circle drawn by hand
"A bot's picture",BotAvatar,"Its own logo, else its keyboard character, whole and never cut round",Its initial or a robot
"Search and commands",Palette (⌘K),,A second search box
"A row that appears or goes",Reveal / Settle,See Motion,A row that pops in a single frame
```

## What has to change in code (after the freeze)

Every row here is a finding, built in the order Steve sets once Sayo approves the guide.

```csv
Component,Today,To match the picks
Button,"Flat rounded boxes; primary drawn in ink","Regular, 10 corners: solid primary, 1px outline for the rest, red words on the final delete, in one shared Button"
TextField,"A box with a well fill (#397, #403)","A plain box, 48, 1px, 10 corners, no well fill; red edge on error"
Switch,40 × 24 Tex blue track,"36 × 22, Context blue when on"
Pill and Dot,"Shared since #397 for status; the pill fixes in defects.csv","Retired for status. An icon and words instead; the pill fixes in defects.csv are dropped (Steve, Dec 8)"
View switch,The grey segmented slider,Words with the highlighter behind the current one
Toast,A floating card,The quiet Undo line
Menu,"18 local menus; MenuSheet from the bottom on a phone",One Menu that opens from its button everywhere
Card,"42 of 106 on the shared one",Unchanged
Banner,"3 local",One shared banner (a look call when built)
Sideways scroller,none,"Call 4 A, picked: scroll with an edge fade"
Loading,"A spinner and ""Loading"" hand-drawn per screen, pinned to one side of an empty pane","One shared Loading (section 7): quiet for the first second, then the # writing itself: alone at 52 in the middle of a waiting pane (a screen reader hears what is happening), at 20 beside the words at the foot of a list; a still # with the words under reduced motion"
```

## Rules for every component

- **States:** rest, hover (desktop), pressed (opacity 0.82), focused (a 2px ring outside the edge, keyboard only), disabled (opacity 0.45, never hidden without a reason), loading (the words stay; `Busy`, the # writing itself, replaces the icon).
- **Size goes with the place, not the importance.** A Cancel and a Delete side by side are the same size; the main one is the solid one.
- **One solid button per view.** Two on one screen means no main action.
- **Every press target is 44 on touch** (the drawing may be smaller, as the switch and icon buttons are). A phone's browser drops `hitSlop`, so a small control holds a `TouchSlop`; a row that scrolls sideways keeps 7 above and below its words, or it cuts it.
- **A row that is one button says its whole line** to a screen reader: its name, its fact and what is on the right. Another control on the row sits beside that button, never inside it.
- **A state on a row is its `tone`**: `SettingsRow` draws the tick or the clock before the value ("Connected"), never the word alone.
- **What a row can do but rarely does goes in its •••** (`MoreMenu`): Remove, Report or block.
- **Light, dark and phone are part of a component, not extras.** A component change ships with all three shot.

## See it

Every component above is drawn live, light and dark, desktop and phone, in the mock in the Context project.

