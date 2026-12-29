/**
 * Executive assistant powers (SUPA-228 Step 0, Dev2 2026-12-16; `projects/organization-and-authority/brief.md`).
 *
 * An assistant is an ordinary bot position. Its Acts-for link to a person's position (a chart link, `from` the
 * assistant, `to` the person's position) may carry `powers`, each granted on its own:
 * - `mail`: receive the person's mail and act on it;
 * - `obligations`: answer and close asks and review requests owed by the person;
 * - `routine`: one eligible vote on routine decisions under the policy file;
 * - `personal`: settle the person's personal approvals as their own ruling (opt-in).
 * - `wake`: wake another bot owned by the person over MCP. No restart, sign-in or other owner actions.
 * - `admin`: take the person's owner steps over MCP for them (Dev2, 2026-12-16: "anything should be able to be done
 *   through the MCP"): publish the org chart's changes to the person's own assistant links, and test and switch how
 *   the person's other bots run. Never for its own position or its own bot (`assistantAdmin.js`). Opt-in, never
 *   implied by another power, and not a way into the person's position memory.
 * `positions` limits the powers to some of the person's positions; left out, all of them.
 *
 * Grant-down: `grantedBy` is a position. Held by the person, it may grant anything. Held by a person above them in
 * the chart (a human position that is an ancestor, by `parent`, of every position the link covers), it may grant
 * anything too: a manager grants and revokes powers for the people under them (Dev2, 2026-12-16). Held by anyone
 * else, it must itself hold a live link to the same person carrying every power and position it passes on, granted the same way,
 * and it may never be the receiving position or held by the receiving bot: nobody widens what they can sign for a
 * human by granting to themselves. `mail`, `obligations` and `personal` have one home for each of the person's
 * positions: passing one on moves its home down to the receiver for the positions passed, and two unrelated
 * assistants holding it is refused. `routine` is a vote and `admin` a set of owner steps, so several assistants may hold either.
 * Reserved calls never reach an assistant; that stays in the policy file.
 */
export const POWERS = Object.freeze(["mail", "obligations", "routine", "personal", "admin", "wake"]);
/** The powers that act in the person's position (its mail, asks, votes, approvals and memory); `admin` is not one. */
export const ACTING_POWERS = Object.freeze(["mail", "obligations", "routine", "personal"]);
const ONE_HOME = new Set(["mail", "obligations", "personal"]);

const named = (value) => typeof value === "string" && value.trim() !== "";
const hasPowers = (link) => link && Object.hasOwn(link, "powers");

/** Whether any link in `links` carries assistant powers. */
export function carriesPowers(links) {
  return Array.isArray(links) && links.some(hasPowers);
}

function scopeOf(link, byId) {
  const person = byId.get(link.to)?.actor;
  const held = [...byId.values()].filter((p) => p.kind === "human" && p.actor === person).map((p) => p.id);
  return Array.isArray(link.positions) ? link.positions : held;
}

function live(link, now) {
  return (
    (link.expiresAt == null || (Number.isFinite(link.expiresAt) && now < link.expiresAt)) &&
    (link.notBefore == null || (Number.isFinite(link.notBefore) && now >= link.notBefore)) &&
    (link.revoked == null || link.revoked === false) &&
    (link.revokedAt == null || (Number.isFinite(link.revokedAt) && now < link.revokedAt))
  );
}

/**
 * The problems with the assistant links among `links`, as plain sentences; empty when they are sound. Checked when
 * a chart is published, so a chart that breaks the grant-down rule is never stored.
 */
export function assistantLinkProblems(positions, links) {
  const byId = new Map(positions.map((p) => [p.id, p]));
  const problems = [];
  const granted = links.filter(hasPowers);
  const ok = new Map();
  for (const link of granted) {
    const assistant = byId.get(link.from);
    const person = byId.get(link.to);
    const say = (why) => problems.push(`Assistant link ${link.from} for ${link.to}: ${why}`);
    if (!assistant || assistant.kind !== "bot" || !named(assistant.actor)) {
      say("the assistant must be a position held by a bot.");
      continue;
    }
    if (!person || person.kind !== "human" || !named(person.actor)) {
      say("the represented position must be held by a person.");
      continue;
    }
    const { powers } = link;
    if (!Array.isArray(powers) || !powers.length || new Set(powers).size !== powers.length || powers.some((x) => !POWERS.includes(x))) {
      say(`powers must be a list of ${POWERS.join(", ")}.`);
      continue;
    }
    if (link.positions !== undefined) {
      const fine =
        Array.isArray(link.positions) &&
        link.positions.length &&
        new Set(link.positions).size === link.positions.length &&
        link.positions.every((id) => byId.get(id)?.kind === "human" && byId.get(id).actor === person.actor) &&
        link.positions.includes(link.to);
      if (!fine) {
        say("positions must list positions the same person holds, the linked one included.");
        continue;
      }
    }
    if (!named(link.grantedBy) || !byId.has(link.grantedBy)) {
      say("grantedBy must name a position.");
      continue;
    }
    ok.set(link, true);
  }
  // mail, obligations and personal have one home for each of the person's positions.
  const sound = granted.filter((link) => ok.get(link));
  for (const position of new Set(sound.flatMap((link) => scopeOf(link, byId))))
    for (const power of ONE_HOME) {
      const homes = holders(sound.filter((link) => link.powers.includes(power) && scopeOf(link, byId).includes(position)));
      if (homes.length > 1) problems.push(`Power ${power} for ${position} names ${homes.length} assistants: ${homes.join(", ")}.`);
    }
  for (const link of granted) {
    if (!ok.get(link)) continue;
    if (!grantHolds(link, granted, byId, new Set(), null))
      problems.push(
        `Assistant link ${link.from} for ${link.to}: ${link.grantedBy} may not grant it. Only the person, a person above every position it covers, or a position holding at least these powers for them, may grant, never to itself.`,
      );
  }
  return problems;
}

