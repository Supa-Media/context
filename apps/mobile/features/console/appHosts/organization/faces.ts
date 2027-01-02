import type { NeedsMore, Nothing } from "../needsMore";
export { nightWash, officeArt, shadeArt } from "../../../design/tokens/officeColors";
export { BotAvatar, useBotIdentity } from "../../faces/BotAvatar";
export { PersonFace } from "../../faces/PersonFace";
export { botKey } from "../../faces/botIdentity";
export { AccessoryGlyph } from "../../files/AccessoryGlyph";
export { OwnerFace } from "../../files/folderPage/Glyphs";
export type { Face } from "../../files/folderPage/Glyphs";
type Fits<Host extends Contract, Contract> = Host;
/** Everything Organization's contract declares, supplied and of a type that fits. */
export type HostFaces = Fits<typeof import("./faces"), typeof import("@context/organization/host/faces")>;
export type HostFacesAsks = Nothing<NeedsMore<typeof import("./faces"), typeof import("@context/organization/host/faces")>>;
