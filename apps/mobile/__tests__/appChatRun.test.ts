/**
 * THE WORDS OF THE DELIVERY LINE.
 *
 * `appChatRun.ts` holds every string a person's delivery line shows, so these tests pin the wording without a renderer.
 */

import { describe, expect, test } from "@jest/globals";
import {
  QUEUED_SENTENCE,
  STOPPED_TOAST,
  TRY_AGAIN,
  deliveryWord,
  failedSentence,
} from "../features/tex/chat/appChatRun";

describe("deliveryWord", () => {
  test.each<[Parameters<typeof deliveryWord>[0], string]>([
    ["sending", "Sending…"],
    ["sent", "Delivered"],
    ["reading", "Read"],
    ["read", "Read"],
    ["answered", "Answered"],
    ["stopped", "Stopped"],
    ["queued", "Delivered"],
    ["failed", ""],
  ])("%s reads %j", (state, word) => {
    expect(deliveryWord(state)).toBe(word);
  });
});

describe("sentences", () => {
  test("the failure sentence names the time it failed", () => {
    expect(failedSentence("8:25 AM")).toBe("Tex didn't answer this. It hit an error at 8:25 AM.");
  });

  test("the fixed words", () => {
    expect(TRY_AGAIN).toBe("Try again");
    expect(QUEUED_SENTENCE).toBe("Tex will read this next");
    expect(STOPPED_TOAST).toBe("Stopped. Tex keeps what it already did.");
  });
});
