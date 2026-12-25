/** Read a current member's group history from a 1:1 Tex turn, through the room's existing seal. */
import { TEXTS_CLIENT_ID } from "../../../../packages/shared/src/texContract/texClients.cjs";
import { ledgerFor } from "../texStore/wire.js";
import { sealedLedger } from "../texStore/sealedLedger.js";
import { toolError } from "./results.js";

const KEY = /^[0-9a-f]{64}$/;
const refused = () => toolError("This group history is unavailable.");
export async function texGroupLedgerAction(args, session, door = {}) {
  if (args?.op !== "read" || typeof args.chat !== "string" || !KEY.test(args.chat) ||
      (args.options !== undefined && (args.options === null || typeof args.options !== "object" || Array.isArray(args.options)))) return refused();
  if (session?.actorClientId !== TEXTS_CLIENT_ID || typeof session.accessToken !== "string" ||
      typeof door.controlPlane?.texterGroups !== "function") return refused();
  const open = typeof door.ledgerOf === "function" ? door.ledgerOf : door.env ? (owner) => ledgerFor(door.env, owner) : null;
  if (open === null) return refused();
  try {
    const groups = await door.controlPlane.texterGroups(session.accessToken, session.workspaceId);
    if (!Array.isArray(groups) || !groups.some((group) => group?.key === args.chat)) return refused();
    const ledger = sealedLedger(open({ chat: args.chat }));
    if (typeof ledger?.read !== "function") return refused();
    const value = await ledger.read(args.chat, args.options);
    const data = { value };
    return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data };
  } catch {
    return refused();
  }
}
