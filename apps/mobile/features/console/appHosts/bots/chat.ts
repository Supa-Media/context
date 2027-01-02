import type { NeedsMore, Nothing } from "../needsMore";
export { TexChatComposer } from "../../../tex/chat/TexChatComposer";
export type { ReplyTarget } from "../../../tex/chat/TexChatComposer";
export { TexChatRow } from "../../../tex/chat/TexChatRow";
export { dayLabels } from "../../../tex/chat/appChatDays";
export type { AppChatRow } from "../../../tex/chat/appChatGateway";
export { previewUrlOf, revokeUrl, shrinkPicture } from "../../../tex/chat/appChatPictures";

type Fits<Host extends Contract, Contract> = Host;
export type HostChat = Fits<typeof import("./chat"), typeof import("@context/bots/host/chat")>;
export type HostChatAsks = Nothing<NeedsMore<typeof import("./chat"), typeof import("@context/bots/host/chat")>>;
