import type { NeedsMore, Nothing } from "../needsMore";
export { saveBlob } from "../../../tex/chat/appChatFiles";
export { MAX_PICTURE_BYTES } from "../../../tex/chat/appChatGateway";
export { SHRINK_ATTEMPTS, SHRINK_GROUND, SHRINK_LONG_SIDE } from "../../../tex/chat/appChatPictures";
export type { ApprovalCardState } from "../../../tex/chat/approvalTimeline";

type Fits<Host extends Contract, Contract> = Host;
export type HostTex = Fits<typeof import("./tex"), typeof import("@context/mail/host/tex")>;
export type HostTexAsks = Nothing<NeedsMore<typeof import("./tex"), typeof import("@context/mail/host/tex")>>;
