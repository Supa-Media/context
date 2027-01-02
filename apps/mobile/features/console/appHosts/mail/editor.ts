export { ConflictResolver } from "../../files/ConflictResolverEntry";
export { NoteEditor } from "../../files/NoteEditor";

type Fits<Host extends Contract, Contract> = Host;
export type HostEditor = Fits<typeof import("./editor"), typeof import("@context/mail/host/editor")>;
