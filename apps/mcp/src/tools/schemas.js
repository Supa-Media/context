/**
 * Every tool's advertised name, description and input schema.
 *
 * Moved verbatim out of `src/index.js`, then split by tool family under
 * `schemas/`. `baseToolDefinitions` concatenates the families in the order
 * the single literal had, so the list — and `tools/list`, which is built from
 * it — is unchanged, element for element. Each family is a function, as the
 * whole list was, so every call still builds fresh objects.
 */

import { projectAuthorityDefinition } from "./schemas/projectAuthority.js";
import { coreToolDefinitions } from "./schemas/core.js";
import { communicationsToolDefinitions } from "./schemas/communications.js";
import { noteWriteToolDefinitions } from "./schemas/notes.js";
import { pluginToolDefinitions } from "./schemas/plugins.js";
import { searchAndMoveToolDefinitions } from "./schemas/moves.js";
import { saveAndLinkToolDefinitions } from "./schemas/links.js";
import { formToolDefinitions } from "./schemas/forms.js";
import { activityToolDefinitions } from "./schemas/activity.js";
import { routingToolDefinitions } from "./schemas/routing.js";
import { featureFlagsToolDefinitions } from "./schemas/featureFlags.js";
import { feedbackToolDefinitions } from "./schemas/feedback.js";
import { vaultToolDefinitions } from "./schemas/vault.js";
import { emailToolDefinitions } from "./schemas/email.js";
import { textsToolDefinitions } from "./schemas/texts.js";
import { calendarToolDefinitions } from "./schemas/calendarWrite.js";
import { googleChatToolDefinitions } from "./schemas/googleChat.js";
import { forwardRuleToolDefinitions } from "./schemas/forwardRule.js";
import { workspaceToolDefinitions } from "./schemas/workspaces.js";
import { connectorToolDefinitions } from "./schemas/connectors.js";
import { dreamToolDefinitions } from "./schemas/dreams.js";
import { runModelToolDefinitions } from "./schemas/runModel.js";
import { texLineToolDefinitions } from "./schemas/texLine.js";
import { fillDatesToolDefinitions } from "./schemas/fillDates.js";
import { projectIdsToolDefinitions } from "./schemas/projectIds.js";
import { mailArchiveToolDefinitions } from "./schemas/mailArchive.js";
import { convertPagesToolDefinitions } from "./schemas/convertPages.js";
import { asksToolDefinitions } from "./schemas/asks.js";
import { mailPinsToolDefinitions } from "./schemas/mailPins.js";
import { dataSyncToolDefinitions } from "./schemas/dataSync.js";
import { usagePoolsToolDefinitions } from "./schemas/usagePools.js";
import { areaToolDefinitions } from "./schemas/areas.js";
import { deviceToolDefinitions } from "./schemas/devices.js";
import { attentionToolDefinitions } from "./schemas/attention.js";
import { v2ToolDefinitions } from "./v2/schemas.js";
import { texDevToolDefinitions } from "./schemas/texDev.js";

export function baseToolDefinitions() {
  return [
    ...coreToolDefinitions(),
    ...communicationsToolDefinitions(),
    ...noteWriteToolDefinitions(),
    ...pluginToolDefinitions(),
    ...searchAndMoveToolDefinitions(),
    ...saveAndLinkToolDefinitions(),
    ...formToolDefinitions(),
    ...activityToolDefinitions(),
    ...routingToolDefinitions(),
    ...feedbackToolDefinitions(),
    ...featureFlagsToolDefinitions(),
    ...vaultToolDefinitions(),
    ...emailToolDefinitions(),
    ...textsToolDefinitions(),
    ...calendarToolDefinitions(),
    ...googleChatToolDefinitions(),
    ...forwardRuleToolDefinitions(),
    ...workspaceToolDefinitions(),
    ...connectorToolDefinitions(),
    ...dreamToolDefinitions(),
    ...runModelToolDefinitions(),
    ...texDevToolDefinitions(),
    ...fillDatesToolDefinitions(),
    ...projectIdsToolDefinitions(),
    projectAuthorityDefinition,
    ...mailArchiveToolDefinitions(),
    ...convertPagesToolDefinitions(),
    ...asksToolDefinitions(),
    ...mailPinsToolDefinitions(),
    ...dataSyncToolDefinitions(),
    ...usagePoolsToolDefinitions(),
    ...areaToolDefinitions(),
    ...deviceToolDefinitions(),
    ...texLineToolDefinitions(),
    ...attentionToolDefinitions(),
    ...v2ToolDefinitions(),
  ];
}
