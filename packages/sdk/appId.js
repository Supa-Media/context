// Keep query attribution independent of installed apps and manifest parsing.
const pattern = /^[a-z][a-z0-9_-]{0,31}$/;
export const isAppId = value => typeof value === "string" && pattern.test(value);

/** What the gateway calls a read only an app's screens ask for. No tool can have this name. */
export const appReadName = (app, action) => "app:" + app + "." + action;
