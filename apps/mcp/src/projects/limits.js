// Per-response work ceilings, independent of the resident object's rolling meter.
export { INDEX_ROWS as PROJECT_PAGE, INDEX_BYTES as PROJECT_BYTES } from "../../../../packages/sdk/workspaceIndex.js";
export const projectSize = value => new TextEncoder().encode(JSON.stringify(value)).length;
