import type { NeedsMore, Nothing } from "../needsMore";
export { TexFace } from "../../faces/TexFace";
export { helperOfBot, helperParts } from "../../faces/helperName";
export { OwnerFace } from "../../files/folderPage/Glyphs";
export type { Face } from "../../files/folderPage/Glyphs";
export { pickSquarePhoto } from "../../settings/panels/pickSquarePhotoEntry";

type Fits<Host extends Contract, Contract> = Host;
export type HostFaces = Fits<typeof import("./faces"), typeof import("@context/bots/host/faces")>;
export type HostFacesAsks = Nothing<NeedsMore<typeof import("./faces"), typeof import("@context/bots/host/faces")>>;
