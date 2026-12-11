import { createTransport, ControlPlaneError, controlPlaneErrorCode, sha256Hex, isLoopbackHost } from "./client.js";
import { createSessionMethods } from "./session.js";
import { createGrantMethods } from "./grants.js";
import { createReportingMethods } from "./reporting.js";
import { createUsageExportMethods } from "./usageExport.js";
import { createJobMethods } from "./jobs.js";
import { createLinkMethods } from "./links.js";
import { createFeedbackMethods } from "./feedback.js";
import { createSiteMethods } from "./site.js";
import { createRenderPassMethods } from "./renderPass.js";
import { createVaultMethods } from "./vault.js";
import { createConnectionMethods } from "./connections.js";
import { createTreeMethods } from "./tree.js";
import { createNoteIdMethods } from "./noteIds.js";
import { createPrivacyMethods } from "./privacy.js";
import { createMailMethods } from "./mail.js";
import { createEmailMethods } from "./email.js";
import { createCalendarMethods } from "./calendar.js";
import { createGoogleChatMethods } from "./googleChat.js";
import { createWorkspaceMethods } from "./workspaces.js";
import { createDreamMethods } from "./dreams.js";
import { createAttentionMethods } from "./attention.js";
import { createMailHealthMethods } from "./mailHealth.js";
import { createAccessProfileMethods } from "./accessProfiles.js";
import { createAccessMirrorMethods } from "./accessMirror.js";
import { createRowsMirrorMethods } from "./rowsMirror.js";
import { createBotMailMethods } from "./botMail.js";
import { createBotRunMethods } from "./botRuns.js";
import { createCommentEmailMethods } from "./commentEmail.js";
import { createIdentityMethods } from "./identity.js";
import { createGrantReaderMethods } from "./grantReader.js";
import { createTranscriptionMethods } from "./transcription.js";
import { createTexCommandMethods } from "./texCommands.js";
import { createTexPageMethods } from "./texPage.js";
import { createTexDevMethods } from "./texDev.js";
import { createTexChatHomeMethods } from "./texChatHome.js";
import { createTexMachineMethods } from "./texMachines.js";
import { createTimeZoneMethods } from "./timeZone.js";
import { createGroupHoldMethods } from "./groupHolds.js";
import { createGmailPushMethods } from "./gmailPush.js";

export { ControlPlaneError, controlPlaneErrorCode, sha256Hex, isLoopbackHost };

/**
 * A typed client for the contract documented at the top of `../controlPlane.js`.
 *
 * Constructed per request. It holds the gateway secret in memory for the life
 * of one call and nothing else — no connection pool, no memo, no module-level
 * state that a reused isolate could carry into the next tenant's request.
 */
export function createControlPlane(env, options = {}) {
  const fetchImpl = options.fetchImpl || ((...args) => globalThis.fetch(...args));
  const { post, required } = createTransport(env, fetchImpl);

  return {
    ...createSessionMethods({ post, required, env, sessionObjects: options.sessionObjects }),
    ...createGrantMethods({ post, required }),
    ...createGrantReaderMethods({ post }),
    ...createReportingMethods({ post, required }),
    ...createUsageExportMethods({ post }),
    ...createJobMethods({ post, required }),
    ...createLinkMethods({ post, required }),
    ...createFeedbackMethods({ post }),
    ...createSiteMethods({ post, required }),
    ...createRenderPassMethods({ post, required }),
    ...createVaultMethods({ post, required }),
    ...createConnectionMethods({ post }),
    ...createBotMailMethods({ post }),
    ...createBotRunMethods({ post }),
    ...createCommentEmailMethods({ post }),
    ...createTreeMethods({ post }),
    ...createNoteIdMethods({ post, required }),
    ...createPrivacyMethods({ post }),
    ...createMailMethods({ post }),
    ...createEmailMethods({ post }),
    ...createGmailPushMethods({ post }),
    ...createCalendarMethods({ post }),
    ...createGoogleChatMethods({ post }),
    ...createWorkspaceMethods({ post, required }),
    ...createDreamMethods({ post }),
    ...createAttentionMethods({ post }),
    ...createMailHealthMethods({ post }),
    ...createAccessProfileMethods({ post }),
    ...createAccessMirrorMethods({ post }),
    ...createRowsMirrorMethods({ post }),
    ...createIdentityMethods({ post }),
    ...createTranscriptionMethods({ post }),
    ...createTexCommandMethods({ post }),
    ...createTexPageMethods({ post }),
    ...createTexDevMethods({ post }),
    ...createTexChatHomeMethods({ post }),
    ...createTexMachineMethods({ post }),
    ...createTimeZoneMethods({ post }),
    ...createGroupHoldMethods({ post }),
  };
}
