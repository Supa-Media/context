import { useEffect, useMemo, useState } from "react";
import { useMutation } from "convex/react";
import { api } from "@context/convex/_generated/api";

import { ScreenScroll } from "../../app/Screen";
import { space } from "../../design/tokens";
import { FlowBody, FlowGroup, FlowTop } from "../../flow/Flow";
import { ReportLink } from "../../report/ReportLink";
import { PersonFace } from "../faces/PersonFace";
import { atName } from "../format";
import { PaperContext, RowButton, SettingsRow } from "../settings/rows/SettingsRow";
import { SharedNoteView } from "./SharedNoteView";
import { SharedGrantView } from "./SharedGrantView";
import { useSharedSeenAt, useSharedWithMe } from "./useSharedWithMe";
import { openKeyOf, type GrantTarget } from "./sharedGrant";
import { groupByDay, itemTitle, placeLabel, reportPersonOf, reportTargetOf, sharedItemHref, sharedItemKey, sharerFace, sharerLabel, shortWhen, type SharedItem } from "./sharedInbox";

/**
 * @shared's page: the list of everything people shared with you by name
 * by day, or one of those notes open in place (board A3). An open note is
 * `?note=<token>` for a share, or `?grant=…` for a row you hold a grant on
 * (`./sharedGrant.ts`). The sidebar beside it is `SharedSidebar`, drawn in the
 * tree's column by `ConsoleFrame`.
 */
export function SharedPane({
  note,
  grant,
  phone,
  me,
  onOpen,
  onList,
  onBack,
  onGo,
}: {
  /** The open share's token, from the address; `null` when none is open. */
  note: string | null;
  /** The open grant, from the address; `null` when none is open. */
  grant: GrantTarget | null;
  phone: boolean;
  /** The reader's own `@name`, for the empty page's "shared with @seyi". */
  me: string | null;
  /** Open a row: the href it lives at. */
  onOpen: (href: string) => void;
  /** Back to the list, from an open note. */
  onList: () => void;
  /** Off @shared altogether: a phone's ‹, which has no sidebar to leave by. */
  onBack: () => void;
  /** Go to another address: a link inside an open note follows the share's own page. */
  onGo: (href: string) => void;
}) {
  const { items, failed, retry } = useSharedWithMe();
  const seenAt = useSharedSeenAt();
  const markSeen = useMutation(api.functions.sharedInbox.markSharedSeen);
  const count = items?.length;

  /*
    New rows are the ones you have not seen. They stay bold while you are
    here, against the time you arrived, and clear on your next visit; the
    account menu's mark clears at once.
  */
  const [arrivedSeenAt, setArrivedSeenAt] = useState<number | null | undefined>(undefined);
  useEffect(() => {
    if (arrivedSeenAt === undefined && seenAt !== undefined) setArrivedSeenAt(seenAt);
  }, [arrivedSeenAt, seenAt]);
  useEffect(() => {
    if (count === undefined) return;
    void markSeen({}).catch(() => {
      // A missed mark leaves the dot on until next time; nothing to tell anyone.
    });
  }, [count, markSeen]);

  if (grant !== null) {
    const key = openKeyOf(grant);
    const item = key === null ? null : (items?.find((candidate) => sharedItemKey(candidate) === key) ?? null);
    return <SharedGrantView target={grant} item={item} phone={phone} now={Date.now()} onList={onList} onGo={onGo} />;
  }
  if (note !== null) {
    const item = items?.find((candidate) => candidate.kind !== "grant" && candidate.token === note) ?? null;
    return <SharedNoteView token={note} item={item} phone={phone} now={Date.now()} onList={onList} onGo={onGo} />;
  }
  return (
    <SharedList
      items={items}
      seenAt={arrivedSeenAt}
      now={Date.now()}
      phone={phone}
      me={me}
      onOpen={(key) => {
        const item = items?.find((candidate) => sharedItemKey(candidate) === key);
        if (item !== undefined) onOpen(sharedItemHref(item));
      }}
      onBack={onBack}
      onRetry={failed ? retry : undefined}
    />
  );
}

/** The list itself, with no server: what the tests render. */
export function SharedList({
  items,
  seenAt,
  now,
  phone,
  me,
  onOpen,
  onBack,
  onRetry,
}: {
  /** `undefined` while the list has not arrived. */
  items: readonly SharedItem[] | undefined;
  seenAt: number | null | undefined;
  now: number;
  phone: boolean;
  me: string | null;
  /** A row was pressed: its key (`sharedItemKey`), a token for a share. */
  onOpen: (key: string) => void;
  onBack: () => void;
  /** The list could not be loaded: how to ask for it again. */
  onRetry?: () => void;
}) {
  const groups = useMemo(() => groupByDay(items ?? [], now), [items, now]);
  const isNew = (item: SharedItem) => seenAt !== undefined && (seenAt === null || item.createdAt > seenAt);

  return (
    <ScreenScroll chrome={phone ? undefined : POINTER_GUTTER} testID="shared-pane">
      {/* A pointer has the sidebar to leave by. */}
      {phone ? <FlowTop back={{ label: "Notes", onPress: onBack, testID: "shared-back" }} /> : null}
      <PaperContext.Provider value="noteSheet">
        <FlowBody title="Shared with me">
          {onRetry !== undefined ? (
            <FlowGroup testID="shared-failed">
              <SettingsRow icon="people" title="Shared notes didn’t load" value="Your own notes are fine" wrap control={<RowButton label="Try again" onPress={onRetry} testID="shared-retry" />} />
            </FlowGroup>
          ) : null}
          {items?.length === 0 ? (
            <FlowGroup testID="shared-empty">
              <SettingsRow icon="people" title="Nothing shared with you yet" value={`Notes shared with ${me ?? "you"} show up here, from any workspace`} wrap />
            </FlowGroup>
          ) : null}
          {groups.map((group) => (
            <FlowGroup key={group.heading} title={group.heading}>
              {group.items.map((item) => (
                <SharedRow key={sharedItemKey(item)} item={item} now={now} fresh={isNew(item)} onOpen={onOpen} />
              ))}
            </FlowGroup>
          ))}
        </FlowBody>
      </PaperContext.Provider>
    </ScreenScroll>
  );
}

function SharedRow({ item, now, fresh, onOpen }: { item: SharedItem; now: number; fresh: boolean; onOpen: (key: string) => void }) {
  const key = sharedItemKey(item);
  const title = itemTitle(item);
  const who = sharerLabel(item);
  const place = placeLabel(item);
  const when = shortWhen(item.createdAt, now);
  return (
    <SettingsRow
      picture={<PersonFace name={sharerFace(item)} size={26} />}
      title={title}
      // Every share reads for now: editing somebody else's note is not built yet.
      value={[who, when, "can read", place === null ? null : `in ${place}`].filter(Boolean).join(" · ")}
      wrap
      strong={fresh}
      testID={fresh ? `shared-new-${key}` : undefined}
      opens={{
        label: `${title}, shared by ${who}${place === null ? "" : ` in ${place}`}, ${when}${fresh ? ", new" : ""}. You can read it.`,
        onPress: () => onOpen(key),
        testID: `shared-row-${key}`,
      }}
      // A share is reported by its token, a grant by its note id.
      control={<ReportLink target={reportTargetOf(item)} person={reportPersonOf(item)} label="Report" testID={`shared-report-${key}`} tone="quiet" />}
    />
  );
}

/** The reader's own `@name`, from their personal workspace's slug. */
export function meLabel(slug: string | undefined): string | null {
  return slug === undefined ? null : atName(slug);
}

const POINTER_GUTTER = { top: space.x4, bottom: space.x8 } as const;
