import { ContextBrowseScreen } from "./index";

/**
 * `/console/<workspace>/<note-path>` — Clean URLs (SUPA-233 Option A) editor
 * route. Renders the exact same Browse screen as `/console/@:slug`, reading the
 * open note path directly from the URL segments instead of `?note=`.
 */
export default function ContextBrowseNotePathRoute() {
  return <ContextBrowseScreen fromPath />;
}
