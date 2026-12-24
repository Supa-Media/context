/**
 * How good each finished project is, out of 100, by who looked at it (`QUALITY` in `org.mjs` holds the weights): a
 * person's review counts most, then every specialist whose comment changed the project, as far as that specialist was
 * close to a person at the time (`contact.mjs`) and is well grounded (`grounding.mjs`), then every other comment.
 *
 * Who commented comes from the policy simulator's own events. Whether a comment changed anything is drawn from the
 * seed, the project and the seat, so the same project meets the same luck before and after a policy change. A yes that
 * comes after the code is merged (`late`, `closing.mjs`) changed nothing; a no still did.
 */
import { luckOf } from "./clock.mjs";
import { Closeness } from "./contact.mjs";
import { QUALITY, groundedAt } from "./org.mjs";

const REVIEW = /^(Brief for|Escalated|Release) (p\d+)/;

/** project id → `{ people, specialists: Map(seat → { changed, factor, grounding }) }`, from one month's events and contacts. */
export function reviewsOf(month, positions) {
  const people = new Set(positions.filter((each) => each.kind === "human").map((each) => each.id));
  const closeness = new Closeness(month.contacts);
  const reviews = new Map(month.projects.map((project) => [project.id, { people: new Set(), specialists: new Map() }]));
  const comment = ({ at, late }, project, seat, against = false) => {
    const review = reviews.get(project);
    if (people.has(seat)) return review.people.add(seat);
    const changed = against || review.specialists.get(seat)?.changed || (!late && luckOf(`${month.seed} ${project} ${seat}`).next() < QUALITY.changeShare);
    return review.specialists.set(seat, { changed, factor: closeness.at(seat, at).factor, grounding: groundedAt(month.grounding?.[seat]) });
  };
  for (const event of month.events) {
    if (event.type === "vote") comment(event, event.project, event.from, event.outcome !== "approve");
    const [, , project] = (event.type === "mail" && REVIEW.exec(event.text)) || [];
    if (project) comment(event, project, event.to);
  }
  return reviews;
}

export function qualityOf({ people, specialists }) {
  const comments = [...specialists.values()];
  const counted = comments.filter((each) => each.changed).map(({ factor, grounding = 1 }) => factor * grounding).sort((a, b) => b - a).slice(0, QUALITY.counted);
  const points = (people.size > 0 ? QUALITY.person : 0) + counted.reduce((sum, factor) => sum + QUALITY.changed * factor, 0) + (comments.length - counted.length) * QUALITY.commented;
  return Math.min(100, points);
}
