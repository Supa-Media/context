# Main tests two groups of merges at once

_Decided 2026-12-31, so changes reach people sooner._ With one run
at a time a merge waited for the run before it. Of the 17.7 minutes from merge to
live (median of 70 merges that day), 3.7 went on that wait, 6.7 on the run and 5.5
on the deploy. Main now has two lanes, by the run's number, odd or even; each runs
one and holds one back. Played over the day's merges, merge to green fell from 7.0
to 5.6 minutes at the median. A third lane gained almost nothing.

Every suite still runs on every group, and only a passed commit deploys. What two
runs at once change:

- **An older run can end last.** Promote picks the newest green commit on main, not
  the run that just ended, so an older pass never replaces a newer deploy.
- **A newer run can go red while an older one still goes.** The revert tool waits for
  the older one, since its pass narrows the suspects, so it also runs after a pass.
  Without that, a red newer run whose older neighbour passed would get no revert.
  The first mail doesn't wait, and may name a merge the older run then clears. A run
  cancelled by hand wakes nothing: `gh workflow run revert-red-main.yml --ref main`.
- **More machines at once.** A run is about 55 jobs and 90 machine minutes, and the
  account runs about 60 jobs. One lane per commit would let a burst of merges hold
  every machine while pull requests wait for theirs.

**A Metro cache never feeds a build that ships.** The exports in these checks reuse
Metro's cache, and the comments said a warm export equals a cold one. It does not
when an `EXPO_PUBLIC_` value differs: on 2026-12-31 a web export from the web
budget's cache kept that job's made-up Convex address in the entry file. The checks
are safe, because each cache has one fixed set of values. `build-web.yml` and
`build-mobile-ota.yml` start cold, which is two of their three minutes.
