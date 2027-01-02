import type { NeedsMore, Nothing } from "../needsMore";
export { approvalVote, areaOwners, orderedPositions, positionName, requestAuthority } from "../../../approvals/chart/projectAuthority";
export type { AuthorityLink, Chart, Confirmation, Organization, Position, Request, Review, Vote } from "../../../approvals/chart/projectAuthority";
export { readSeatData, type SeatData } from "../../../approvals/chart/seatData";
export { positionsFrom } from "../../../approvals/chart/positionsFrom";
export { personWords, holderOf } from "../../../approvals/chart/people";
export { usePeopleNames } from "../../../approvals/chart/usePeopleNames";

type Fits<Host extends Contract, Contract> = Host;
export type HostApprovals = Fits<typeof import("./approvals"), typeof import("@context/organization/host/approvals")>;
export type HostApprovalsAsks = Nothing<NeedsMore<typeof import("./approvals"), typeof import("@context/organization/host/approvals")>>;
