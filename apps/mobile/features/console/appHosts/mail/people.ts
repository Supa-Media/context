export { positionsFrom, usePeopleNames } from "../../appDoors/organization/people";
export { requestAuthority } from "../../appDoors/organization/seats";
export type { Position, Request } from "../../appDoors/organization/seats";
export { texChatTarget } from "../../layout/slots";
export type { Presence } from "../../presence/usePresence";
export { audienceContextOf, audienceSource, contextHandle } from "../../privacy/audience";
export type { AudienceContext } from "../../privacy/audience";

type Fits<Host extends Contract, Contract> = Host;
export type HostPeople = Fits<typeof import("./people"), typeof import("@context/mail/host/people")>;
