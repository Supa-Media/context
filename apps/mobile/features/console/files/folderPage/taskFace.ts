/** The face an owner line is drawn with on a card or in the side panel. */

import type { Face } from "./Glyphs";
import { ownerLabel, type ItemActions, type OwnerChoice } from "./items";
import { botIdentityFor } from "../../faces/botIdentity";
import { projectsLook } from "./projectsLook";

/** A person's initials, an AI helper's robot, or nobody's dashed "?" when there is no owner. */
export function faceFor(actions: { readonly faceOf?: ItemActions["faceOf"]; readonly owners?: Pick<OwnerChoice, "label"> }, owner: string | undefined): Face {
  if (owner === undefined) return { kind: "nobody" };
  // With the redesign on, an owner who is one of the workspace's bots is drawn with its own face (Seyi, 2026-12-03).
  const bot = projectsLook.redesign ? botIdentityFor(owner) : undefined;
  if (bot !== undefined) return { kind: "bot", name: bot.name, src: bot.src };
  return actions.faceOf?.(owner) ?? { kind: "person", name: ownerLabel(actions.owners, owner) };
}