/** The positions holding a power among `links`, leaving out a grantor whose grant was passed further down. */
function holders(links) {
  const passed = new Set(links.map((link) => link.grantedBy));
  const ids = [...new Set(links.map((link) => link.from))];
  const ends = ids.filter((id) => !passed.has(id));
  return ends.length ? ends : ids;
}

/**
 * Whether `managerId` is a strict ancestor of `positionId` through `parent` links. A chain that loops makes nobody
 * an ancestor (publish refuses such a chart anyway): fail closed.
 */
function isAncestor(managerId, positionId, byId) {
  const seen = new Set([positionId]);
  let found = false;
  for (let id = byId.get(positionId)?.parent; typeof id === "string"; id = byId.get(id)?.parent) {
    if (seen.has(id)) return false;
    seen.add(id);
    if (id === managerId) found = true;
  }
  return found;
}

/** Whether `link`'s grant traces back to the person through links no narrower than it, none granting to itself. */
function grantHolds(link, granted, byId, seen, now) {
  if (seen.has(link)) return false;
  const person = byId.get(link.to)?.actor;
  const receiver = byId.get(link.from);
  const grantor = byId.get(link.grantedBy);
  if (!grantor || !receiver || !named(person)) return false;
  if (grantor.id === receiver.id || (named(grantor.actor) && grantor.actor === receiver.actor)) return false;
  if (grantor.kind === "human" && grantor.actor === person) return true;
  const scope = scopeOf(link, byId);
  if (grantor.kind === "human" && named(grantor.actor) && scope.length && scope.every((id) => isAncestor(grantor.id, id, byId)))
    return true;
  const next = new Set(seen).add(link);
  return granted.some(
    (above) =>
      above !== link &&
      above.from === grantor.id &&
      byId.get(above.to)?.actor === person &&
      (now === null || live(above, now)) &&
      link.powers.every((power) => Array.isArray(above.powers) && above.powers.includes(power)) &&
      scope.every((id) => scopeOf(above, byId).includes(id)) &&
      grantHolds(above, granted, byId, next, now),
  );
}

/**
 * Every live assistant position holding `power` for the person who holds `personPositionId`. A link whose
 * grantor's own link has lapsed lapses with it. For a one-home power, a grantor who passed it on is left out.
 */
export function assistantsWithPower(positions, links, personPositionId, power, now) {
  if (!Array.isArray(positions) || !Array.isArray(links) || !POWERS.includes(power) || !Number.isFinite(now)) return [];
  const byId = new Map(positions.map((p) => [p.id, p]));
  const person = byId.get(personPositionId);
  if (person?.kind !== "human" || !named(person.actor)) return [];
  const granted = links.filter(hasPowers);
  const found = granted.filter((link) => {
    const assistant = byId.get(link.from);
    return (
      assistant?.kind === "bot" &&
      named(assistant.actor) &&
      assistant.actor !== person.actor &&
      byId.get(link.to)?.kind === "human" &&
      byId.get(link.to).actor === person.actor &&
      Array.isArray(link.powers) &&
      link.powers.includes(power) &&
      scopeOf(link, byId).includes(personPositionId) &&
      live(link, now) &&
      grantHolds(link, granted, byId, new Set(), now)
    );
  });
  const ids = ONE_HOME.has(power) ? holders(found) : [...new Set(found.map((link) => link.from))];
  return ids.map((id) => byId.get(id));
}

/**
 * The one live assistant position holding `power` for the person who holds `personPositionId`, or null: null when
 * the position is not a person's, when no link carries the power, or when two would (fail closed).
 */
export function assistantWithPower(positions, links, personPositionId, power, now) {
  const found = assistantsWithPower(positions, links, personPositionId, power, now);
  return found.length === 1 ? found[0] : null;
}

/** How an assistant's act is recorded: "assistant for person, under power". */
export function actingLabel(assistant, person, power) {
  return `${assistant} for ${person}, under ${power}`;
}
