/**
 * `agent_proposals` — an agent's own proposals (`fieldProposals.js`): read them (`fetch "proposals:"`) or take one
 * back (`write` action `withdraw`, args { id }). There is no approve here and never will be: approving is a step only
 * a person takes, in the app (`http/proposals.js`), and the contract's capability list says so.
 *
 * An agent sees only the proposals its own grant made, never another agent's or a person's view of the queue.
 */

import { toolError, toolText } from "../tools/results.js";
import { listProposals, shownProposal, withdrawProposal } from "./fieldProposals.js";

const shownValue = (value) => (value === null ? "(none)" : Array.isArray(value) ? value.join(", ") : value);
const day = (ms) => new Date(ms).toISOString().slice(0, 10);

function line(record) {
  const shown = shownProposal(record);
  const answer =
    shown.state === "pending"
      ? `waiting for a person until ${day(shown.expires_at)}`
      : shown.state === "declined"
        ? `declined${shown.reason ? `: ${shown.reason}` : ""}`
        : shown.state;
  return `- ${shown.id} · ${shown.path} · ${shown.field} ${shownValue(shown.value)} (was ${shownValue(shown.from)}) · ${answer}`;
}

export async function toolAgentProposals(store, args = {}) {
  if (args.withdraw !== undefined) {
    const gone = await withdrawProposal(store, String(args.withdraw), { actor: store.actor });
    if (gone.ok) return toolText(`withdrawn: ${gone.record.id} (${gone.record.field} on ${gone.record.path}); the note is unchanged`);
    if (gone.why === "settled") return toolError(`a person already answered ${gone.record.id}: it was ${gone.record.state}`);
    if (gone.why === "conflict") return toolError("that proposal changed while it was being withdrawn: read your proposals again");
    return toolError('no proposal of yours has that id: read yours with fetch "proposals:"');
  }
  const mine = await listProposals(store, { proposer: store.actor });
  if (mine.length === 0) return toolText("You have no proposals here. A change you make to a project's rank, owner, status or area waits here for a person when the workspace holds them.");
  return toolText(
    `Your proposals, newest first (a person approves or declines each on the project's row in the Context app; take one back with write action withdraw, args { id }):\n${mine.map(line).join("\n")}`,
  );
}
