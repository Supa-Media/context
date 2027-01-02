import { projectTools } from "../../projects/appTools.js";
import { areasApp } from "../../../../../packages/areas/manifest.js";
import { botsApp } from "../../../../../packages/bots/manifest.js";
import { mailApp } from "../../../../../packages/mail/manifest.js";
import { organizationApp } from "../../../../../packages/organization/manifest.js";
import { stoppingSchema } from "../../../../../packages/sdk/stopping.js";
import { meetingsApp } from "../../../../../packages/meetings/manifest.js";
import { listMeetingsSchema, readMeetingSchema } from "../../../../../packages/meetings/server/toolSchemas.js";

// The two tools assistants have had all along. What they do is bound in `actions.js`.
const meetingTools = {
  manifest: meetingsApp,
  bindings: { list: { schema: listMeetingsSchema }, read: { schema: readMeetingSchema } },
};

// Only reviewed, bundled apps. A customer's notes cannot register server code.
export const bundledApps = Object.freeze([
  projectTools,
  meetingTools,
  { manifest: areasApp, bindings: { stopping: { schema: stoppingSchema } } },
  { manifest: organizationApp, bindings: { stopping: { schema: stoppingSchema } } },
  { manifest: botsApp, bindings: { stopping: { schema: stoppingSchema } } },
  { manifest: mailApp, bindings: {} },
]);
