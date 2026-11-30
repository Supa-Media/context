/**
 * The reaction emoji Tex may pick from: a curated 64 (Dev2, 2026-10-27; `functions/lib/reactEmoji.ts`).
 *
 * Sabotage (temporary local edit, reverted): dropping one emoji from the contract's list fails "the 64".
 */
import { describe, expect, test } from "vitest";
import { REACT_EMOJI } from "../functions/lib/reactEmoji";

/** Tex's own allowlist pins the same string. */
export const PINNED = "❤️👍👎😂🤣😊😁😉😍🤗🤔👀😮🤯😢😔☹️😬😅🤦🤷🙏👏🙌💪👌👋🫡🤝🤞🎉🥳🔥⭐✨💯🚀🏆💡‼️❓⏳📅⏰📝📚💻📱📧💰📈🏠✈️🚗☕🍕🥂🎂🎁🎵☀️🌙🤐🌱";

describe("the reaction emoji", () => {
  test("the 64, each a short option name the inference Worker accepts, each one emoji", () => {
    expect(Object.values(REACT_EMOJI).map((e) => e.emoji).join("")).toBe(PINNED);
    expect(Object.keys(REACT_EMOJI)).toHaveLength(64);
    for (const name of Object.keys(REACT_EMOJI)) expect(name).toMatch(/^[a-z0-9][a-z0-9_-]{0,59}$/);
    const graphemes = new Intl.Segmenter();
    for (const { emoji } of Object.values(REACT_EMOJI)) expect([...graphemes.segment(emoji)]).toHaveLength(1);
  });
});
