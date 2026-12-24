# 8. Words on screen

By Urkel, Dec 9, 2026. Approved Dec 9, 2026. The text of the [Context UI/UX guide](./README.md); its live mocks and review comments stay in `resources/design/ui-guide/` in Context, which leads this copy.

**Rule: Context talks like a capable colleague writing a short note: plain words, sentence case, the answer first, no jargon and no exclamation marks. A word is chosen once and used everywhere.**

## Voice

- **Plain and short.** "Saved", not "Your changes have been successfully saved". Say what happened or what to do; nothing else.
- **Sentence case everywhere:** titles, buttons, menu items, labels, tabs. Capitals only for names.
- **Buttons are verbs that say the result:** "Invite 3 people", "Delete workspace", "Connect Gmail". Never "OK", "Submit", "Yes", "Click here".
- **Errors say what went wrong and how to fix it**, in the person's terms, and never blame them: "That code expired. We sent a new one." Not "Invalid input" or an error number alone.
- **Empty pages say why and what next** (section 7). **Confirmations name the thing:** "Delete 'Harbor refit'?"
- **No hype, no cute.** No "Oops!", "Awesome!", "Magic", emoji in interface text, or exclamation marks. Warmth comes from being clear and quick.
- **Talk to "you"; the app is "we" only in errors and help.** Never "I" for the app. Tex speaks as Tex in Tex's own surfaces only.

## Words we use

```csv
Say,Not,Why
workspace (personal workspace / shared workspace),"context (for one), brain","One noun, decided Sep 13; Context is the product"
note,"doc, file (for a note), page (unless it is a .page)",
folder,directory,
executive assistant (the bot a person's own card names),delegate,"Decided by Seyi, Dec 23; any other bot ""acts for"" the owner"
agent / bot,"AI tool, AI client (in app copy), assistant (except Tex)","A-H10: the live map still says 'AI tools'"
Tex,"the bot, the AI",Tex is a name
share / invite,"grant, provision",
archive / trash,"delete (unless it is gone for good)","Delete means it cannot come back"
sign in / sign out,"log in, login",
"Agent Mail, Projects, Areas","agent inbox, tasks board","The names the rail and the app use"
```

## Numbers, times and names

- Times are local and 12-hour: "2:15 PM". Relative for the last day ("5 min ago", "yesterday"), dates after that ("Dec 4"). Never seconds, never a UTC stamp. One exception: the time counting beside a bot at work in Agent Mail ("3m 5s"; Dev, Dec 24).
- Counts are numerals: "3 notes", "1 note". A zero is a sentence ("No notes yet"), not "0 notes".
- People are named by their name, with the handle only where it disambiguates. Bots by their name ("Steve Jobs"), never their mail name ("steve-jobs", A-H9).
- A path or a value you copy is mono; everything else is the interface face.

## Length

- Titles: up to about 40 characters before they truncate. Buttons: 1 to 3 words. Help under a field: one line. A dialog body: two short sentences at most.
- If a screen needs a paragraph to explain itself, the screen is the problem: a finding for Urkel, not a longer paragraph.

## See it

