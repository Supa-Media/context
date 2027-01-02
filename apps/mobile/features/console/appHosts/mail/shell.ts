export { ShellTitleBand } from "../../../app/ShellTitleBandView";
export { holdDocumentStill } from "../../../app/appFrame/holdDocumentStill";
export { pageOnComputer } from "../../../app/density";
export { isComposing } from "../../../engine/composing";
export { AccessoryGlyph } from "../../files/AccessoryGlyph";
export { liftTap } from "../../files/liftTap";
export { agoLabel } from "../../files/mail/model";
export type { MenuItem } from "../../files/menuItem";
export { LONG_PRESS_MS } from "../../files/rowInteractionContract";
export { HeadFade } from "../../phoneShell/PageFades";
export { CapsuleKey, PhoneCapsule } from "../../phoneShell/PhoneKeys";
export { PhoneRow, PhoneSection } from "../../phoneShell/PhoneRow";
export { PushedPage } from "../../phoneShell/PushedPage";
export { barGapFor, barRoomFor } from "../../phoneShell/barRoom";
export { useHardwareBack } from "../../phoneShell/useHardwareBack";

type Fits<Host extends Contract, Contract> = Host;
export type HostShell = Fits<typeof import("./shell"), typeof import("@context/mail/host/shell")>;
