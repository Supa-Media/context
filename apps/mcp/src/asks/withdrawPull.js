import { environmentOf } from "../botRunner/environment.js";
import { pullState } from "../botRunner/pullState.js";
import { ownBotCard } from "../botRunner/texBotCard.js";
import { readNoteForGateway } from "../tools/dispatch.js";

// A short repository name has to resolve uniquely within this bot's environment.
// Approval requests after the PR closed may be for a follow-up or a rollback.
export async function closedPulls({ pulls, at }, repos, read) {
  if (!Array.isArray(repos) || !pulls?.length || pulls.length > 5) return null;
  const names = [];
  for (const pull of pulls) {
    const [repo, number] = pull.toLowerCase().split("#");
    const matches = repos.filter(name => typeof name === "string" && [name.toLowerCase(), name.toLowerCase().split("/")[1]].includes(repo));
    if (matches.length !== 1) return null;
    const name = matches[0] + "#" + number;
    const state = await read(name);
    if (!(Number.isFinite(state?.closedAt) && state.closedAt > at)) return null;
    names.push(pull);
  }
  return names.join(", ");
}

export function pullReader(store, session, bot) {
  const env = store.env;
  let repos;
  const seen = new Map();
  const load = async () => {
    const { card } = await ownBotCard(store, session, bot);
    if (!card) return [];
    const { environment } = await environmentOf(card, { store, session, env, readNote: readNoteForGateway });
    return environment?.repos ?? [];
  };
  return async (request) => {
    repos ??= await load().catch(() => []);
    return closedPulls(request, repos, async pull => {
      if (!seen.has(pull) && seen.size < 10) {
        seen.set(pull, await pullState(env, { workspaceId: session.workspaceId, pull, repos, closureOnly: true }).catch(() => null));
      }
      return seen.get(pull);
    });
  };
}
