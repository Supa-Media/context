/** An area's standing follows its main metric and the people answering its check-ins. */
import { roundAt } from "./checkIns.js";

function byNumber(readings) {
  let misses = 0;
  let since = "";
  for (let i = readings.length - 1; i >= 0; i--) {
    const { good, when } = readings[i];
    if (good === null) continue;
    if (good) return { judged: true, misses, since };
    misses++;
    since = when;
  }
  return { judged: misses > 0, misses, since };
}

function byPeople(area, checkIns, now) {
  let asked = false;
  let good = false;
  let slipping = null;
  let said = null;
  let heard = null;
  for (const { checkIn, answers } of checkIns) {
    if (!checkIn.areas.includes(area)) continue;
    const people = new Map();
    // answersOf gives oldest first. Keep the start of each person's run even when it predates the last round.
    for (const answer of answers) {
      if (answer.area !== area || answer.at > now) continue;
      if (answer.standing && (!heard || answer.at > heard.at)) heard = answer;
      if (answer.words && (!said || answer.at > said.at)) said = answer;
      if (checkIn.paused || !answer.standing) continue;
      const person = answer.by.trim().replace(/^@/, "").toLowerCase();
      const since = answer.standing === "Slipping" ? people.get(person)?.since ?? answer.at : null;
      people.set(person, { at: answer.at, since });
    }
    if (checkIn.paused) continue;
    asked = true;
    if (!people.size) continue;
    const current = roundAt(checkIn, now);
    const previous = roundAt(checkIn, current.opened - 1);
    for (const { at, since } of people.values()) {
      if (at < previous.opened) continue;
      if (since === null) good = true;
      else if (!slipping || since < slipping.since) slipping = { since, timeZone: checkIn.timeZone };
    }
  }
  return { asked, good, slipping, said, heard };
}

export function standingOf(area, readings, checkIns, now) {
  const { judged, misses, since } = byNumber(readings);
  const { asked, good, slipping, said, heard } = byPeople(area, checkIns, now);
  if (misses >= 2 || slipping) {
    let date = misses >= 2 ? since : "";
    if (!date && slipping) {
      const format = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: slipping.timeZone });
      date = format.format(slipping.since);
    }
    return { state: "slipping", since: date, sinceAt: misses < 2 && slipping ? slipping.since : null, said, heard, quiet: "" };
  }
  if (judged || good) return { state: "fine", since: "", sinceAt: null, said, heard, quiet: "" };
  return { state: "quiet", since: "", sinceAt: null, said, heard, quiet: asked ? "No check-in" : "Nothing to go by yet" };
}

export function byStanding(areas) {
  const groups = { slipping: [], quiet: [], fine: [] };
  for (const area of areas) groups[area.standing.state].push(area);
  for (const group of Object.values(groups)) group.sort((a, b) => a.name.localeCompare(b.name));
  return groups;
}

export function homeWords({ slipping, quiet, fine }) {
  let title = "Nobody has said how it’s going yet";
  if (slipping) title = `${slipping} ${slipping === 1 ? "area is" : "areas are"} slipping`;
  else if (fine) title = "Nothing is slipping";

  const doingFine = `${fine} ${fine === 1 ? "is" : "are"} doing fine`;
  let under = "";
  if (quiet) {
    const unanswered = `${quiet} ${quiet === 1 ? "has" : "have"} no check-in yet.`;
    under = fine ? `${doingFine}, ${unanswered}` : unanswered;
  } else if (fine && slipping) {
    under = `The other ${doingFine}.`;
  } else if (fine) {
    under = fine === 1 ? "1 area is doing fine." : `All ${fine} areas are doing fine.`;
  }
  return { title, under };
}
