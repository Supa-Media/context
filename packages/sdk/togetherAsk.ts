/**
 * The questions the parts of one page ask, gathered so the page sends them together (`together.tsx`).
 *
 * Parts drawn at the same moment ask at the same moment, so everything asked in one turn goes in one request, the same
 * question once. A question asked later is asked again: an answer is never kept, because who may see what can change.
 */
import type { NotePage, NoteQueryInput, OfferQueryInput } from "./data";
import { queryNotes } from "./operations";

/** One question's answer: its page, or the Data API's word for why there is none. `refused` is the reader having no access, `offline` is nobody answering. */
export type Answer = Readonly<{ page: NotePage } | { error: string }>;
/** A question about one folder, or about the notes an app's offered index holds. */
export type Question = NoteQueryInput | OfferQueryInput;
export type AskMany = (inputs: readonly Question[]) => Promise<readonly Answer[]>;

/** Questions one request carries, as many as the Data API reads at once. */
const PER_REQUEST = 8;
/** "Ask again" is an answer while the workspace catches up. It is taken this many times. */
const TRIES = 3;

type Waiting = { input: Question; done: ((answer: Answer) => void)[] };

export function createAsker(askMany: AskMany) {
  let waiting = new Map<string, Waiting>();

  async function answer(questions: readonly Waiting[]): Promise<void> {
    let left = questions;
    for (let tries = 1; left.length > 0; tries += 1) {
      const inputs = left.map(({ input }) => input);
      const answers = await Promise.resolve().then(() => askMany(inputs)).catch((): readonly Answer[] => []);
      const again: Waiting[] = [];
      left.forEach((question, at) => {
        const found = answers[at] ?? { error: "unavailable" };
        if ("error" in found && found.error === "retry_query" && tries < TRIES) again.push(question);
        else for (const done of question.done) done(found);
      });
      left = again;
    }
  }

  async function send(): Promise<void> {
    const questions = [...waiting.values()];
    waiting = new Map();
    for (let at = 0; at < questions.length; at += PER_REQUEST) await answer(questions.slice(at, at + PER_REQUEST));
  }

  return (key: string): Promise<Answer> =>
    new Promise((done) => {
      const same = waiting.get(key);
      if (same) {
        same.done.push(done);
        return;
      }
      if (waiting.size === 0) queueMicrotask(() => void send());
      waiting.set(key, { input: JSON.parse(key) as Question, done: [done] });
    });
}

/** What `questionKey` answers for a question the Data API would refuse: a mistake in the page. */
export const INVALID = "";

/** A question as text, the same for the same question, or null where there is nothing to ask. */
export function questionKey(input: Question): string | null {
  // A note with no ID asks for nothing. Left out, the filter would match every row instead.
  const none = (value: unknown) => value === undefined || value === null;
  if (Object.values(input.where ?? {}).some((value) => none(value) || (typeof value === "object" && Object.values(value).some(none)))) return null;
  try {
    const { query, ...from } = queryNotes.request(input);
    return JSON.stringify({ ...query, ...from });
  } catch {
    return INVALID;
  }
}
