/**
 * What a workspace object says of its notes and people, for an app in it (`objectHost.js`): `props(path)`, a note's front
 * matter, and `people`, who a name reaches and which bot goes through a person's asks. Bound here, so an app holds neither
 * the reader of every note's facts nor the rules of whose bot may answer for whom (`workspaceStore/principals.js`).
 *
 * Names of people are `@handle`, names of bots what their mail is addressed to. Each answers null for nobody.
 */

import { delegateOf, propsOf } from "../workspaceStore/commentReach.js";
import { personNamed } from "../workspaceStore/personNamed.js";
import { positionHolderBot } from "../workspaceStore/positionRoutines.js";
import { deadLetterOwnerOf, delegateOfPrincipal, principalOf, texAssists } from "../workspaceStore/principals.js";

/**
 * @param {{facts: any, rows?: any, bots?: () => any, areasRoot?: () => string | null, seatActor?: (note: string) => string | null}} from
 */
export function objectPeople({ facts, rows = null, bots = () => null, areasRoot = () => null, seatActor = () => null }) {
  const props = (path) => propsOf(facts, path);
  const over = (cards) => ({
    /** The person written as `name`: their handle, or the `name:` or `aka:` of their card. */
    named: (name) => personNamed({ facts, rows, areasRoot: cards.areasRoot }, name),
    /** The person a bot belongs to, or the person `name` is. */
    behind: (name) => principalOf(cards.bots(), name, { facts, areasRoot: cards.areasRoot }),
    /** The person's own bot, as their card names it. Null where their assistant is Tex. */
    botOf: (person) => delegateOfPrincipal({ bots: cards.bots(), facts, areasRoot: cards.areasRoot }, person),
    /** As `botOf`, but `tex` where their assistant is Tex. */
    assistantOf: (person) => (texAssists({ bots: cards.bots(), facts, areasRoot: cards.areasRoot }, person) ? "tex" : delegateOf(cards.bots(), facts, cards.areasRoot, person)),
    /** The bot that gets what the person's bots left unanswered, else their own bot. */
    standInOf: (person) => deadLetterOwnerOf({ bots: cards.bots(), facts, areasRoot: cards.areasRoot }, person),
    /** The bot in the seat that the position's note at `path` describes. `said`: its front matter, where it is already read. */
    seatedAt: (path, said = props(path)) => positionHolderBot(JSON.stringify({ properties: said }), () => seatActor(path)),
  });
  return Object.freeze({
    props,
    people: Object.freeze({
      ...over({ bots, areasRoot }),
      /** The same, over the bots and the areas folder as they are now: finding that folder reads every folder, so once a list. */
      once() {
        const root = areasRoot();
        const now = bots();
        return Object.freeze(over({ bots: () => now, areasRoot: () => root }));
      },
    }),
  });
}
