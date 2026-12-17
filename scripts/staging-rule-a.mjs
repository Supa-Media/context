/**
 * The four Rule A checks (SUPA-209, `docs/decisions/texting-assistant/group-rule-a.md`) on staging's Rule A QA chat.
 *
 * The room is what staging's control plane computed for the chat (`stagingPersonas:prepare`, `seedRuleAChat`); the
 * decisions are the gateway's own code (`sessionFromPayload`, `canSee`, `viewOnlyRefusal`, `withAskerCanOpen`), run here on
 * Lumio's two fixture notes at the access `staging-personas.mjs` gives them. Prints pass or fail per check and ids only:
 * no number, address, token or note text.
 */
import { sessionFromPayload } from '../apps/mcp/src/session.js';
import { canSee } from '../apps/mcp/src/privacy/engine.js';
import { viewOnlyRefusal, withAskerCanOpen, VIEW_ONLY } from '../apps/mcp/src/tools/roomRefusal.js';
import { withPrivacyAuthority } from '../apps/mcp/src/store/privacyAuthority.js';

const SHARED = '1-projects/pulse-launch/roadmap.md';
const UNSHARED = '2-areas/leadership/private-plan.md';
// As `staging-personas.mjs` sets them on Lumio: `/leadership/` private, everything else team.
const RULES = [{ prefix: '2-areas/leadership', vis: 'private' }, { prefix: '1-projects', vis: 'team' }];
const STORE_RULES = { etag: 'staging-rule-a', accessVersion: 1, folders: RULES.map(({ prefix, vis }) => ({ prefix, visibility: vis })), notes: [] };
const NOT_FOUND = { isError: true, content: [{ type: 'text', text: 'not found' }] };

function storeOf(paths) {
  const files = new Set(paths);
  return withPrivacyAuthority({
    async get(key) { return files.has(key) ? { etag: `e-${key}`, text: async () => '', size: 0 } : null; },
    async head(key) { return files.has(key) ? { etag: `e-${key}`, size: 0 } : null; },
    async list() { return { objects: [...files].map((key) => ({ key, size: 0, etag: `e-${key}` })), truncated: false }; },
  }, { rules: STORE_RULES });
}

/** A group grant's session for `asker` over its room row, as the gateway builds it. */
function sessionFor(row, asker) {
  const { workspaceId, slug, role, people, roomRoles, askerRole } = row;
  return sessionFromPayload({
    grantId: 'staging-rule-a-check', clientId: 'context_texts_group', actorUserId: asker,
    scopes: ['context:read', 'context:write'], defaultWorkspaceId: workspaceId,
    workspaces: [{ workspaceId, slug, role, kind: 'shared', grantedNames: [], ...(people ? { people } : {}), ...(roomRoles ? { roomRoles } : {}), ...(askerRole ? { askerRole } : {}) }],
  }, null, 'staging-rule-a-check-token');
}

/** Runs the four checks; returns `{ results, failed }`, each result `{ check, pass, detail }`. */
export async function ruleAChecks({ covered, rooms, users }) {
  const results = [];
  const record = (check, pass, detail) => results.push({ check, pass: Boolean(pass), detail });
  const lumio = (asker) => rooms[asker].find((row) => row.slug === 'lumio');
  const beta = lumio('beta'), gamma = lumio('gamma'), alpha = lumio('alphaJoins');
  if (!beta || !gamma || !alpha) {
    record('room', false, 'the chat does not reach lumio for every asker');
    return { results, failed: true };
  }
  const sessions = { beta: sessionFor(beta, users.beta), gamma: sessionFor(gamma, users.gamma), alpha: sessionFor(alpha, users.alpha) };
  const sees = (session, path) => canSee(path, session.scope, RULES, new Map(), session.grantedGroups);
  // 1. The shared note opens to the room.
  record('1 shared note opens', sees(sessions.beta, SHARED) && sees(sessions.gamma, SHARED), `scope ${sessions.beta.scope}`);
  // 2. The unshared note is hidden from the room, and askerCanOpen only for an asker who alone could open it.
  const store = storeOf([SHARED, UNSHARED]);
  const marked = {};
  for (const [who, session] of Object.entries(sessions)) {
    const answer = await withAskerCanOpen(NOT_FOUND, { path: UNSHARED }, { target: session, targetStore: store });
    marked[who] = { hidden: !sees(session, UNSHARED), askerCanOpen: answer.askerCanOpen === true, named: /private-plan|leadership/.test(JSON.stringify(answer.content)) };
  }
  record('2 unshared note hidden; askerCanOpen only for its owner',
    Object.values(marked).every((m) => m.hidden && !m.named) && marked.alpha.askerCanOpen && !marked.beta.askerCanOpen && !marked.gamma.askerCanOpen,
    JSON.stringify(marked));
  // 3. Gamma's write is refused view_only in Tex's words, never "unauthorized"; Beta's is not refused.
  const refused = viewOnlyRefusal(sessions.gamma);
  const words = (refused?.content || []).map((part) => part.text).join('\n');
  record('3 view-only write refused as view_only',
    refused?.refusal === VIEW_ONLY && /You can view it but not edit it/.test(words) && !/unauthori[sz]ed|permission denied/i.test(words) && viewOnlyRefusal(sessions.beta) === null,
    `refusal ${refused?.refusal ?? 'none'}`);
  // 4. roomRoles and askerRole present exactly when the flag covers lumio.
  const carried = [beta, gamma].every((row) => Array.isArray(row.roomRoles) && row.roomRoles.length === 2 && typeof row.askerRole === 'string');
  record('4 roomRoles/askerRole only with the flag on', covered === true && carried && sessions.gamma.workspaces[0].askerRole === 'member',
    `flag ${covered ? 'on' : 'off'}, carried ${carried}`);
  return { results, failed: results.some((r) => !r.pass) };
}
