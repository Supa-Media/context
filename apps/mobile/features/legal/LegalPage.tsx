import { useMemo } from "react";
import { useRouter } from "expo-router";
import { FlowNote, FlowPage } from "../flow/Flow";
import { NoteBody } from "../share/NoteBody";
import { parseInline, type Block } from "../share/markdown";

type LegalSection = {
  title: string;
  body: string[];
};

export type LegalPageContent = {
  eyebrow: string;
  title: string;
  updated: string;
  intro: string;
  sections: LegalSection[];
};

/** Terms, privacy and support: a page like the others, its words drawn the way a note's are. */
export function LegalPage({ content }: { content: LegalPageContent }) {
  const router = useRouter();
  const blocks = useMemo(() => legalBlocks(content), [content]);
  return (
    <FlowPage title={content.title} bar={{ back: { label: "Context", onPress: () => router.replace("/") } }}>
      <FlowNote>Last updated {content.updated}</FlowNote>
      <NoteBody blocks={blocks} />
      <FlowNote>Context.lc is operated by Supa Media. Questions: context@supa.media</FlowNote>
    </FlowPage>
  );
}

/** An address somebody can press, since these pages are how a person without an account reaches us. */
const EMAIL = /[\w.+-]+@[\w-]+\.\w[\w.]*\w/g;

function legalBlocks(content: LegalPageContent): Block[] {
  const paragraph = (text: string): Block => ({ kind: "paragraph", content: parseInline(text.replace(EMAIL, "[$&](mailto:$&)")) });
  return [
    paragraph(content.intro),
    ...content.sections.flatMap((section): Block[] => [
      { kind: "heading", level: 2, content: [{ kind: "text", text: section.title }] },
      ...section.body.map(paragraph),
    ]),
  ];
}
