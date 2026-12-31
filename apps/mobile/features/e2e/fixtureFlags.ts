/**
 * Fixture-only feature flags for the E2E fixture Convex stubs (SUPA-527, route A).
 *
 * `/e2e-fixture` only renders when `EXPO_PUBLIC_E2E_FIXTURE=1` (`app/e2e-fixture.tsx`), so nothing here exists in a
 * normal build. Each fixture answers `myFlags` from a stand-in Convex client; a fixture URL asks it for extra flags
 * with `flags=<id>[,<id>]`, limited to the allow-list below. That lets a fixture draw the flag-on UI without changing
 * any production flag: `app.page-return-memory` stays `defaultOn: false` in `packages/shared/src/texShared/flags.cjs`.
 */
export const FIXTURE_FLAGS = ["mobile.small-page-fixes", "app.page-return-memory"] as const;

/** The flags the fixture's `myFlags` answer carries: `fixes=on` (as before) plus any allow-listed `flags=` ids. */
export function fixtureFlags({ fixes, flags }: { fixes?: string | null; flags?: string | null }): string[] {
  const on = new Set<string>();
  if (fixes === "on") on.add("mobile.small-page-fixes");
  for (const raw of (flags ?? "").split(",")) {
    const id = raw.trim();
    if ((FIXTURE_FLAGS as readonly string[]).includes(id)) on.add(id);
  }
  return [...on];
}
