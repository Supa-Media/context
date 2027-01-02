import type { NeedsMore, Nothing } from "../needsMore";
export type { CacheScope } from "../../../offline/keys";
export { dropMail, keepMail, onMailOutbox, retryMail, waitingMail } from "../../../offline/mailOutbox";
export type { MailSender } from "../../../offline/mailOutbox";
export { useReachability } from "../../../offline/reachability";
export { savedMailCopy } from "../../../offline/savedMail";
export { useFolderLists } from "../../../offline/useFolderLists";

type Fits<Host extends Contract, Contract> = Host;
export type HostOffline = Fits<typeof import("./offline"), typeof import("@context/mail/host/offline")>;
export type HostOfflineAsks = Nothing<NeedsMore<typeof import("./offline"), typeof import("@context/mail/host/offline")>>;
