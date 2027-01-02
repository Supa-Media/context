import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useAccountChoice } from "../../../access/useAccountChoice";
import { observedUserId, onObservedUserChange } from "../../../observability/client";
import { heldWrites } from "./heldWrites";
import { applyAccountSpelling, setSpellingSaver, type SpellingPrefs } from "./store";

/**
 * Keeps the note editor's spelling settings following the account while
 * somebody is signed in — on or off, the language, and the words they added
 * (Dev2, 2026-10-27). Mounted once, at the root (`app/_layout.tsx`), beside
 * `useAccountAppearanceSync` and for the same reason: the choice is the
 * person's, not one screen's.
 *
 * Signed out, the device's own copy stands and "Add to dictionary" keeps the
 * word on this device only; nothing is lost, and nothing is sent. Offline, a
 * change waits its turn (`heldWrites.ts`) and is sent before the account's
 * copy is taken, so that copy never undoes it.
 */
export function useSpellingSync(): void {
  const me = useSyncExternalStore(onObservedUserChange, observedUserId, observedUserId);
  const { value: remote, run } = useAccountChoice<SpellingPrefs>("spelling", me !== null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const writes = useMemo(() => heldWrites(), [me]);

  useEffect(() => {
    if (me === null) {
      setSpellingSaver(null);
      return;
    }
    const set = (value: Partial<SpellingPrefs>) => writes.add({ op: "set_choice", args: { name: "spelling", value } }, run);
    setSpellingSaver({
      learn: (word) => writes.add({ op: "learn_word", args: { word } }, run),
      forget: (word) => writes.add({ op: "forget_word", args: { word } }, run),
      setEnabled: (enabled) => set({ enabled }),
      setLanguage: (language) => set({ language }),
      setShowMarkdown: (showMarkdown) => set({ showMarkdown }),
    });
    return () => setSpellingSaver(null);
  }, [me, run, writes]);

  useEffect(() => {
    if (me === null || remote === undefined) return;
    let live = true;
    const adopt = () => {
      // `null` is an account that never changed anything: the device's copy stands.
      if (!live || remote === null) return;
      applyAccountSpelling({
        enabled: remote.enabled,
        language: remote.language,
        words: remote.words,
        showMarkdown: remote.showMarkdown === true,
      });
    };
    if (writes.waiting() === 0) adopt();
    // Anything that lands is answered with a newer copy, which comes back through here.
    else void writes.send(run).then((landed) => (landed || writes.waiting() > 0 ? undefined : adopt()));
    return () => {
      live = false;
    };
  }, [me, remote, run, writes]);
}
