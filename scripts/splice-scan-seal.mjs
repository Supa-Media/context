#!/usr/bin/env node
// Seals the JSON on stdin to PUBLIC_KEY and prints one `AGENT_SIGN_IN v1.` line.
// The Splice scan workflow calls this both for its seal probe and for the final
// totals, so the probe proves the code that does the real seal.
// To read the line, call `unseal(line, privateKey)` from agent-sign-in.mjs:
// its `open` command takes only sign-in payloads and fails on this one
// ("Invalid URL").
import { readFileSync } from "node:fs";
import { parsePublicKey, seal } from "../packages/sandbox/src/agent-sign-in.mjs";

console.log(seal(JSON.parse(readFileSync(0, "utf8")), parsePublicKey(process.env.PUBLIC_KEY ?? "")));
