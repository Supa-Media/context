/**
 * The 64 emoji Tex may react with, by the short name its judge picks (Dev2, 2026-10-27: a curated set, since one typed
 * question offers at most 64 options), as the Tex contract carries them (`texContract/reactEmoji.cjs`). Tex keeps its
 * own copy, with when each fits, and a test on each side pins the list, so the two never drift. Never ✅ (it says done
 * before anything is) and never a gendered person (Tex doesn't know who is reading).
 */
export { REACT_EMOJI } from "@context/shared/src/texContract/reactEmoji.cjs";
