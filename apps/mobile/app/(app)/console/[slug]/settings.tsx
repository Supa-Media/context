/**
 * `/console/@:slug/settings` (and `/console/<ws>/settings` with Clean URLs on).
 *
 * Settings stopped being a route and became an overlay drawn over Browse by
 * `console/_layout.tsx`, addressed as `?settings=<section>`. The old path stays
 * because it is in the wild: the search nudge rows link to it, and somebody
 * has it in a chat. Every one of those must keep landing on settings rather
 * than on a dead page.
 *
 * **This file draws nothing and moves nothing.** The console layout reads the
 * path and replaces it with `?settings=home` (`settingsPathRedirect` in
 * `features/console/nav.ts`, through `useContextRouteResolution`), with the
 * flag on or off. That is the one actor allowed to move this address.
 *
 * It used to be a `<Redirect>` as well, and two replaces of the same address
 * raced: on a phone the second one landed on a state that had already lost
 * `?settings=`, so `/console/<ws>/settings` opened the Notes list instead of
 * Settings (SUPA-233, Bug Basher QA at main 311ebad6, 2026-12-19; the
 * on-screen navigation log on draft #1043 showed the address rewritten to
 * `/console/<ws>?slug=<ws>` with no router call of the console's own). Desktop
 * recovered by ordering luck. `consoleSettingsPath.test.ts` holds both halves:
 * this file navigates nowhere, and the layout's redirect covers every form.
 *
 * It must also stay empty for `safeArea.test.ts`'s census, which mounts it as
 * a gate and fails the moment it draws a word.
 */
export default function ContextSettingsRoute() {
  return null;
}
