import type { NeedsMore, Nothing } from "../needsMore";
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

// Keep the panel handoff exact without exporting the runner through the server contract.
type PanelRun = NonNullable<import("../../appDoors/mail/bot").BotView["run"]>;
declare module "@context/bots/host/mail" {
  interface PanelValues {
    run: PanelRun["now"];
    key: PanelRun["rows"]["sealedKey"];
    io: PanelRun["rows"]["io"];
    place: NonNullable<Parameters<typeof import("../../appDoors/mail/botFiles").statusOf>[3]>;
  }
}

type Fits<Host extends Contract, Contract> = Host;
export type HostMail = Fits<typeof import("./mail"), typeof import("@context/bots/host/mail")>;
export type HostMailAsks = Nothing<NeedsMore<typeof import("./mail"), typeof import("@context/bots/host/mail")>>;
