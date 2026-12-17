/** Operator-only fixtures. No public seed endpoint and no production writes. */
import { v } from "convex/values";
import { internalMutation } from "./lib/rowWatch/mutations";
import { isIsolatedPreview } from "./lib/previewDeployment";
import { stagingStorageIsFree } from "./lib/managedStorage";
import { seedPersonaWorkspaces, seedRuleAChat } from "./lib/personaSeed";

export { FIXTURES, PERSONAS } from "./lib/personaSeed";

export const prepare = internalMutation({
  args: { reset: v.optional(v.boolean()), ruleAOnly: v.optional(v.boolean()) },
  handler: async (ctx, { reset, ruleAOnly }) => {
    if (!stagingStorageIsFree() && !isIsolatedPreview()) throw new Error("Staging personas require the isolated staging deployment.");
    const seeded = await seedPersonaWorkspaces(ctx, { reset, only: ruleAOnly ? ["lumio"] : undefined });
    // Here only, never in the preview seed (`functions/seed.ts`): the Rule A QA chat (SUPA-209), a made-up two-access room on Lumio.
    return { ...seeded, ruleAChat: await seedRuleAChat(ctx) };
  },
});
