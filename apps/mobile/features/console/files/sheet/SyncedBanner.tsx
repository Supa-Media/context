/**
 * The lock line over a sheet a source keeps up to date (the data sources
 * board, 08): who keeps it, that an edit would be replaced at the next sync,
 * and a link to the source's own page. The sheet under it is read-only.
 * On a phone the link drops under the words, as every banner's action does
 * (the approved mock; Mock Verifier, Dec 9).
 */

import { Banner } from "../../../design/components/Banner";
import { TextLink } from "../../../design/components/TextLink";
import { LockGlyph } from "../data/Marks";

export function SyncedBanner({ name, compact, onOpenSource }: { name: string; compact: boolean; onOpenSource?: () => void }) {
  return (
    <Banner
      compact={compact}
      role="note"
      testID="sheet-synced"
      style={{ marginBottom: 12 }}
      icon={({ color }) => <LockGlyph size={13} color={color} />}
      action={
        onOpenSource === undefined ? undefined : (
          <TextLink label={`${name} source`} onPress={onOpenSource} accessibilityLabel={`${name} source`} testID="sheet-synced-source" />
        )
      }
    >
      {`Kept up to date by ${name}. Edits here are replaced at the next sync.`}
    </Banner>
  );
}
