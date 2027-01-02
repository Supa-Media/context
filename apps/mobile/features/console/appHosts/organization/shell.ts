import type { NeedsMore, Nothing } from "../needsMore";
export { densityFor } from "../../../app/frame";
export { onReturnToApp } from "../../../app/returnToApp";
export { useEscape } from "../../appDoors/mail/escape";
export type { MenuItem } from "../../files/menuItem";
export { useRightClick } from "../../files/rightClick";
export { FootFade } from "../../phoneShell/PageFades";
export { PhoneKey } from "../../phoneShell/PhoneKeys";
export { usePhoneShell, usePhoneWorkPage } from "../../phoneShell/PhoneShellContext";
export { PhoneWorkTop } from "../../phoneShell/PhoneWorkTop";
export { PushedPage } from "../../phoneShell/PushedPage";
export { barGapFor } from "../../phoneShell/barRoom";
type Fits<Host extends Contract, Contract> = Host;
/** Everything Organization's contract declares, supplied and of a type that fits. */
export type HostShell = Fits<typeof import("./shell"), typeof import("@context/organization/host/shell")>;
export type HostShellAsks = Nothing<NeedsMore<typeof import("./shell"), typeof import("@context/organization/host/shell")>>;
