import type { NeedsMore, Nothing } from "../needsMore";
// What Organization's own settings draw with. A group of its own, because they are in another lazy chunk than its pages: a
// group both loaded would put everything it names in the first load (`scripts/web-first-load-budget.mjs`).
export { ButtonGroupContext } from "../../../design/components/Button";
export { ChoiceGroup } from "../../../design/components/Input";
export { toFileError } from "../../files/browser/errors";
export { noteLinkPath } from "../../noteLink";

type Fits<Host extends Contract, Contract> = Host;
/** Everything Organization's contract declares, supplied and of a type that fits. */
export type HostSettings = Fits<typeof import("./settings"), typeof import("@context/organization/host/settings")>;
export type HostSettingsAsks = Nothing<NeedsMore<typeof import("./settings"), typeof import("@context/organization/host/settings")>>;
