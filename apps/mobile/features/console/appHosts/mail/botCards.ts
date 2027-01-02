export { BotHelpers } from "../../files/folderPage/bots/BotHelpers";
export { BotMore } from "../../files/folderPage/bots/BotMore";
export { BotRunRows } from "../../files/folderPage/bots/BotRunRows";
export type { BotRunRowsProps } from "../../files/folderPage/bots/BotRunRows";
export { BotLimit, BotSpend } from "../../files/folderPage/bots/BotSpend";
export { texBotView, useTexBot } from "../../files/folderPage/bots/TexBotView";

type Fits<Host extends Contract, Contract> = Host;
export type HostBotCards = Fits<typeof import("./botCards"), typeof import("@context/mail/host/botCards")>;
