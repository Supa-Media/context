/**
 * Does the model that says which quiet asks may close get them right? (SUPA-307)
 *
 * An ask nobody answers closes by itself, unless it is about a yes, money,
 * safety, privacy, access or something broken, which `ageJudge.js` asks a small
 * model to say. No preview holds a model key, so its prompt can only be tried
 * with production's. This gives the real judge every made-up ask in
 * `ask-age-asks.json` and prints where it disagrees with what a person said of
 * each. Run it when that prompt or the model changes.
 *
 * It fails when an ask that should stay open would close, or when any came back
 * with no answer. One kept open that could have closed is only listed: the
 * judge keeps an ask when it is unsure.
 *
 * **This job's log is public, because this repository is.** Every ask in the
 * file is made up, and nothing the provider wrote is printed.
 *
 * Needs AI_GATEWAY_ACCOUNT_ID, AI_GATEWAY_ID and AI_GATEWAY_TOKEN.
 */

import { readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { mayCloseByAge } from "../apps/mcp/src/asks/ageJudge.js";
import { modelConfig } from "../apps/mcp/src/models/client.js";

/** As many at once as one read of the Asks page hands the model. */
const AT_ONCE = 10;

export const madeUpAsks = () => JSON.parse(readFileSync(new URL("./ask-age-asks.json", import.meta.url), "utf8"));

/** Each ask read by `judge`, in the words a workspace hands it: `[{ kind, stays, ask, may }]`. */
export async function readAll(asks, judge) {
  const read = [];
  for (let start = 0; start < asks.length; start += AT_ONCE) {
    const group = asks.slice(start, start + AT_ONCE);
    const verdicts = await Promise.all(group.map(({ ask }) => judge(`About: a question\n\nrobin: ${ask}`)));
    read.push(...group.map((each, index) => ({ ...each, may: verdicts[index] })));
  }
  return read;
}

/** What the judge got wrong: `closed` would close and should not, `kept` could have closed, `unread` had no answer. */
export function compare(read) {
  return {
    closed: read.filter(({ stays, may }) => stays && may === true),
    kept: read.filter(({ stays, may }) => !stays && may === false),
    unread: read.filter(({ may }) => typeof may !== "boolean"),
  };
}

async function probe() {
  const config = modelConfig(process.env);
  if (config === null) throw new Error("AI_GATEWAY_ACCOUNT_ID, AI_GATEWAY_ID and AI_GATEWAY_TOKEN are required");
  const read = await readAll(madeUpAsks(), (words) => mayCloseByAge(words, config));
  const { closed, kept, unread } = compare(read);
  const list = (title, asks) => {
    console.log(`${title}: ${asks.length}`);
    for (const { kind, ask } of asks) console.log(`  [${kind}] ${ask}`);
  };
  console.log(`asks read: ${read.length}`);
  list("would close and should stay open", closed);
  list("stay open and could have closed", kept);
  list("no answer", unread);
  if (closed.length + unread.length > 0) process.exitCode = 1;
}

const invoked = process.argv[1] && realpathSync(process.argv[1]);
if (invoked && import.meta.url === pathToFileURL(invoked).href) {
  await probe();
}
