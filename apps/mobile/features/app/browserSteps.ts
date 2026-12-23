/**
 * The router's record of the browser's steps, mended (SUPA-290).
 *
 * After the browser's own Back, expo-router 6 writes the page gone back to over the step ahead of it (its
 * `createMemoryHistory` isn't told where the browser went). Forward then finds no record of the step it goes to and
 * remakes the whole app: Agent Mail lost its lists and its drafts. Here each step's record is also kept under the id the
 * browser holds for it, and that one is what is read for the step the browser is on.
 *
 * Kept in the app and not as a patch to the package: a preview refuses a build whose files came from a patched folder.
 */

interface Step {
  path: string;
  state: unknown;
}
interface Steps {
  readonly index: number;
  get(index: number): Step | undefined;
  push(step: Step): void;
  replace(step: Step): void;
}

const here = (): string | undefined => (window.history.state as { id?: string } | null)?.id;

/** `make`, whose history answers for the browser's step by its id. */
export function mended<T extends Steps>(make: () => T): () => T {
  return () => {
    const steps = make();
    const byId = new Map<string, Step>();
    const { get, push, replace } = steps;
    const keep = (write: (step: Step) => void) => (step: Step) => {
      write(step);
      const id = here();
      if (id !== undefined) byId.set(id, step);
    };
    steps.push = keep(push);
    steps.replace = keep(replace);
    steps.get = (index) => (index === steps.index ? byId.get(here() ?? "") : undefined) ?? get(index);
    return steps;
  };
}

// eslint-disable-next-line @typescript-eslint/no-require-imports -- its export is replaced, which an import does not allow.
const router = require("expo-router/build/fork/createMemoryHistory") as { createMemoryHistory: () => Steps };
router.createMemoryHistory = mended(router.createMemoryHistory);
