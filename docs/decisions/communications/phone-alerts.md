# A new message alerts the person's phone (2026-12-24)

SUPA-376. Asked for by the owner, 2026-12-24: "let's start alerting on any new message that comes to the human". Built
behind two switches: `CONTEXT_PHONE_ALERTS` for the gateway and a feature flag for each person.

**Launched to everyone (2026-12-25).** The owner: "switched it on for everyone". The person's flag,
`mobile.message-alerts`, is gone; `CONTEXT_PHONE_ALERTS` is the one switch left, and clearing it stops all sending.
An iPhone that hasn't taken the app update yet still asks about the old id, so everybody is told they have it
(`LAUNCHED_FLAGS_OLD_APPS_ASK` in `flags.cjs`) until that entry is removed, from 2027-01-14.

- **Phones are kept in the person's object, by sign-in** (`apps/mcp/src/workspaceStore/personPhones.js`), not in Convex,
  where nothing new goes outside sign-in ([convex-auth-only](../storage-and-credentials/convex-auth-only.md)). Whose a
  phone is comes from the token the app calls with, never from the request.
- **Signing out always tells the person's object.** It used to tell it only when the session still had a live token, and
  those last an hour, so a phone left idle and then signed out would have gone on getting alerts. The connection row now
  names its sign-in (`signIn`), left out of the copy's digest and of every listing. A signed-out sign-in is remembered
  for two days, so a save on its way cannot bring the phone back.
- **A phone never outlives its sign-in.** The connection row also says when the sign-in runs out, and the phone is kept
  with that time, so alerts stop then even if the app is never opened again. A renewal refused because the
  sign-in is over ends it as signing out does; an old renewal token used again is refused too, but keeps the sign-in.
- **A sign-out the server never heard is settled on the phone** (`phoneAlerts.ts` `leaveThisPhone`, `freeThisPhone`).
  With nobody signed in, the iPhone gives up its Apple address and stops Expo's library registering it again at the next
  start: the app hands the iPhone the setting as text, because the library's own call for it passes a null the iPhone
  refuses. It remembers the address it was turned on with, and the next person to sign in there, alerts on or off for
  them, has the gateway take the phone, which ends the last person's alerts.
- **An address is made only by Turn on.** Until then the app asks neither Expo nor the gateway about this phone, and the
  row says Off. While alerts are on, Expo's library may give Expo the address again when the app opens; Turn off and
  signing out stop that.
- **An address that is over is deleted, not skipped.** The copy kept for Apple's answer goes with its phone, however the
  phone went, and is kept a day at most. A phone nobody ends (signed out with no connection, the app deleted) is deleted
  by the object's own alarm when its sign-in runs out or after 30 days unopened. The privacy policy promises both. What
  stays is the index object's one-way hash of the address, which can't be sent to.
- **That one-way code goes with the account.** The person's object lists every code it was ever named by, alerts on or
  off, before the index names it. Deleting the account deletes each code that still names it and leaves a phone somebody
  else has since taken. One that fails stays listed and the deletion is tried again. A save still on its way is waited
  for, and none is taken after.
- **A phone handed to somebody else** keeps its address, and the first person may never have signed out. One small index
  object per address says whose it is now, and it is asked before each alert. A phone the last person
  left goes to whoever signs in there next, whether or not they turn alerts on. The first person's own row goes at
  their next alert, at the end of their sign-in, or after 30 days unopened.
- **Who a message is for is decided once, right before it is sent** (`phoneAlertWatch.js`): ten seconds after it lands,
  against the members, rules and read marks of that moment. There is no earlier answer to go stale. Where the object
  can't decide, nobody is told. Comments alert only for a mention, or an answer in a thread the person wrote in.
- **Mail their Tex is working alerts them only once it is theirs** (2026-12-25). With Tex's own inbox on
  ([tex-as-assistant](../identity-and-access/tex-as-assistant.md)), an ask to a position Tex holds alerts nobody while Tex
  has it. An approval alerts at once; any other when Tex passes it on or leaves it two hours. No line lands then, so the
  hand-over queues its own alert, with its own time: by the ask's, it would be too old to send. With the inbox off,
  nothing changes.
- **An alert carries a name, a fixed line and a random id** (`phoneSend.js`). Expo and Apple pass it on, so it never holds
  a message's words, a note's path or a workspace's name. A tap asks the gateway where the id goes
  (`POST /files/phones`), and the workspace's object judges the reader again. Another person's alert, a closed note and a
  missing one get the same empty answer.
- **An alert from a bot can carry its picture, and doesn't yet** (SUPA-558, 2027-01-01). With `CONTEXT_ALERT_PICTURES` on,
  the alert also names one fixed address and a key (`live/alertPicture.js`), and a part of the iPhone app fetches the
  picture before the alert is drawn. The switch stays off until an app that draws one is released and the privacy policy
  says so, because today's policy lists everything an alert sends. Only a bot has a picture, the `avatar:` on its card; a
  person's alert never changes.
  - The key goes in a header and never in an address, so no log keeps it. Nobody it passes through can read it, but whoever
    holds it can fetch that one picture for 15 minutes.
  - It decides nothing. At every fetch the workspace's object asks again whether the person may open the card, and whether
    the card still names that picture. Each refusal is the same empty 404.
  - A picture that is missing, private, too big or late leaves the alert as it was.
- **One alert per thread.** The next message replaces it, silently, until the thread is read.
- **Encrypted notes alert nobody.** Their mail can't be read here, so nothing knows who it is for.
- **The sender is written here**, one call to Expo's push service, as the Supa framework's `sendPushNotification` makes
  it. The gateway takes no dependencies, and the framework's own helpers for saving phones are Convex's.
- **Dead phones** are dropped from Expo's answer to a send, or from its receipt, read at the person's next alert.
- **What is logged** is counts and Expo's own codes: `phone_alert_sent` with how long the message took,
  `phone_alert_refused` (a missing Apple key shows here as `InvalidCredentials`), `phone_alert_failed`,
  `phone_alert_unjudged` and `phone_alert_given_up`. Never a name, an address or a note.
- **A message that can't be judged holds back no other**, and is given up on after four tries. One that has waited an
  hour is no longer news and is never sent, so turning alerts back on releases no backlog.
- **On the phone** (`apps/mobile/features/notifications/alerts/`): the Settings row says On only when the iPhone allows
  alerts and the gateway keeps this phone for whoever is signed in, and says nothing until it knows: what the iPhone kept couldn't be read, or a change is still under way. A Turn off that
  fails keeps its button, because alerts are still coming. A tap opens `/alert/<id>`, under the sign-in gate, which is
  replaced by the thread, or after ten seconds by a page with Try again. No banner shows for the mail thread on screen.

Production deploys Convex before the gateway, so for some minutes a sign-out asks the object for a call it does not know.
Its tokens end at once all the same; forgetting the phone is tried again until the new gateway is out.

`apps/mcp/test/phoneAlerts.test.mjs`, `phoneAlertsTexInbox.test.mjs`, `phonesRoute.test.mjs`, `alertPicture.test.mjs`, `alertSender.test.mjs`, `apps/convex/__tests__/consoleSignOut.test.ts` and, for the
phone, `apps/mobile/__tests__/phoneAlerts.test.ts`, `thisPhone.test.ts`, `alertsRow.test.ts` and `alertTaps.test.ts` hold it.
