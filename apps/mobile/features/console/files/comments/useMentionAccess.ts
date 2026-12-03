/**
 * Who in the open note's @ list can't be mentioned there (projects/doc-collaboration, part 1), asked of the comments
 * door's check (`commentsRoute.ts` `cantMention`) when the note or the people change. The gateway judges it as it
 * judges a comment's mention at write time, so the list says before Send what the write would refuse. Until the door
 * answers, or where it can't, nobody is marked: the write-time refusal still holds.
 */

import { useEffect, useMemo, useState } from "react";
import { cantMention, type CommentsAsk } from "./commentsRoute";
import { withAccess } from "./mentions";
import type { Mentionable } from "./tex/contract";

export function useMentionAccess(people: Mentionable[], ask: CommentsAsk | null, path: string | null): Mentionable[] {
  const handles = useMemo(() => people.filter((each) => each.kind !== "bot").map((each) => each.handle.replace(/^@/, "")), [people]);
  const key = `${path ?? ""}\n${handles.join(",")}`;
  const [refused, setRefused] = useState<{ key: string; names: Set<string> } | null>(null);
  useEffect(() => {
    if (ask === null || path === null || handles.length === 0) return;
    let live = true;
    void cantMention(ask, path, handles).then((names) => {
      if (live && names !== null) setRefused({ key, names });
    });
    return () => {
      live = false;
    };
    // `key` stands for `path` and `handles`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask, key]);
  return useMemo(() => withAccess(people, refused?.key === key ? refused.names : null), [people, refused, key]);
}
