/**
 * The rollback switch for SUPA-444: a tap on a new note's grey "Title" puts the
 * caret in the empty title, so the letters typed straight after the tap are
 * kept. On for everyone by default (`packages/shared/src/texShared/flags.cjs`);
 * the console's row set to `off` returns tapping to the old behavior.
 *
 * A module of its own, with no imports, because both editors read it: the web
 * one in React and the phone's `WebView` host in `LiveEditor.tsx` (which must
 * not import CodeMirror).
 */
export const TITLE_TAP_FLAG = "mobile.title-tap-keeps-letters";
