import type { NeedsMore, Nothing } from "../needsMore";
export { officeArt } from "../../../design/tokens/officeColors";
export { UnboundFace } from "../../faces/AgentIdentityFace";
export { BotAvatar } from "../../faces/BotAvatar";
export { ClaudeFace, isClaudeApp } from "../../faces/ClaudeFace";
export { isContextSender } from "../../faces/ContextFace";
export { PersonFace } from "../../faces/PersonFace";
export { TexFace } from "../../faces/TexFace";
export { botFaceMap, botIdentityFor, botKey, botWaiting, botsVersion, isAppName, shownAgentName, subscribeBots, unboundName } from "../../faces/botIdentity";
export { knownAvatar, readAvatar, readPicture, themedCardKey } from "../../faces/botPictures";
export type { FacePicture } from "../../faces/botPictures";
export { helperOfBot, helperParts } from "../../faces/helperName";
export { OwnerFace } from "../../files/folderPage/Glyphs";
export type { Face } from "../../files/folderPage/Glyphs";

type Fits<Host extends Contract, Contract> = Host;
export type HostFaces = Fits<typeof import("./faces"), typeof import("@context/mail/host/faces")>;
export type HostFacesAsks = Nothing<NeedsMore<typeof import("./faces"), typeof import("@context/mail/host/faces")>>;
