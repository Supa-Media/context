/**
 * `/console/@:slug/settings` — kept; the console layout redirects it.
 *
 * Settings stopped being a route and became an overlay drawn over Browse by
 * `console/_layout.tsx`, addressed as `?settings=<section>`. The old path stays
 * because it is in the wild: the search nudge rows link to it, and somebody
 * has it in a chat. Every one of those must
 * keep landing on settings rather than on a dead page.
 *
 * **It reads nothing.** An earlier version resolved the
 * slug through `useConsoleData`, which made a pure URL rewrite depend on a
 * live subscription — and made it unmountable by `safeArea.test.ts`'s census,
 * which is the guard that has to be able to prove this file draws nothing.
 * Whether the slug names a context this account can reach is the destination's
 * question, and `resolveContextRoute` already answers it there.
 *
 * **The redirect is the console layout's, not this file's** (`settingsPathRedirect`
 * in `console/_layout.tsx`). This file used to redirect as well, and with both
 * in flight a phone landed on `/console/<ws>?slug=<ws>` with `settings` dropped
 * and showed the Notes list (SUPA-233, flags-on preview pr1040/pr1043, phone
 * 390x844, 2026-12-19). Two writers of one address race; there is one now, and
 * this route draws nothing while the layout moves the address.
 */
export default function ContextSettingsRoute() {
  return null;
}
