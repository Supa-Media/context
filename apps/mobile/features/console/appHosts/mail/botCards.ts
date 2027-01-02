export { BotHelpers, BotLimit, BotMore, BotRunRows, BotSpend, texBotView, useTexBot } from "../../appDoors/bots/mailCards";
export type { BotRunRowsProps } from "../../appDoors/bots/mailCards";

type Fits<Host extends Contract, Contract> = Host;
export type HostBotCards = Fits<typeof import("./botCards"), typeof import("@context/mail/host/botCards")>;
