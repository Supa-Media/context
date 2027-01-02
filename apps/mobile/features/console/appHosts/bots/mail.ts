export { MAIL_HOME } from "../../appDoors/mail/address";
export { BotDetails } from "../../appDoors/mail/bot";
export type { BotView, PanelLink } from "../../appDoors/mail/bot";
export { OUTSIDE_HINT, POSITIONS, filesOf, outsideFacts, seatsOf, statusOf } from "../../appDoors/mail/botFiles";
export { CloseKey, Fact, Section, useMailLook } from "../../appDoors/mail/look";
export { withMail } from "../../appDoors/mail/mailThread";
export { useMailIO } from "../../appDoors/mail/noteIO";
export { useMailRoute } from "../../appDoors/mail/route";
export { firstMailNote, senderOf, threadOf } from "../../files/folderPage/areaMail";
export type { Thread } from "../../files/folderPage/areaMail";

type Fits<Host extends Contract, Contract> = Host;
export type HostMail = Fits<typeof import("./mail"), typeof import("@context/bots/host/mail")>;
