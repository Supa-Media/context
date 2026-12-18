/**
 * The folder page and the data folder's pages, as one chunk.
 *
 * Both are drawn in place of a folder's listing, and both reach the data
 * views (`../data/`), the areas metrics and the sheets. `FolderPageEntry` and
 * `DataFolderPageEntry` lazy-load from this one module, so with
 * `EXPO_PUBLIC_CODE_SPLIT` on they share a single chunk; as two chunks the
 * shared code would move to `__common`, which every first load fetches
 * (`@expo/metro-config` serializeChunks). Projects/app-code-split, S3.
 */
export { FolderPage } from "./FolderPage";
export { DataFolderPage } from "../data/DataFolderPage";
