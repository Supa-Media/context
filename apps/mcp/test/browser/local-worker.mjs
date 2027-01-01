// Test-only entry point for the local browser checks: the real gateway, its people signed in by `localControlPlane.mjs`.
import "../stubSessions.mjs";
export { default } from "../../src/index.js";
export * from "../../src/index.js";
