export { AddBotForm, UploadLogo, botDetail, usePeopleList } from "../../files/folderPage/bots/PanelBotFields";
export { cardPresence, healthWordsTone, unreachable, useBotHealth } from "../../files/folderPage/bots/botHealth";
export type { CardPresence } from "../../files/folderPage/bots/botHealth";
export { BotPanelOrgProvider } from "../../files/folderPage/bots/botPanelOrg";
export type { SeatMailSent } from "../../files/folderPage/bots/botPanelOrg";
export { NO_OTHER_BOT, actingLabel, assistantOf, botsFolder } from "../../files/folderPage/cards";
export type { Card } from "../../files/folderPage/cards";
export type { PanelSeatTools } from "../../files/folderPage/holderTools";

type Fits<Host extends Contract, Contract> = Host;
/** Everything Organization's contract declares, supplied and of a type that fits. */
export type HostBots = Fits<typeof import("./bots"), typeof import("@context/organization/host/bots")>;
