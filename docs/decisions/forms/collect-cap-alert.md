# A collect link nearing its cap tells its creator, once

Forms cut A2b (asked by Grok Bot for Seyi, 2026-12-04; `@supa projects/forms-and-tables/about.md`). A public form's
link takes at most its cap of answers (500 by default, `lib/collectLimits.ts`), and Turnstile is the only other bound
on a stranger posting: there is no per-address limit. A flood fills the cap and the link stops taking answers, which is
the safe failure, but nobody was told.

When an answer takes a link to 80% of its cap (`reachesNearCap`, rounded up), `spendCollectSlot` sets
`collectNearCapAt` on the share row and schedules `collectCapAlert.deliver` in the same transaction. That marking is
what makes it once per link: two answers crossing together alert once, and the line is never crossed again.

- **To the link's creator**, who chose to publish it, while they are a live member with a verified address. Not to a
  form's `notify:` person, who never published anything.
- **Counts and the form's path, never an answer.** The creator may not be allowed to read the answers file, and this
  mail does not ask.
- **Scheduled.** Nothing a stranger posts waits on mail, and a failed send never fails a submission.
- **Audited** as `form.collect.near_cap`, through `formNotify.send`, the same sender and audit path as a form's own
  notifications.

Not built yet: a badge in the app's link list (it already shows `collected` of `collectCap`) and Tex mentioning it.

**What a "simplification" would cost.** Dropping the mark sends a mail on every answer past 80%, up to a hundred on a
default link. `apps/convex/__tests__/collectCapAlert.test.ts` fails without it (sabotaged).
