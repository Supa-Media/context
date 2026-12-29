/**
 * WHICH MEETINGS A FILTER KEEPS — `src/filter.js`, and the to-dos counted beside each, `meetingTasks` in `src/tasks.js`.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted. Counts are FAIL lines.
 *
 *   a word matched anywhere rather than at a word's start    1
 *   `query` keeping a meeting with any of the words          1
 *   `to` leaving its own day out                             1
 *   an undated meeting kept in a range                       1
 *   the transcript's lines counted as to-dos                 1
 */

import { isDay, meetingMatches, meetingPeople } from "../src/filter.js";
import { meetingTasks } from "../src/tasks.js";

const CREW = { title: "Tuesday crew meeting", people: ["Mara", "José Ruiz"], path: "projects/boat-yard/meetings/2026-12-15-crew.md", when: "2026-12-15T15:00:00Z" };

export function run(check) {
  const keeps = (filter, meeting = CREW) => meetingMatches(meeting, filter);

  check("filter: nothing asked keeps everything", keeps({}));
  check("filter: a person by first name, whatever the case", keeps({ person: "mara" }));
  check("filter: accents need not be typed", keeps({ person: "jose" }));
  check("filter: a person named only in the title or the folder", keeps({ person: "boat yard" }) && keeps({ person: "crew" }));
  check("filter: a name is matched from the start of a word", !keeps({ person: "ara" }));
  check("filter: somebody else is left out", !keeps({ person: "Ife" }));
  check("filter: every word, across title, people and path", keeps({ query: "crew ruiz yard" }) && !keeps({ query: "crew ife" }));
  check("filter: both ends of a range are in it", keeps({ from: "2026-12-15", to: "2026-12-15" }));
  check("filter: outside a range is out", !keeps({ from: "2026-12-16" }) && !keeps({ to: "2026-12-14" }));
  check("filter: a meeting with no date is in no range", !keeps({ from: "2020-01-01" }, { ...CREW, when: "" }));

  check("filter: a day is a real one", isDay("2028-02-29") && !isDay("2026-02-29") && !isDay("2026-2-1") && !isDay(20261201));
  check("filter: people from a list or a line", meetingPeople(["Mara", " Jonah "]).join() === "Mara,Jonah" && meetingPeople("Mara, Jonah").join() === "Mara,Jonah" && meetingPeople(undefined).length === 0);

  const note = "---\ntype: meeting\n---\n# Crew\n\n## Summary\n\n### Action items\n\n- [ ] Book the yard\n- [x] Call Ife\n1. [ ] Send Jonah the colours\n- [ ] \n\n## Transcript\n\n- [ ] said out loud\n";
  const tasks = meetingTasks(note);
  check("tasks: open and done, an empty box and the transcript left out", tasks.open === 2 && tasks.done === 1, JSON.stringify(tasks));
}
