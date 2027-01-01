/** The box a new topic is written in, under a chat's topics. In a group it says who the topic asks (`AskTo.tsx`). */

import { askedBy, taggedIn } from "../data/asking";
import { boxName } from "../data/groups";
import { namesOf } from "../data/names";
import type { MailParty } from "../data/types";
import { AskTo } from "./AskTo";
import { isGoing, type Draft } from "./Composer";
import { useMailLook } from "./look";
import { WriteBox } from "./ThreadPane";

export function StartBox({ parties, title, grouped, focus, draft, onDraft, note, onStart }: {
  parties: readonly MailParty[];
  /** The group's name, where it has one. */
  title: string | null;
  /** A group the reader is in. */
  grouped: boolean;
  focus: boolean;
  draft: Draft;
  onDraft: (draft: Draft) => void;
  note: string | null;
  /** `asks` is who in a group it is for, each in a thread of their own; undefined in any other chat. */
  onStart: (draft: Draft, asks: readonly string[] | undefined) => Promise<string | null>;
}) {
  const { compact } = useMailLook();
  const asks = grouped ? askedBy(draft, parties) : undefined;
  return (
    <WriteBox>
      {asks === undefined ? null : <AskTo parties={parties} asked={asks} several tagged={taggedIn(draft.words, parties)} onAsk={(to) => isGoing(draft) || onDraft({ ...draft, to })} />}
      <WriteBox.Composer
        subject
        attach
        focus={focus}
        draft={draft}
        onDraft={onDraft}
        placeholder={`Message ${title === null ? namesOf(parties) : boxName(title, compact)}`}
        label={`Message ${namesOf(parties, title)}`}
        note={note}
        onSend={(sent) => onStart(sent, asks)}
      />
    </WriteBox>
  );
}
