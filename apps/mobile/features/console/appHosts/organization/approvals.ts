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
export type ReadByOrganization = {
  answer: Pick<Answer, "areasRoot">;
  position: Pick<Chart["positions"][number], "aliases" | "etag" | "handle" | "metrics" | "noteWritable" | "order" | "parent" | "path" | "title">;
  link: Pick<Chart["links"][number], "exclusions" | "expiresAt" | "grantedBy" | "grantor" | "powers" | "source">;
  review: Pick<import("../../../approvals/chart/projectAuthority").Review, "deadline" | "delivery" | "evidence" | "nextHuman" | "owner" | "reason" | "subject">;
};

type Fits<Host extends Contract, Contract> = Host;
export type HostApprovals = Fits<typeof import("./approvals"), typeof import("@context/organization/host/approvals")>;
export type HostApprovalsAsks = Nothing<NeedsMore<typeof import("./approvals"), typeof import("@context/organization/host/approvals")>>;
