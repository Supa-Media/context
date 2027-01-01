// Apps whose folders hold routines the workspace object sends to bots on time (`../../workspaceStore/routineClock.js`).
// Asked in order, and Areas answers for any folder nobody else does, so it stays last. `app` is whose switch stops them;
// Organization has none yet.
import { areaRoutineSource } from "../../areas/routineSource.js";
import { positionRoutineSource } from "../../organization/object/positionRoutines.js";
export const routineSources = Object.freeze([
  { source: positionRoutineSource },
  { app: "areas", source: areaRoutineSource },
]);
