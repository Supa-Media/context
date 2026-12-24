import { useEffect, useRef, useState } from "react";
import { FormError, TextField } from "../../../design/components/Input";
import { RowButton, RowDetail, RowNote, SettingsRow } from "../rows/SettingsRow";
import {
  INSTALL_NOTE,
  REGISTRY_CAP_NOTE,
  REGISTRY_MAX,
  REGISTRY_PAGE,
  annotateResults,
  atRegistryCeiling,
  browseEmptyNote,
  canAskForMore,
  installVerb,
  keepInVaultNote,
  type BrowseView,
} from "../../plugins/lifecycle";
import type { ConsolePlugin } from "../../plugins/plugins";

/**
 * How long typing rests before the registry is read again.
 *
 * `searchCommunityPlugins` re-fetches the whole community list on every call —
 * there is no server-side cache today — so a keystroke is not a cheap request
 * and search-as-you-type without this would be one registry download per
 * letter. Exported so the tests wait the same amount the component does rather
 * than a number that happens to be larger.
 */
export const REGISTRY_DEBOUNCE_MS = 350;

/**
 * Obsidian's community registry, browsed from inside Context.
 *
 * Closed until asked for, like the inventory scan beside it and for a related
 * reason: searching reaches a third party's list over the network, and a
 * settings pane that did that on open would be making a request on somebody's
 * behalf that they did not ask for.
 *
 * **Opening it is that ask.** Until 2026-09-14 opening the card sent nothing and
 * a person faced an empty box, a text field and a button before they could see
 * a single plugin — searchable, but not browsable, and no use at all to somebody
 * who does not already know the name of what they want. Pressing Browse now runs
 * an empty-query search, which is the head of the registry. The rule that moved
 * is "nothing on mount"; the rule that did not is "nothing without a deliberate
 * press", and the card is still closed when this pane opens.
 *
 * Typing filters, debounced — see `REGISTRY_DEBOUNCE_MS` for why that delay is
 * not decoration.
 *
 * Every result says what installing it would actually mean *for this bucket* —
 * a plugin already managed here says Update, one already in the vault says it
 * would add a second, managed copy. "Install" on something already installed is
 * the kind of button that gets pressed once and explained afterwards.
 */
export function PluginBrowse({
  view,
  installed,
}: {
  view: BrowseView;
  installed: Array<Pick<ConsolePlugin, "id" | "source">>;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const actions = view.actions;
  /*
    The opening search already asked for "", so the first run of the debounce
    below would repeat it for nothing. This skips exactly that one, and is a ref
    rather than state because changing it must not draw the card again.
  */
  const typed = useRef(false);
  /*
    The search function through a ref, and the debounce below deliberately does
    NOT depend on it.

    `useLifecycle` builds its `actions` object inline on every render, so
    depending on it would make the timer restart on every render of this
    console — and this console has live subscriptions. Under a steady trickle of
    unrelated updates the 350ms would never elapse and a search would never be
    sent: a debounce that resets faster than it fires is indistinguishable from
    a search box that does nothing.
  */
  const searchRef = useRef(actions?.search);
  useEffect(() => {
    searchRef.current = actions?.search;
  });

  useEffect(() => {
    if (!open) return;
    if (!typed.current) return;
    const timer = setTimeout(() => {
      void searchRef.current?.(draft, REGISTRY_PAGE);
    }, REGISTRY_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [draft, open]);

  if (!actions) return null;

  const start = () => {
    /*
      Reopening starts clean. Without resetting `typed`, the previous session's
      text is still in `draft` and the debounce fires a search for it straight
      after this one.
    */
    setDraft("");
    typed.current = false;
    setOpen(true);
    void actions.search("", REGISTRY_PAGE);
  };
  const row = (
    <SettingsRow
      icon="plus"
      title="Add a plugin"
      value="From Obsidian's community list"
      control={
        <RowButton
          label={open ? "Close" : "Browse"}
          expanded={open}
          accessibilityLabel={open ? "Close the plugin list" : "Browse plugins to add"}
          onPress={open ? () => setOpen(false) : start}
          testID="plugin-browse-open"
        />
      }
    />
  );
  if (!open) return row;

  const rows = view.results === undefined ? null : annotateResults(view.results, installed);
  const emptyNote = browseEmptyNote(view.query, view.results, view.searching);

  return (
    <>
      {row}
      <RowDetail testID="plugin-browse">
        <TextField
          label="Search"
          testID="plugin-browse-query"
          value={draft}
          onChangeText={(next) => {
            typed.current = true;
            setDraft(next);
          }}
          placeholder="Name, or what it does"
          autoCapitalize="none"
          autoCorrect={false}
          onSubmitEditing={() => void actions.search(draft, REGISTRY_PAGE)}
          returnKeyType="search"
        />
        {/* Said before the first Install: installing is not running. */}
        <RowNote>{INSTALL_NOTE}</RowNote>
        {view.failure ? <FormError headline="That didn't work" next={view.failure} /> : null}
        {emptyNote !== null ? <RowNote testID="plugin-browse-empty">{emptyNote}</RowNote> : null}
      </RowDetail>

      {rows?.map((result) => (
        <SettingsRow
          key={result.id}
          nested
          title={result.name}
          value={[result.already === "vault" ? keepInVaultNote(result.already) : null, result.author, result.description].filter(Boolean).join(" · ")}
          valueTestID={result.already === "vault" ? `plugin-browse-keep-${result.id}` : undefined}
          control={
            result.already === "vault" ? null : (
              <RowButton
                label={busyId === result.id ? "Working" : installVerb(result.already)}
                accessibilityLabel={`${installVerb(result.already)} ${result.name}`}
                disabled={busyId !== null}
                onPress={() => {
                  setBusyId(result.id);
                  void Promise.resolve(actions.install(result.id)).finally(() => setBusyId(null));
                }}
              />
            )
          }
        />
      ))}

      {canAskForMore(view.results, view.limit) ? (
        <SettingsRow
          nested
          title="More plugins"
          control={
            <RowButton
              label={view.searching ? "Searching" : "Show more"}
              disabled={view.searching}
              testID="plugin-browse-more"
              onPress={() => void actions.search(view.query, REGISTRY_MAX)}
            />
          }
        />
      ) : null}
      {atRegistryCeiling(view.results, view.limit) ? (
        <RowDetail>
          <RowNote testID="plugin-browse-ceiling">{REGISTRY_CAP_NOTE}</RowNote>
        </RowDetail>
      ) : null}
    </>
  );
}
