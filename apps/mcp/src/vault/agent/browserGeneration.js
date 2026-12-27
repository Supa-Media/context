/**
 * WHICH GENERATION OF A BROWSER'S SIGN-INS IS CURRENT.
 *
 * "Sign Tex out" starts the next generation of that browser. The screenshot
 * Worker keeps the number beside the browser itself
 * (`infra/site-shots/src/browserUseLedger.ts`), under the browser's owner tag,
 * which names nobody. It only goes up, and a browser never signed out is at 0.
 *
 * Everything that carries sign-ins names the generation they were read in: the
 * sealed jar (`browserJar.js`), each browse, and each fill (`browserTyper.js`).
 * One that can't be read is null, and then no jar is opened or saved.
 */

const TRIES = 3;

export function browserGeneration(binding, owner) {
  // No screenshot Worker bound: there are no Browser Use browsers, so none has a generation to move. Nothing changes.
  const bound = typeof binding?.fetch === "function";
  async function ask(path) {
    if (typeof binding?.fetch !== "function" || typeof owner !== "string" || owner === "") return null;
    try {
      const response = await binding.fetch(`https://site-shots${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider: "browser-use", owner }),
      });
      const body = await response.json();
      return response.ok && Number.isSafeInteger(body?.generation) && body.generation >= 0 ? body : null;
    } catch {
      return null;
    }
  }
  return {
    /** `{ generation, at }`, or null when it can't be read. */
    read: () => (bound ? ask("/browse/generation") : { generation: 0, at: 0 }),
    /** Starts the next one and stops the browser: `{ generation, at, closed }`, or null when it did not start. */
    async retire() {
      if (!bound) return { generation: 0, at: 0, closed: true };
      for (let tries = 0; tries < TRIES; tries += 1) {
        const next = await ask("/browse/retire");
        if (next !== null) return next;
      }
      return null;
    },
  };
}

/**
 * "Sign Tex out", all of it: `{ ok, generation }`. The generation moves before the kept sign-ins go and again after, so a
 * question that read the old profile in between is of an earlier one too. `ok` only when every part was done.
 */
export async function signOutEverywhere({ browser, jar, profiles, owner }) {
  const first = await browser.retire();
  const dropped = await jar.forget();
  const released = typeof profiles?.forget !== "function" || owner === null ? true : await Promise.resolve(profiles.forget(owner)).then((answer) => Number.isSafeInteger(answer?.forgotten), () => false);
  const last = await browser.retire();
  return { ok: first !== null && dropped && released && last?.closed === true, generation: last?.generation ?? null };
}

/**
 * Whether this work may sign in with a saved login, or make one: not when it began before the browser's last sign-out.
 * Work is dated by the generation it first read and, for a job in several parts, by when the job began.
 */
export async function mayUseLogins(browser, { began, beganAt }) {
  if (began === null && beganAt === null) return true;
  const now = await browser.read();
  if (now === null) return false;
  return (began === null || began === now.generation) && (beganAt === null || beganAt > now.at);
}
