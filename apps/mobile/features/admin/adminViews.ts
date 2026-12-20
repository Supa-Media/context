/**
 * The staff console and the admin pane, as one chunk.
 *
 * Both `/admin` views lazy-load from this one module (`AdminPaneEntry`), so
 * with `EXPO_PUBLIC_CODE_SPLIT` on they share a single chunk. Two chunks would
 * share nearly all of `features/admin/`, and Expo's web export moves any
 * module two lazy chunks share into `__common`, which every first load
 * fetches (`@expo/metro-config` serializeChunks). Projects/app-code-split, S3.
 */
export { StaffConsole } from "./console/StaffConsole";
export { AdminPane } from "./AdminPane";
