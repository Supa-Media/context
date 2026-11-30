/**
 * The control plane's `/gateway/agent/identity` with `cards: true`, for the stub: whose member card a group chat's turn
 * may read (`apps/convex/functions/lib/texIdentity/cards.ts`, where the real rules are proved). A test or the bench
 * names the people for a token (`homes.set(accessToken, [{ handle, workspaceId }])`); every other token answers null.
 *
 * And with `groups: true`: the group chats the person texting their own Tex is in (`controlPlane.texterGroups`,
 * `lib/texIdentity/groups.ts`), named per 1:1 token (`groups.set(accessToken, [{ key, name, people, lastSeenAt }])`),
 * so a bench 1:1 sees its groups as production's does and its `ask_chat` can name them (`bench/crossWorld.mjs`).
 * Every other token answers null, as the real one does for any client but the 1:1 texting grant.
 *
 * And with `sender: "<phone>"`: whether a text's sender is one of a group chat's people (`controlPlane.chatSender`,
 * `lib/texIdentity/sender.ts`), named per group token (`senders.set(accessToken, [phone, ...])`); every other answer is
 * false. With `expectedWorkspaceId` alone, the grant's own person (`controlPlane.texterIdentity`), named per token
 * (`identities.set(accessToken, { phones, ... })`), when a test names one.
 *
 * And with `chat: true`: who a group chat's turn is from and who is in it, by handle (`controlPlane.chatPeople`,
 * `lib/texIdentity/chatPeople.ts`), named per group token (`chats.set(accessToken, { from, people })`); every other
 * token answers null.
 *
 * Any other identity ask is left to the rest of the stub, as before.
 */

export function createMemberCardRoutes() {
  const homes = new Map();
  const groups = new Map();
  const senders = new Map();
  const identities = new Map();
  const chats = new Map();
  return {
    chats,
    homes,
    groups,
    senders,
    identities,
    async handle(path, body) {
      if (path !== "/gateway/agent/identity") return undefined;
      if (body?.cards === true) return { cards: homes.get(body.accessToken) ?? null };
      if (body?.chat === true) return { chat: chats.get(body.accessToken) ?? null };
      if (body?.groups === true) return { groups: groups.get(body.accessToken) ?? null };
      if (typeof body?.sender === "string") return { sender: (senders.get(body.accessToken) ?? []).includes(body.sender) };
      if (identities.has(body?.accessToken)) return { identity: identities.get(body.accessToken) };
      return undefined;
    },
  };
}
