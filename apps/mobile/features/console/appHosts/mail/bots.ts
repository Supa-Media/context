import type { NeedsMore, Nothing } from "../needsMore";
export { AREAS } from "../../files/folderPage/areasHere";
export { agoWords, askToAddBot, botHealth, botLookups, BotLookupsScope, botsOf, cardPresence, conversationsOf, environmentFolderOf, environmentsIn, harnessWords, healthLine, helpersOf, idlePlace, isLive, mailOfBot, othersEnvironments, placeStatus, runOfCard, serverFlash, useBotHelperNotes, useBotRun, useNotesIn, useNotesUnder, useThreads, withHooks } from "../../appDoors/bots/mail";
export type { Bot, BotHealth, FreshControl, Helper, HookRow, RunNow, RunPlace } from "../../appDoors/bots/mail";
export { useBotRunIO } from "../../botServer/useBotRunIO";
export type { BotRunIO } from "../../botServer/useBotRunIO";
export { BOTS_FOLDER, legacyBotsFolder } from "../../files/folderPage/cards";
export { useAreaRoutineState } from "../../files/folderPage/useAreaRoutineState";

type Fits<Host extends Contract, Contract> = Host;
export type HostBots = Fits<typeof import("./bots"), typeof import("@context/mail/host/bots")>;
export type HostBotsAsks = Nothing<NeedsMore<typeof import("./bots"), typeof import("@context/mail/host/bots")>>;
