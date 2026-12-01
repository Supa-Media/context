import { defineSchema } from "convex/server";
import { supaAuthTables } from "@supa-media/convex/schema";
import { workspaceTables } from "./functions/lib/schema/workspaces";
import { collaborationFilingTables } from "./functions/lib/schema/collaborationFiling";
import { treeParentsTables } from "./functions/lib/schema/treeParents";
import { treeFlipsTables } from "./functions/lib/schema/treeFlips";
import { linkRepairTables } from "./functions/lib/schema/linkRepairs";
import { obsidianPluginTables } from "./functions/lib/schema/obsidianPlugins";
import { membershipTables } from "./functions/lib/schema/membership";
import { shareTables } from "./functions/lib/schema/shares";
import { storageTables } from "./functions/lib/schema/storage";
import { credentialTables } from "./functions/lib/schema/credentials";
import { googleTables } from "./functions/lib/schema/google";
import { provisioningTables } from "./functions/lib/schema/provisioning";
import { ingestionTables } from "./functions/lib/schema/ingestion";
import { jobTables } from "./functions/lib/schema/jobs";
import { rateLimitTables } from "./functions/lib/schema/rateLimits";
import { phoneCodeTables } from "./functions/lib/schema/phoneCodes";
import { issuedSignInCodeTables } from "./functions/lib/schema/issuedSignInCodes";
import { reviewerPasswordTables } from "./functions/lib/schema/reviewerPasswords";
import { textSignInTables } from "./functions/lib/schema/textSignIn";
import { oauthTables } from "./functions/lib/schema/oauth";
import { platformTables } from "./functions/lib/schema/platform";
import { billingTables } from "./functions/lib/schema/billing";
import { domainTables } from "./functions/lib/schema/domains";
import { jevTables } from "./functions/lib/schema/jev";
import { faceTables } from "./functions/lib/schema/faces";
import { waitlistTables } from "./functions/lib/schema/waitlist";
import { managedEncryptionTables } from "./functions/lib/schema/managedEncryption";
import { managedErasureTables } from "./functions/lib/schema/managedErasure";
import { referralTables } from "./functions/lib/schema/referrals";
import { devlogTables } from "./functions/lib/schema/devlog";
import { sharedInboxTables } from "./functions/lib/schema/sharedInbox";
import { telemetryTables } from "./functions/lib/schema/telemetry";
import { appearanceTables } from "./functions/lib/schema/appearance";
import { mapLookTables } from "./functions/lib/schema/mapLook";
import { phoneCheckSkipTables } from "./functions/lib/schema/phoneCheckSkips";
import { texStyleTables } from "./functions/lib/schema/texStyle";
import { meetingJoinTables } from "./functions/lib/schema/meetingJoin";
import { renderPassTables } from "./functions/lib/schema/renderPasses";
import { sheetSourceTables } from "./functions/lib/schema/sheetSources";
import { transcriptionConsentTables } from "./functions/lib/schema/transcriptionConsent";
import { spellingTables } from "./functions/lib/schema/spelling";
import { browserProfileTables } from "./functions/lib/schema/browserProfiles";
import { browserHandbackTables } from "./functions/lib/schema/browserHandbacks";
import { messageTables } from "./functions/lib/schema/messages";
import { placeTables } from "./functions/lib/schema/places";
import { feedbackTables } from "./functions/lib/schema/feedback";
import { textLinkTables } from "./functions/lib/schema/textLinks";
import { textGroupTables } from "./functions/lib/schema/textGroups";
import { guestPassTables } from "./functions/lib/schema/guestPasses";
import { vaultTables } from "./functions/lib/schema/vault";
import { connectionTables } from "./functions/lib/schema/connections";
import { botHookTables } from "./functions/lib/schema/botHooks";
import { botHelperTables } from "./functions/lib/schema/botHelpers";
import { signInEmailTables } from "./functions/lib/schema/signInEmails";
import { emailProofTables } from "./functions/lib/schema/emailProof";
import { staffSecondFactorTables } from "./functions/lib/schema/staffSecondFactor";
import { workspaceDomainTables } from "./functions/lib/schema/workspaceDomains";
import { archivedAccountTables } from "./functions/lib/schema/archivedAccounts";
import { agentTurnTables } from "./functions/lib/schema/agentTurns";
import { usagePeopleTables } from "./functions/lib/schema/usagePeople";
import { signupChannelTables } from "./functions/lib/schema/signupChannels";
import { texOnboardingTables } from "./functions/lib/schema/texOnboarding";
import { appVitalsTables } from "./functions/lib/schema/appVitals";
import { mcpToolFailureTables } from "./functions/lib/schema/mcpToolFailures";
import { searchTimingTables } from "./functions/lib/schema/searchTimings";
import { trashTables } from "./functions/lib/schema/trash";
import { oldCopiesTables } from "./functions/lib/schema/oldCopies";
import { meaningTables } from "./functions/lib/schema/meaning";
import { noteMailTables } from "./functions/lib/schema/noteMail";
import { routineTables } from "./functions/lib/schema/routines";
import { dreamTables } from "./functions/lib/schema/dreams";
import { heartbeatTables } from "./functions/lib/schema/heartbeats";
import { texCheckInTables } from "./functions/lib/schema/texCheckIns";
import { housekeepingTables } from "./functions/lib/schema/housekeeping";
import { nodeTables } from "./functions/lib/schema/nodes";
import { nodeAccessTables } from "./functions/lib/schema/nodeAccess";
import { smallDataTables } from "./functions/lib/schema/smallData";
import { blockTables } from "./functions/lib/schema/blocks";
import { contentReportTables } from "./functions/lib/schema/contentReports";
import { workspaceObjectTables } from "./functions/lib/schema/workspaceObjects";
import { workspaceObjectOutboxTables } from "./functions/lib/schema/workspaceObjectOutbox";
import { accessObjectOutboxTables } from "./functions/lib/schema/accessObjectOutbox";
import { texMachineTables } from "./functions/lib/schema/texMachines";
import { storageMoveTables } from "./functions/lib/schema/storageMoves";

