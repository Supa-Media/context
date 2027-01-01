# A position names its bot by a link to the bot's card

*Asked for by Seyi, 2026-12-24 (SUPA-321)*: "use native note primitives" rather
than another path rewriter.

**The rule.** A bot-held position's `actor:` may be a link to the bot's card,
`actor: "[[bots/ada/forge/about]]"`, and the chart answers it as the card's mail
name. Everything after the chart (mail, votes, permissions, routines) goes on
comparing mail names. A bare mail name still works, and a person's account id
is left alone.

- **The workspace object resolves the link, and nobody else**
  (`organization/object/actorLinks.js`). It holds every card. The gateway, which
  sees only the cards its reader may see, takes the object's answer
  (`organization/organizationFiles.js`): resolving it a second time there, a hidden
  card sharing a mail name would seat a bot in one chart and nobody in the
  other. A reader who may see the position is told who holds it, as the mail
  name written on the note always told them, even when the card is hidden.
- **A link means the card it named, not the path.** Links are rewritten behind a
  move, and a note the mover may not see is never rewritten. A trigger on the
  tree rows notes the card in the same statement as the change of path, so both
  move engines (the object's, and the control plane's push) are covered with no
  gap: each position's text as it stood then goes on meaning that card,
  wherever it is now and whoever has the old path. Saving the position note
  ends that: from then on it means the card at the path it names, or, when
  that path is empty, the last card to leave it.
- **It fails to a vacant seat.** A missing card, a note that is no bot's, two
  cards with one mail name, or a link with anything beside it seats nobody, and
  the chart's `linkIssues` name the position. It never seats a different bot.
  It is kept apart from the chart's `issues`, which hold every grant and vote
  in the workspace: one deleted card must not stop everybody else.
- A link by bare name (`[[forge]]`) is refused: every card is called `about`.
- A card needs its own `mail_name:` before a position links to it. Without one
  its mail name is its folder's, which a rename changes.

`CONTEXT_POSITION_ACTOR_LINKS` is the switch. Off, a linked seat is vacant and
the move notes are dropped, so put mail names back on the cards first.

**What a reversal costs.** Reading the link by its path alone leaves the seat
vacant, or gives its mail and votes to whichever bot took the old folder, until
the rewrite lands, and restarts the holder's `since`.
`positionActorLinks.test.mjs` fails, over the real object and both engines.
