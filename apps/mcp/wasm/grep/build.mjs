#!/usr/bin/env node
/**
 * Builds the workspace object's grep engine (`src/lib.rs`, the `regex` crate) for WebAssembly and writes it to
 * `apps/mcp/src/search/grep.wasm`, which the gateway imports as a compiled module. Needs Rust with the
 * `wasm32-unknown-unknown` target (`rustup target add wasm32-unknown-unknown`).
 *
 *   node apps/mcp/wasm/grep/build.mjs
 */
import { execFileSync } from "node:child_process";
import { copyFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
execFileSync("cargo", ["build", "--release", "--locked", "--target", "wasm32-unknown-unknown"], { cwd: here, stdio: "inherit" });
copyFileSync(join(here, "target/wasm32-unknown-unknown/release/context_grep.wasm"), join(here, "../../src/search/grep.wasm"));
console.log("Wrote apps/mcp/src/search/grep.wasm");
