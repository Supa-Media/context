// Keep query attribution independent of installed apps and manifest parsing.
const pattern = /^[a-z][a-z0-9_-]{0,31}$/;
export const isAppId = value => typeof value === "string" && pattern.test(value);
