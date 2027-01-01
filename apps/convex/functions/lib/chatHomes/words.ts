/**
 * The three words a chat's home is named with, worked out from the chat's own key. The workspace object makes the home
 * before the turn that records it is written (`askObject.ts`), so a turn lost in between names the same home the next
 * time instead of leaving one behind. `turn` is the next name to try, where the words are another chat's.
 */

import { hashToken } from "../crypto";
import { THREE_WORD_LIST, threeWords } from "../threeWords";

export async function homeWordsOf(groupKey: string, turn: number): Promise<string> {
  const digits = await hashToken(`chat-home:${groupKey}:${turn}`);
  let at = 0;
  // Four hex digits a word, and one word on from the last once they run out: `threeWords` draws again on a repeat.
  return threeWords(() => {
    const drawn = at < 16 ? parseInt(digits.slice(at * 4, at * 4 + 4), 16) / 0x10000 : (at % THREE_WORD_LIST.length) / THREE_WORD_LIST.length;
    at += 1;
    return drawn;
  });
}
