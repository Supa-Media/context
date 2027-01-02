import type { NeedsMore, Nothing } from "../needsMore";
export { approvalVote, areaOwners, orderedPositions, positionName, requestAuthority } from "../../../approvals/chart/projectAuthority";
export type { AuthorityLink, Chart, Confirmation, Organization, Position, Request, Review, Vote } from "../../../approvals/chart/projectAuthority";
export { readSeatData, type SeatData } from "../../../approvals/chart/seatData";
export { positionsFrom } from "../../../approvals/chart/positionsFrom";
export { personWords, holderOf } from "../../../approvals/chart/people";
export { usePeopleNames } from "../../../approvals/chart/usePeopleNames";

/** What Organization reads that is optional, so `Fits` alone would let the console rename it. */
type Seats = typeof import("../../../approvals/chart/seatData");
type Answer = ReturnType<Seats["readSeatData"]>;
type Chart = Answer["chart"];
export type ReadByOrganization = Pick<Answer, "areasRoot"> & Pick<Chart["positions"][number], "aliases" | "etag" | "handle" | "noteWritable" | "order" | "path"> & Pick<Chart["links"][number], "powers">;

type Fits<Host extends Contract, Contract> = Host;
export type HostApprovals = Fits<typeof import("./approvals"), typeof import("@context/organization/host/approvals")>;
export type HostApprovalsAsks = Nothing<NeedsMore<typeof import("./approvals"), typeof import("@context/organization/host/approvals")>>;
