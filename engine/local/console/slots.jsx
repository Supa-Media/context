// Only the local bundle routes the frame's slots here. Keep the standard
// explorer, layout, shortcuts and foldable strip without enabling cloud hooks.
export * from "@app/console/layout/slots";
import { AsidePanel } from "@app/console/aside/AsidePanel";

export function consoleAsidePanel({ meetingsAt, onSearch }) {
  return (
    <AsidePanel started={meetingsAt} onSearch={onSearch} onOpenNote={null} />
  );
}
