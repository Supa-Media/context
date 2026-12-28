import { useState } from "react";
import { View } from "react-native";
import { Menu } from "../../design/components/Menu";
import { useMenuAnchor } from "../../design/components/menuAnchor";
import type { Anchor } from "../../design/components/popoverPlacement";
import { connectionLine, queueLine, type SyncFacts } from "../../offline/copy";
import { COULDNT_CHECK, olderCount } from "../files/olderEdits/words";
import { archiveFolderNow } from "../files/jobIcons/jobFoldersNow";
import type { MenuItem } from "../files/menuItem";
import type { ConsoleData } from "../types";
import { InkIcon, makeIds, makeItem, type MakeId, type Makes } from "./makeMenu";
import { setNotesSort, useNotesSort, type NotesSort } from "./notesSort";
import { CapsuleKey, PhoneCapsule } from "./PhoneKeys";
import { usePhoneShell } from "./PhoneShellContext";
import { TapShield } from "./TapShield";

type Act = MakeId | "sort" | "select" | "archive" | "sync" | `by:${NotesSort}`;

const SORTS: Record<NotesSort, string> = { edited: "Last edited", name: "Name" };

/** Whether what was written here has been saved, in a word or three. */
export function syncWords(sync: SyncFacts | undefined): string {
  if (sync === undefined) return "Synced";
  const queue = queueLine(sync)?.text;
  const connection = connectionLine(sync)?.text;
  if (queue !== undefined) return queue;
  if (connection !== undefined) return connection;
  if (sync.olderUnchecked === true) return COULDNT_CHECK;
  const older = sync.older ?? 0;
  return older > 0 ? olderCount(older) : "Synced";
}

/** What the three dots beside Search offer over Notes: what can be begun, then what can be done with the list. */
export function notesMenuItems({ makes, sort, selects, archive, sync }: { makes: Makes; sort: NotesSort; /** There is a note to pick, and somebody who may change it. */ selects: boolean; archive: boolean; sync: string }): MenuItem<Act>[] {
  const made: MenuItem<Act>[] = makeIds(makes).map(makeItem);
  const list: MenuItem<Act>[] = [
    { id: "sort", label: "Sort by", value: SORTS[sort], leading: <InkIcon name="sort" />, testID: "phone-notes-sort", items: (["edited", "name"] as const).map((each) => ({ id: `by:${each}` as const, label: SORTS[each], checked: sort === each, testID: `phone-notes-by-${each}` })) },
    ...(selects ? [{ id: "select" as const, label: "Select notes", leading: <InkIcon name="checkCircle" />, testID: "phone-notes-select" }] : []),
    ...(archive ? [{ id: "archive" as const, label: "Archive", leading: <InkIcon name="archive" />, testID: "phone-notes-archive" }] : []),
  ];
  return [
    ...made,
    ...list.map((item, at) => (at === 0 && made.length > 0 ? { ...item, separatorBefore: true } : item)),
    { id: "sync", label: sync, groupName: true, disabled: true, separatorBefore: true, leading: <InkIcon name="cloudCheck" size={16} quiet />, testID: "phone-notes-synced" },
  ];
}

/** The top right over Notes: Search, and everything else the list can do. */
export function PhoneNotesKeys({ data, makes, onSearch }: { data: ConsoleData; makes: Makes; onSearch: () => void }) {
  const shell = usePhoneShell();
  const sort = useNotesSort();
  const trigger = useMenuAnchor();
  const [at, setAt] = useState<Anchor | null>(null);
  if (shell?.selecting === true) return null;
  const { files } = data;
  const archive = archiveFolderNow();
  return (
    <PhoneCapsule>
      <CapsuleKey icon="search" label="Search" onPress={onSearch} testID="phone-search" />
      <View ref={trigger.ref} collapsable={false}>
        <CapsuleKey after icon="more" label="More" onPress={() => trigger.measure(setAt)} testID="phone-notes-more" />
      </View>
      <TapShield up={at !== null} />
      {at === null ? null : (
        <Menu<Act>
          items={notesMenuItems({ makes, sort, selects: files.canEdit, archive: files.listings[""]?.entries.some((each) => each.path === archive) ?? true, sync: syncWords(files.sync) })}
          anchor={at}
          onSelect={(id) => {
            setAt(null);
            if (id === "by:edited" || id === "by:name") setNotesSort(id === "by:name" ? "name" : "edited");
            else if (id === "select") shell?.setSelecting(true);
            else if (id === "archive") files.select(archive);
            else if (id === "folder" || id === "record" || id === "photo") makes[id]?.();
          }}
          onDismiss={() => setAt(null)}
        />
      )}
    </PhoneCapsule>
  );
}
