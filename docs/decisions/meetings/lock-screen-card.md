# Meetings — the recording card and the home screen widget, drawn from JavaScript

Decided by the owner, 2027-01-01 (SUPA-558). The next iPhone build carries Voltra; from then on both layouts change over
the air. Until a person has that build they keep the card and the widget they have.

### One card, and the older one only where Voltra is missing

`activity.native.ts` picks once: Voltra's card when the app has it, else `ContextActivityKit`'s. Never both. The card
can't hold up a recording: nothing waits for it, a failure is dropped, and only the newest change waits its turn. A card
swiped away stays away for that meeting, also after a pause that failed.

### Pause and End work in place, Resume opens the app

Each button's name holds the meeting's one-use key. A press counts only for the meeting on the card, with the key the
card was last drawn with. Voltra's `source` is iOS's own id for the card, never the meeting's, so it is not read.
Resume is a link: a sleeping app may not turn the microphone on, and nothing may start it from a locked phone.

### The widget never calls a day free that it doesn't know

It gets today's remaining meetings as a timeline, so it is right with the app closed. At midnight, after signing out,
or when a calendar didn't answer or needs signing in again, it says only "Open Context to see your day" once the meetings it knows are over.
Opening the app doesn't clear it: only signing out, changing account or turning Meetings off does.
Titles are marked private, so a locked phone hides them. Like the card it has one light look: it is drawn
ahead of time, with fixed colours. Voltra can also run the drawing on the phone each time, which knows light from
dark; that is the way to a dark widget, not tried yet.

iOS opens one address per widget in every size but the medium one and ignores links there. So each size sets its own
(`widgetURL`), none is set for the whole widget, and only the medium one has Record and Write.
