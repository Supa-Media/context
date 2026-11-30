# Account mail says why it failed, and the test inbox is checked

## Account mail is checked end to end, and a refusal says why (2026-11-30)

On 2026-11-29 the CUJ test account's inbox stopped receiving sign-in and
"Check it's you" codes, while every other inbox still got them. Nothing noticed
until a Lab runner slot could not be reconnected a day later, because account
mail (`apps/convex/functions/lib/accountMail.ts`) logged Resend's HTTP status
and moved on, and a recipient Resend has suppressed is accepted and silently
dropped.

Three things hold now:

- **A refusal names its reason.** Account mail logs Resend's error name
  (`daily_quota_exceeded`, `invalid_from_address`, …) when it is one of
  Resend's documented names, else `other`, and never Resend's error body,
  which quotes the address. The framework's sign-in mail already did this.
- **The test inbox is checked every four hours.**
  `.github/workflows/test-account-mail.yml` sends one mail through production
  exactly as a code goes (`functions/mailCanary.ts`: Resend, the auth sender,
  `TEST_ACCOUNT_EMAIL`), waits up to five minutes for it in the AgentMail
  inbox, and goes red when it does not land, after asking Resend for the mail's
  last event (`suppressed` means remove the address from Resend's suppression
  list). Its token is letters only, so the code reader never takes it for a
  code. The inbox is read with staging's AgentMail key, which stays staging
  only. A preview has no `TEST_ACCOUNT_EMAIL`, so the check sends nothing there.
- **The repository's secrets are checked by name.**
  `.github/workflows/secret-names.yml` compares the secrets the workflows read
  and the allowlist requires with what GitHub holds, daily, so moving the
  repository cannot silently drop one again.

Simplifying either check away puts the next silent mail failure back to being
found by whoever next needs a code. Tests: `__tests__/mailCanary.test.ts`,
`scripts/test-account-mail.test.mjs`, `scripts/secret-names-check.test.mjs`.
