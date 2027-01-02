import type { NeedsMore, Nothing } from "../needsMore";
export { AddBotForm, botDetail, BotPanelOrgProvider, cardPresence, healthWordsTone, unreachable, UploadLogo, useBotHealth, usePeopleList } from "../../appDoors/bots/organization";
export type { CardPresence, SeatMailSent } from "../../appDoors/bots/organization";
export { NO_OTHER_BOT, actingLabel, assistantOf, botsFolder } from "../../files/folderPage/cards";
export type { Card } from "../../files/folderPage/cards";
export type { PanelSeatTools } from "../../files/folderPage/holderTools";

/** What Organization reads that is optional, so `Fits` alone would let the console rename it. */
type Tools = Pick<import("../../files/folderPage/holderTools").PanelSeatTools, "addAgent" | "openBot" | "ownedAreas" | "storePicture">;
export type ReadByOrganization = Tools & Pick<import("../../files/folderPage/cards").Card, "checksEvery" | "managedBatch" | "paused">;

type Fits<Host extends Contract, Contract> = Host;
/** Everything Organization's contract declares, supplied and of a type that fits. */
export type HostBots = Fits<typeof import("./bots"), typeof import("@context/organization/host/bots")>;
export type HostBotsAsks = Nothing<NeedsMore<typeof import("./bots"), typeof import("@context/organization/host/bots")>>;
