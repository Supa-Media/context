// The host has the folder's notes and rows. Its bundler points
// `@context/sdk/folder` at its own code, as it does for `../screens`.
// Reaching this file means the host did not (see "Draw a folder" in ../README.md).
throw new Error("The host must provide @context/sdk/folder");

// Marks this a module with no exports, so a bundler the host forgot fails to
// build instead of packaging the throw above.
export {};
