/**
 * The structured data every public page is described with: who runs the site,
 * where a page sits, and the questions and steps a page shows.
 *
 * Questions and steps are read from the page's own markdown, never written a
 * second time, so the data cannot say something the page does not. A guide
 * gets both by its shape: a `## Questions` section with `###` questions, and
 * `## 1. …` headings for its steps.
 */

import { faqJsonLd, type FaqEntry } from "./faq";
import { headingId } from "./markdown";

const ORIGIN = "https://context.lc";

export type JsonLd = Record<string, unknown>;

export const ORGANIZATION_ID = `${ORIGIN}/#organization`;

/**
 * The company, once. Another site of ours should name it by this `@id`.
 * `sameAs` holds only accounts we have confirmed are ours; add X, Crunchbase
 * or Indie Hackers when there is one to link (Dev2, 2026-12-30).
 */
export const ORGANIZATION: JsonLd = {
  "@type": "Organization",
  "@id": ORGANIZATION_ID,
  name: "Supa Media LLC",
  url: "https://supa.media/",
  logo: `${ORIGIN}/favicon-192.png`,
  sameAs: ["https://github.com/Supa-Media"],
};

/** The nodes as one block. */
export function graph(...nodes: (JsonLd | null)[]): JsonLd {
  return { "@context": "https://schema.org", "@graph": nodes.filter((node) => node !== null) };
}

/** Home, then the pages above this one, then the page: `[name, path]` each. */
export function breadcrumbJsonLd(trail: readonly (readonly [name: string, path: string])[]): JsonLd {
  const path = trail[trail.length - 1]?.[1] ?? "/";
  return {
    "@type": "BreadcrumbList",
    "@id": `${ORIGIN}${path}#breadcrumb`,
    itemListElement: ([["Context", "/"], ...trail] as const).map(([name, at], index) => ({
      "@type": "ListItem",
      position: index + 1,
      name,
      item: `${ORIGIN}${at}`,
    })),
  };
}

/** Markdown as the words a reader sees: no marks, fences or link addresses, one line. A table row is its cells with commas. */
export function plainWords(markdown: string): string {
  return markdown
    .replace(/^\s*```\w*\s*$/gm, "")
    .replace(/^\|[\s:|-]+\|$/gm, "")
    .replace(/^\| ?(.+?) ?\|$/gm, (_, cells: string) => `${cells.split(" | ").join(", ")};`)
    .replace(/^\s*(?:- |\d+\. |#{1,3} )/gm, "")
    .replace(/\[([^\]]+)\]\([^)\s]+\)/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

interface Section {
  heading: string;
  body: string;
}

/** The parts under each heading of one level, in order. A `#` inside a code fence is not a heading. */
function sections(markdown: string, level: 2 | 3): Section[] {
  const mark = `${"#".repeat(level)} `;
  const found: { heading: string; lines: string[] }[] = [];
  let fenced = false;
  for (const line of markdown.split("\n")) {
    if (/^\s*```/.test(line)) fenced = !fenced;
    if (!fenced && line.startsWith(mark)) found.push({ heading: line.slice(mark.length).trim(), lines: [] });
    else found[found.length - 1]?.lines.push(line);
  }
  return found.map(({ heading, lines }) => ({ heading, body: lines.join("\n") }));
}

/** The `###` questions of a page's `## Questions` section, or none. */
export function questionsOf(markdown: string): FaqEntry[] {
  const questions = sections(markdown, 2).find(({ heading }) => heading === "Questions");
  if (questions === undefined) return [];
  return sections(questions.body, 3).map(({ heading, body }) => ({ question: plainWords(heading), answer: plainWords(body) }));
}

/** `FAQPage` for the questions a page shows, or null when it shows none. */
export function pageFaqJsonLd(markdown: string, path: string): JsonLd | null {
  const faq = questionsOf(markdown);
  return faq.length === 0 ? null : faqJsonLd(faq, `${ORIGIN}${path}#faq`);
}

interface Step {
  name: string;
  text: string;
  /** The heading the step is under, for its address on the page. */
  under: string;
}

/**
 * The steps a guide walks through: its `## 1. …` headings; or, under the one
 * heading in `under`, its numbered list; or the headings listed in `under`,
 * for a guide whose steps have no numbers.
 */
export function stepsOf(markdown: string, under?: string | readonly string[]): Step[] {
  const parts = sections(markdown, 2);
  if (typeof under === "string") {
    const body = parts.find(({ heading }) => heading === under)?.body ?? "";
    return body
      .split(/^(?=\d+\. )/m)
      .filter((item) => /^\d+\. /.test(item))
      .map((item) => {
        const [first = "", ...rest] = item.split("\n");
        return { name: plainWords(first), text: plainWords(rest.join("\n")), under };
      });
  }
  const chosen = under === undefined ? parts.filter(({ heading }) => /^\d+\. /.test(heading)) : parts.filter(({ heading }) => under.includes(heading));
  return chosen.map(({ heading, body }) => ({ name: plainWords(heading), text: plainWords(body), under: heading }));
}

/** `HowTo` for a guide's steps, or null for a guide with fewer than two. */
export function howToJsonLd(name: string, path: string, steps: readonly Step[]): JsonLd | null {
  if (steps.length < 2) return null;
  const url = `${ORIGIN}${path}`;
  return {
    "@type": "HowTo",
    "@id": `${url}#howto`,
    name,
    step: steps.map((step, index) => ({
      "@type": "HowToStep",
      position: index + 1,
      name: step.name,
      text: step.text || step.name,
      url: `${url}#${headingId(step.under)}`,
    })),
  };
}
