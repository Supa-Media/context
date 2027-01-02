import type { NeedsMore, Nothing } from "../needsMore";
export { askTitle } from "../../../approvals/askWords";
export type { Approval, DecisionAction, TexText } from "../../../approvals/gateway";
export { approvalsScope } from "../../../approvals/scope";
export { useApprovals } from "../../../approvals/useApprovals";
export type { ApprovalsView } from "../../../approvals/useApprovals";

type Fits<Host extends Contract, Contract> = Host;
export type HostApprovals = Fits<typeof import("./approvals"), typeof import("@context/mail/host/approvals")>;
export type HostApprovalsAsks = Nothing<NeedsMore<typeof import("./approvals"), typeof import("@context/mail/host/approvals")>>;
