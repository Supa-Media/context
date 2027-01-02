import { areasStopping } from "../../areas/stopping.js";
import { botsStopping } from "../../botRunner/stopping.js";
import { organizationStopping } from "../../organization/stopping.js";
import { projectHandlers } from "../../projects/handlers.js";
import { seatCheckHost } from "../../projects/actions/seatCheck.js";
import { toolListMeetings, toolReadMeeting } from "../../tools/meetings.js";
import { toolError } from "../../tools/results.js";
import { readSeatCheck, seatCheck } from "../../../../../packages/projects/seatCheck.js";
import { unreached } from "../../../../../packages/projects/unreached.js";

const check = async (context) => {
  const { error, fields } = readSeatCheck(context.args.seat_check);
  return error ? toolError(error) : seatCheck(fields, seatCheckHost(context));
};

export const actionBindings = {
  projects: {
    ...projectHandlers,
    check,
    // The object lists only sheets this session may open, as it does for orient's health answer.
    unreached: ({ store, args }) => unreached(args, async () => (await store.objectBots?.lifecycleUnknown?.()) ?? null),
  },
  areas: { stopping: areasStopping },
  organization: { stopping: organizationStopping },
  bots: { stopping: botsStopping },
  meetings: {
    list: ({ store, scope, rules, overrides, args }) => toolListMeetings(store, scope, rules, overrides, args),
    read: ({ store, scope, rules, overrides, args }) => toolReadMeeting(store, scope, rules, overrides, args),
  },
};
