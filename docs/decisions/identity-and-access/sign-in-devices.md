# Identity and access — sign-in devices

### A sign-in alert fires only for a new device, by a server-issued id (2026-12-09)

Every phone sign-in mailed every email, because a session held no device, so
every sign-in looked new and the alert taught people to ignore it (Seyi's
"was that you?" on Dec 4, 2026; `projects/sign-in-alerts/about.md`, SUPA-5, in
@supa). Step 2 gives each sign-in a device id, under the six privacy
conditions Billy signed off on Dec 4, 2026:

- **Opaque and server-issued.** 32 random bytes minted by the control plane
  (`functions/lib/signInDevices.ts` `newDeviceId`), never derived from a user
  agent or address. An id the server never issued is replaced.
- **Stored hashed, shown as a label.** `signInDevices` keeps the SHA-256 and a
  coarse label ("Chrome on Mac"); Account › Signed in shows the label only.
  Nothing returns the id or its hash, so Tex, connectors and analytics never
  see it.
- **Web: an httpOnly cookie on one path.** The router's `/sign-in/device`
  (`infra/router/src/signInDevice.ts`) holds it as `__Secure-context-device`,
  `HttpOnly; Secure; SameSite=Strict; Path=/sign-in/device`, so page script
  never reads it and no other address on context.lc is sent it.
- **App: the keychain.** The phone app keeps its id in the OS keychain or
  keystore and offers it back at each sign-in. Cleared storage means one
  new-device alert, the safe way to fail.
- **90 days.** A device not signed in from for 90 days is forgotten, and so is
  every device on sign out everywhere, "This wasn't me" and account deletion.
- **Observe before alerts.** `SIGN_IN_DEVICES` (Convex env) is `off` by default;
  production deploys it as `observe` from `deploy-convex.yml` unless the
  GitHub variable says otherwise (Steve Jobs, 2026-12-09); `observe` records ids silently and mails every phone
  sign-in as before; `alerts` lets a known device stay silent. A phone sign-in
  waits two minutes for its session to report a known device; a new device,
  or a session that never reports, is mailed. Alerts go on only with Seyi's and
  Sayo's yes. A preview and staging default to `alerts`, to prove the path (staging for QA on a staff phone, Bug Basher, 2026-12-09).

The record lives in Convex because it is sign-in state, read in the same
transaction as the alert ([convex-auth-only](../storage-and-credentials/convex-auth-only.md)).

**What a simplification costs:** deriving the id from a user agent or address
lets anyone who copies them ride a known device; keeping the id readable by
script lets any injected script carry it off; skipping the observe week fires a
new-device alert at every person's first sign-in after launch.
`apps/convex/__tests__/signInDevices.test.ts` (one test per condition, and a
known device staying silent) and `infra/router/src/signInDevice.test.ts` fail
if any of this is reversed.

Not in this step: the email-code sign-in's text alert, and the other Unusual
rows of the project doc (wrong-code bursts, unrequested-code bursts, account
changes on the old channel).
