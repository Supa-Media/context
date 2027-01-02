import type { NeedsMore, Nothing } from "../needsMore";
export { positionsFrom, requestAuthority, type Position, type Request } from "../../../approvals/chart/positionsFrom";
export { usePeopleNames } from "../../../approvals/chart/usePeopleNames";
export { texChatTarget } from "../../layout/slots";
export type { Presence } from "../../presence/usePresence";
export { audienceContextOf, audienceSource, contextHandle } from "../../privacy/audience";
export type { AudienceContext } from "../../privacy/audience";

type Fits<Host extends Contract, Contract> = Host;
export type HostPeople = Fits<typeof import("./people"), typeof import("@context/mail/host/people")>;
export type HostPeopleAsks = Nothing<NeedsMore<typeof import("./people"), typeof import("@context/mail/host/people")>>;