/**
 * Control-plane schema for Context.
 *
 * METADATA ONLY — which, since the owner's decision of 2026-10-12, includes
 * each workspace's file tree (names, versions) and privacy rules
 * (`lib/schema/nodes.ts`), and since 2026-10-13 each note's links and the
 * front matter, heading and first paragraph a List shows, as derivatives
 * rebuilt from the bucket (`lib/nodes/facts.ts`), and since 2026-10-14 its folder
 * icons, emoji names and forwarding ledger (`lib/schema/smallData.ts`). Note bodies live exclusively in the customer's own bucket
 * (see CLAUDE.md, "The customer owns the content, and can always leave with it"). Nothing in this file may
 * ever hold Markdown, note bodies, attachment bytes, or a second copy of
 * anyone's context. If a future table looks like it wants to cache note text,
 * that is the wrong table.
 *
 * ## Why not `supaTenantTables({ tenantName: "workspace" })`
 *
 * The framework's generic tenant tables give `workspaces` + `userWorkspaces`
 * with `slug: v.optional(v.string())`, `role: v.optional(v.string())`, and a
 * `workspaceId: v.string()` foreign key (the helper cannot emit `v.id()` for a
 * table name it only knows at runtime). Context needs the opposite of all
 * three: the slug is *required* and globally unique because it is how a
 * context is addressed (`@name/1-projects/foo.md`), the role is *required*
 * because write access is never implied, and the foreign keys must be real
 * `v.id()` references so a mis-scoped read is a type error rather than a
 * runtime surprise. Those are security properties, not cosmetics, so the
 * tables are declared explicitly here. `supaAuthTables` is still the framework
 * base — only the tenant half diverges. If the framework later grows a tenant
 * helper that can express required slugs and typed ids, this should move back
 * upstream.
 *
 * Each table is declared, with its reasoning, in the domain module under
 * `functions/lib/schema/` that owns it, and spread here in declaration order.
 */
const schema = defineSchema({
  ...supaAuthTables,
  ...workspaceTables,
  ...obsidianPluginTables,
  ...membershipTables,
  ...shareTables,
  ...storageTables,
  ...credentialTables,
  ...googleTables,
  ...provisioningTables,
  ...ingestionTables,
  ...jobTables,
  ...rateLimitTables,
  ...phoneCodeTables,
  ...issuedSignInCodeTables,
  ...reviewerPasswordTables,
  ...textSignInTables,
  ...oauthTables,
  ...platformTables,
  ...billingTables,
  ...domainTables,
  ...jevTables,
  ...faceTables,
  ...waitlistTables,
  ...managedEncryptionTables,
  ...managedErasureTables,
  ...referralTables,
  ...devlogTables,
  ...sharedInboxTables,
  ...telemetryTables,
  ...appearanceTables,
  ...mapLookTables,
  ...phoneCheckSkipTables,
  ...texStyleTables,
  ...meetingJoinTables,
  ...renderPassTables,
  ...sheetSourceTables,
  ...transcriptionConsentTables,
  ...spellingTables,
  ...browserProfileTables,
  ...browserHandbackTables,
  ...messageTables,
  ...placeTables,
  ...feedbackTables,
  ...textLinkTables,
  ...textGroupTables,
  ...guestPassTables,
  ...vaultTables,
  ...connectionTables,
  ...botHookTables,
  ...botHelperTables,
  ...signInEmailTables,
  ...emailProofTables,
  ...staffSecondFactorTables,
  ...workspaceDomainTables,
  ...archivedAccountTables,
  ...agentTurnTables,
  ...usagePeopleTables,
  ...signupChannelTables,
  ...texOnboardingTables,
  ...appVitalsTables,
  ...mcpToolFailureTables,
  ...searchTimingTables,
  ...trashTables,
  ...collaborationFilingTables,
  ...treeParentsTables,
  ...treeFlipsTables,
  ...linkRepairTables,
  ...oldCopiesTables,
  ...meaningTables,
  ...routineTables,
  ...dreamTables,
  ...heartbeatTables,
  ...texCheckInTables,
  ...housekeepingTables,
  ...nodeTables,
  ...nodeAccessTables,
  ...workspaceObjectOutboxTables,
  ...accessObjectOutboxTables,
  ...smallDataTables,
  ...noteMailTables,
  ...blockTables,
  ...contentReportTables,
  ...workspaceObjectTables,
  ...texMachineTables,
  ...storageMoveTables,
});

export default schema;
