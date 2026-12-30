// The host draws these. Its bundler points `@context/sdk/screens` at its own
// controls, so one app screen works in any host and never imports a host file.
// Reaching this file means the host did not (see "Draw a screen" in ../README.md).
throw new Error("The host must provide @context/sdk/screens");
