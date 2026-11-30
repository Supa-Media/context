import { v } from "convex/values";
import { internalQuery } from "../_generated/server";
import { texterIdentityHandler } from "./lib/texIdentity/identity";
import { texterGroupsHandler } from "./lib/texIdentity/groups";
import { memberCardsHandler } from "./lib/texIdentity/cards";
import { workspaceHoldersHandler } from "./lib/texIdentity/holders";
import { chatSenderHandler } from "./lib/texIdentity/sender";
import { chatPeopleHandler } from "./lib/texIdentity/chatPeople";

/** Who is texting Tex, for the gateway (`lib/texIdentity/identity.ts`). */
const identityValidator = v.union(
  v.null(),
  v.object({
    name: v.union(v.string(), v.null()),
    handle: v.string(),
    phones: v.array(v.string()),
    emails: v.array(v.string()),
    google: v.array(v.object({ address: v.string(), products: v.array(v.string()) })),
  }),
);

export const forGateway = internalQuery({
  args: { hashedAccessToken: v.string(), expectedWorkspaceId: v.string() },
  returns: identityValidator,
  handler: texterIdentityHandler,
});

/** The group chats the grant's own person is in, for their 1:1 Tex (`lib/texIdentity/groups.ts`). */
export const groupsForGateway = internalQuery({
  args: { hashedAccessToken: v.string(), expectedWorkspaceId: v.string() },
  returns: v.union(v.null(), v.array(v.object({ key: v.string(), name: v.string(), named: v.boolean(), people: v.array(v.string()), lastSeenAt: v.number() }))),
  handler: texterGroupsHandler,
});

/** Whose member card a group chat's turn may read: the people its tag was minted for (`lib/texIdentity/cards.ts`). */
export const cardsForGateway = internalQuery({
  args: { hashedAccessToken: v.string() },
  returns: v.union(v.null(), v.array(v.object({ handle: v.string(), workspaceId: v.string() }))),
  handler: memberCardsHandler,
});

/** Who in a group chat is a member of the shared workspace it named, by handle (`lib/texIdentity/holders.ts`). */
export const holdersForGateway = internalQuery({
  args: { hashedAccessToken: v.string(), workspace: v.string() },
  returns: v.union(v.null(), v.object({ slug: v.union(v.string(), v.null()), holders: v.array(v.string()) })),
  handler: workspaceHoldersHandler,
});

/** Whether a text's sender is one of a group chat's people, for the words its turn keeps (`lib/texIdentity/sender.ts`). */
export const senderForGateway = internalQuery({
  args: { hashedAccessToken: v.string(), phone: v.string() },
  returns: v.boolean(),
  handler: chatSenderHandler,
});

/** Who a group chat's turn is from and who is in it, by handle, for its marks over Tex's door (`lib/texIdentity/chatPeople.ts`). */
export const chatPeopleForGateway = internalQuery({
  args: { hashedAccessToken: v.string() },
  returns: v.union(v.null(), v.object({ from: v.string(), people: v.array(v.string()) })),
  handler: chatPeopleHandler,
});
