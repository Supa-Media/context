import { useMutation } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { useContext, useEffect, useMemo, useState } from "react";

import { ScreenScroll } from "../../app/Screen";
import { EmptyState } from "../../design/components/EmptyState";
import { ListGroup, ListRow, ROW_FACE } from "../../design/components/ListRow";
import { space } from "../../design/tokens";
import { FlowBody, FlowTop } from "../../flow/Flow";
import { PersonFace } from "../faces/PersonFace";
import { atName } from "../format";
import { SharedNoteView } from "./SharedNoteView";
import { SharedGrantView } from "./SharedGrantView";
import { SharedEntryContext } from "./SharedInboxHost";
import { openKeyOf, type GrantTarget } from "./sharedGrant";
import { groupByDay, itemTitle, placeLabel, rowWhen, sharedItemHref, sharedItemKey, sharerFace, sharerLabel, shortWhen, type SharedItem } from "./sharedInbox";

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
  onComputers,
}: {
  onComputers?: () => void;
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
  const markLegacy = useMutation(api.functions.sharedInbox.markSharedSeen);
  const { items, seenAt, markSeen, onRetry } = useContext(SharedEntryContext);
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
    if (count === undefined || !markSeen) return;
    void markSeen(() => markLegacy({})).catch(() => {
      // A missed mark leaves the dot on until next time; nothing to tell anyone.
    });
  }, [count, markSeen, markLegacy]);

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
      onRetry={onRetry}
      onComputers={onComputers}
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
  onComputers,
}: {
  onComputers?: () => void;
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
      <FlowBody title="Shared with me">
        {onComputers ? (
          <ListGroup>
            <ListRow title="Notes from computers" icon="laptop" sub="Read while the host is online" onPress={onComputers} testID="shared-computers" />
          </ListGroup>
        ) : null}
        {onRetry !== undefined ? (
          <EmptyState icon="people" headline="Shared notes didn’t load" detail="Your own notes are fine." action={{ label: "Try again", onPress: onRetry, testID: "shared-retry" }} testID="shared-failed" />
        ) : null}
        {items?.length === 0 && !onComputers ? <EmptyState icon="people" headline="Nothing shared with you yet" detail={`Notes shared with ${me ?? "you"} show up here, from any workspace.`} testID="shared-empty" /> : null}
        {groups.map((group) => (
          <ListGroup key={group.heading} title={group.heading}>
            {group.items.map((item) => (
              <SharedRow key={sharedItemKey(item)} item={item} now={now} fresh={isNew(item)} onOpen={onOpen} />
            ))}
          </ListGroup>
        ))}
      </FlowBody>
    </ScreenScroll>
  );
}

/** One thing shared with you: whose, what and when. Where it lives, and Report, are on the opened note. */
function SharedRow({ item, now, fresh, onOpen }: { item: SharedItem; now: number; fresh: boolean; onOpen: (key: string) => void }) {
  const key = sharedItemKey(item);
  const title = itemTitle(item);
  const who = sharerLabel(item);
  const place = placeLabel(item);
  return (
    <ListRow
      face={<PersonFace name={sharerFace(item)} size={ROW_FACE} />}
      title={title}
      sub={`From ${who}`}
      side={rowWhen(item.createdAt, now)}
      fresh={fresh}
      role="link"
      label={`${title}, shared by ${who}${place === null ? "" : ` in ${place}`}, ${shortWhen(item.createdAt, now)}${fresh ? ", new" : ""}`}
      onPress={() => onOpen(key)}
      testID={`shared-row-${key}`}
    />
  );
}

/** The reader's own `@name`, from their personal workspace's slug. */
export function meLabel(slug: string | undefined): string | null {
  return slug === undefined ? null : atName(slug);
}

const POINTER_GUTTER = { top: space.x4, bottom: space.x8 } as const;
