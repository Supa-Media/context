// Per-response work ceilings, independent of the resident object's rolling meter.
export const PROJECT_PAGE = 2_000;
export const PROJECT_BYTES = 3 * 1024 * 1024;
export const projectSize = value => new TextEncoder().encode(JSON.stringify(value)).length;
