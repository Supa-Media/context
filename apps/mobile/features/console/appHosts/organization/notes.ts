import type { NeedsMore, Nothing } from "../needsMore";
export { noteHeading, noteProperties, setNoteProperty } from "../../../../../mcp/src/lists.js";
export { announceBucketWrite } from "../../files/bucketWrites";
export type { FolderListSource, ListNote, PropertyValue } from "../../files/listBlock/model";
export type { OwnerSearch } from "../../files/owners";
export type { FileEntry } from "../../files/types";
export { useEntryMoves } from "../../files/useEntryMoves";
type Fits<Host extends Contract, Contract> = Host;
/** Everything Organization's contract declares, supplied and of a type that fits. */
export type HostNotes = Fits<typeof import("./notes"), typeof import("@context/organization/host/notes")>;
export type HostNotesAsks = Nothing<NeedsMore<typeof import("./notes"), typeof import("@context/organization/host/notes")>>;
