import type { NeedsMore, Nothing } from "../needsMore";
export { TexApprovalCard } from "../../../tex/chat/TexApprovalCard";
export { TexChatFileChip } from "../../../tex/chat/TexChatFileChip";
export { TexChatTab } from "../../../tex/chat/TexChatTab";
export { chatBlocks, chatPlainText } from "../../../tex/chat/appChatMarkdown";
export type { ChatInline } from "../../../tex/chat/appChatMarkdown";

type Fits<Host extends Contract, Contract> = Host;
export type HostTexChat = Fits<typeof import("./texChat"), typeof import("@context/mail/host/texChat")>;
export type HostTexChatAsks = Nothing<NeedsMore<typeof import("./texChat"), typeof import("@context/mail/host/texChat")>>;
