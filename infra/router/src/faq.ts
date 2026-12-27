/**
 * The homepage's questions, and the FAQPage structured data built from any
 * list of them. One list feeds both the visible page and its JSON-LD, so the
 * two cannot say different things (search engines require that they match).
 *
 * Every answer restates something the guides already say (`agentDocs.ts`).
 * No price but zero, no limit, no listing in any client's directory.
 */

export interface FaqEntry {
  readonly question: string;
  readonly answer: string;
}

export const FREE_ACCOUNT_SENTENCE = "Context does not charge for an account. Anyone can sign up with an email or a phone number.";

export const HOME_FAQ: readonly FaqEntry[] = [
  {
    question: "What is Context.LC?",
    answer:
      "Context.LC is one place for notes, sheets and meetings that you share with other people. " +
      "Record a meeting, write a note, keep a sheet, and pick who sees each one.",
  },
  {
    question: "Do I need AI?",
    answer:
      "No. If you do use one, like Claude, ChatGPT, Codex, Grok Build or Gemini CLI, you can let it read your " +
      "notes, so you don't have to explain everything twice. Connect a tool",
  },
  {
    question: "Where do my files live?",
    answer: "With us, as plain Markdown and CSV. Download the whole thing as folders whenever you want.",
  },
  {
    question: "Who can see my stuff?",
    answer: "You, until you share it. Then whoever you picked, and only what you picked.",
  },
  {
    question: "Is Context free?",
    answer: FREE_ACCOUNT_SENTENCE,
  },
];

export function faqJsonLd(faq: readonly FaqEntry[], id: string): Record<string, unknown> {
  return {
    "@type": "FAQPage",
    "@id": id,
    mainEntity: faq.map((entry) => ({
      "@type": "Question",
      name: entry.question,
      acceptedAnswer: { "@type": "Answer", text: entry.answer },
    })),
  };
}
