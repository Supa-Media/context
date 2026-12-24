/**
 * How good each finished project is, out of 100, by who looked at it: every specialist seat that commented counts, more
 * when the comment changed the project, and a person's review counts most (`QUALITY` in `org.mjs` holds the weights).
 *
 * Who commented comes from the policy simulator's own events. Whether a comment changed anything is drawn from the
 * seed, the project and the seat, so the same project meets the same luck before and after a policy change.
 */
import { seeded } from "./clock.mjs";
import { QUALITY } from "./org.mjs";

const REVIEW = /^(Brief for|Escalated|Release) (p\d+)/;
const drawn = (text) => {
  let hash = 2166136261;
  for (const letter of text) hash = Math.imul(hash ^ letter.charCodeAt(0), 16777619);
  return seeded(hash).next();
};

/** project id → `{ people, specialists: Map(seat → "changed" | "commented") }`, from one run's events. */
export function reviewsOf(result, positions) {
  const people = new Set(positions.filter((each) => each.kind === "human").map((each) => each.id));
  const reviews = new Map(result.projects.map((project) => [project.id, { people: new Set(), specialists: new Map() }]));
  const comment = (project, seat, against = false) => {
    const review = reviews.get(project);
    if (people.has(seat)) review.people.add(seat);
    else if (against || drawn(`${result.seed} ${project} ${seat}`) < QUALITY.changeShare) review.specialists.set(seat, "changed");
    else if (!review.specialists.has(seat)) review.specialists.set(seat, "commented");
  };
  for (const event of result.events) {
    if (event.type === "vote") comment(event.project, event.from, event.outcome !== "approve");
    const [, , project] = (event.type === "mail" && REVIEW.exec(event.text)) || [];
    if (project) comment(project, event.to);
  }
  return reviews;
}

export function qualityOf({ people, specialists }) {
  const points = [...specialists.values()].reduce((sum, what) => sum + QUALITY[what], people.size > 0 ? QUALITY.person : 0);
  return Math.min(100, points);
}
