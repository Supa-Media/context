/**
 * The 64 emoji Tex may react with, by the short name its judge picks (Dev2, 2026-10-27: a curated set, since one typed
 * question offers at most 64 options). Never ✅ and never a gendered person. Context's control plane keeps them as an
 * allowlist (`apps/convex/functions/lib/reactEmoji.ts`); Tex's own copy, with when each fits, is
 * Tex's copy in Supa-Media/tex, and a test on each side pins the list.
 */
"use strict";

const EMOJI = {
  heart: "❤️",
  thumbs_up: "👍",
  thumbs_down: "👎",
  laugh: "😂",
  rofl: "🤣",
  smile: "😊",
  grin: "😁",
  wink: "😉",
  heart_eyes: "😍",
  hug: "🤗",
  thinking: "🤔",
  eyes: "👀",
  wow: "😮",
  mind_blown: "🤯",
  sad: "😢",
  pensive: "😔",
  frown: "☹️",
  grimace: "😬",
  sweat_smile: "😅",
  facepalm: "🤦",
  shrug: "🤷",
  pray: "🙏",
  clap: "👏",
  raised_hands: "🙌",
  muscle: "💪",
  ok_hand: "👌",
  wave: "👋",
  salute: "🫡",
  handshake: "🤝",
  crossed_fingers: "🤞",
  party: "🎉",
  confetti: "🥳",
  fire: "🔥",
  star: "⭐",
  sparkles: "✨",
  hundred: "💯",
  rocket: "🚀",
  trophy: "🏆",
  bulb: "💡",
  exclamation: "‼️",
  question: "❓",
  check_later: "⏳",
  calendar: "📅",
  clock: "⏰",
  memo: "📝",
  books: "📚",
  laptop: "💻",
  phone: "📱",
  mail: "📧",
  money: "💰",
  chart: "📈",
  house: "🏠",
  plane: "✈️",
  car: "🚗",
  coffee: "☕",
  food: "🍕",
  cheers: "🥂",
  cake: "🎂",
  gift: "🎁",
  music: "🎵",
  sun: "☀️",
  moon: "🌙",
  zipped: "🤐",
  plant: "🌱",
};

/** Name to `{ emoji }`, the shape Tex's own list has. */
const REACT_EMOJI = Object.freeze(Object.fromEntries(Object.entries(EMOJI).map(([name, emoji]) => [name, Object.freeze({ emoji })])));

module.exports = { REACT_EMOJI };
