import type { NeedsMore, Nothing } from "../needsMore";
import { useConsoleGrant as useConsoleGrantHere } from "../../../agent/useConsoleGrant";
export { lazyView } from "../../../app/lazyView";
export { useFocusedRoute } from "../../../app/useFocusedRoute";
export { useOptionalGlobalSearchParams } from "../../../app/useOptionalLocalSearchParams";
export { normalizeWorkspaceSlug, useCleanUrls } from "../../../urls/cleanUrls";
export { paramsUnder } from "../../appDoors/mail/address";
export type { MailParams } from "../../appDoors/mail/address";
export { askMailGatewayFor } from "../../appDoors/mail/io";
export { errorWords } from "../../files/browser/errorWords";
export { postDataSync } from "../../files/data/dataSync";
export { properties, splitNote } from "../../files/frontmatter";
export { loadWorkspaceViews } from "../../files/prefetchWorkspaceViews";
import { useReadNote as useReadNoteHere } from "../../files/useReadNote";
import { useWriteNote as useWriteNoteHere } from "../../files/useWriteNote";
export type { ConsoleRouter } from "../../layout/types";
export { browseHref, noteHref, safeNotePath, slugFromSegment } from "../../nav";
export { MCP_ENDPOINT } from "../../placeholderData";
export type { ConsoleContext } from "../../types";

/** Keep the hooks and the stable callbacks they return. Only the console knows
 * the workspace string carries a database brand. */
type WorkspaceHook<Hook> = Hook extends (...options: infer Options) => (input: infer Input, ...rest: infer Rest) => infer Result
  ? (...options: Options) => {
      call(input: Omit<Input, "workspaceId"> & { workspaceId: string }, ...rest: Rest): Result;
    }["call"]
  : never;

export const useConsoleGrant: WorkspaceHook<typeof useConsoleGrantHere> = useConsoleGrantHere;
export const useReadNote: WorkspaceHook<typeof useReadNoteHere> = useReadNoteHere;
export const useWriteNote: WorkspaceHook<typeof useWriteNoteHere> = useWriteNoteHere;

type Fits<Host extends Contract, Contract> = Host;
/** Everything Organization's contract declares, supplied and of a type that fits. */
export type HostStart = Fits<typeof import("./start"), typeof import("@context/organization/host/start")>;
export type HostStartAsks = Nothing<NeedsMore<typeof import("./start"), typeof import("@context/organization/host/start")>>;
