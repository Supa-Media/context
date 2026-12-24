import { isolateForDisplay } from "@context/shared/src/displayText.cjs";
import { useMemo, useState } from "react";
import { View } from "react-native";
import { FormError } from "../../../design/components/Input";
import { Switch } from "../../../design/components/Switch";
import { FaceView } from "../../faces/PersonFace";
import { AgentIdentityFace } from "../../faces/AgentIdentityFace";
import { ContextFace } from "../../faces/ContextFace";
import { useFace } from "../../faces/useFace";
import {
  ACTIVITY_FILTERS,
  buildActivity,
  type ActivityFilter,
  type ActivityRow,
} from "../../advanced/auditActivity";
import type { AuditView } from "../../advanced/advanced";
import type { ConsoleMember } from "../../members/members";
import { RowButton, SettingsGroup, SettingsPage, SettingsRow } from "../rows/SettingsRow";
import { settingsSectionLabel } from "../sections";
import { PickMenu } from "./PickMenu";

/** The menu's key for no filter; not a name anybody can have, being empty. */
const ANYONE = "";

/**
 * Settings › Activity: who changed what in this workspace.
 *
 * Its own section rather than a block under "Advanced", because it is the
 * one screen there somebody opens with a question ("who moved my note?").
 * `auditActivity.ts` holds how the trail becomes sentences; this only draws them.
 */
export function ActivityPanel({
  view,
  members,
}: {
  view: AuditView;
  /** This workspace's members, so rows say "Seyi" rather than an email. */
  members: readonly ConsoleMember[] | undefined;
}) {
  const names = useMemo(() => {
    const byId = new Map<string, string>();
    for (const member of Array.isArray(members) ? members : []) {
      const name = member.name?.trim();
      if (!name) continue;
      byId.set(member.userId, name);
      // Some events carry only the address; the name still applies.
      const email = member.email?.trim().toLowerCase();
      if (email) byId.set(email, name);
    }
    return byId;
  }, [members]);
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const [showRoutine, setShowRoutine] = useState(false);
  const [who, setWho] = useState<string | null>(null);
  // Not memoised: "4 minutes ago" has to be read against now on every draw,
  // and 200 events are cheap to walk.
  const page = buildActivity(view.events, {
    filter,
    showRoutine,
    now: Date.now(),
    names,
    who,
  });
  // A person picked under one kind filter may not appear under the next; the
  // menu still offers them, so "nothing of this kind" is the honest page.
  const people = who !== null && !page.people.includes(who) ? [...page.people, who] : page.people;

  return (
    <SettingsPage title={settingsSectionLabel("activity")}>
      {view.failure ? (
        <View testID="audit-failure">
          <FormError
            headline={view.failure.headline}
            next={[view.failure.next, view.failure.detail].filter(Boolean).join(" ")}
          />
        </View>
      ) : view.events.length === 0 ? (
        <SettingsGroup>
          <SettingsRow icon="clock" title={view.loading ? "Loading" : (view.readOnlyReason ?? "Nothing has happened here yet")} />
        </SettingsGroup>
      ) : (
        <>
          {page.days.length === 0 ? (
            <SettingsGroup>
              <SettingsRow icon="clock" title="Nothing of this kind lately" />
            </SettingsGroup>
          ) : (
            page.days.map((day) => (
              <SettingsGroup key={day.label} title={day.label}>
                {day.rows.map((row) => (
                  <ActivityRowView key={row.key} row={row} />
                ))}
              </SettingsGroup>
            ))
          )}

          <SettingsGroup title="Show">
            <SettingsRow
              icon="grid"
              title="Changes to"
              value={ACTIVITY_FILTERS.find((option) => option.key === filter)?.label}
              control={
                <PickMenu
                  label="Change"
                  accessibilityLabel="Choose which changes show"
                  options={ACTIVITY_FILTERS}
                  selected={filter}
                  onPick={setFilter}
                  testID="activity-filter"
                />
              }
            />
            <SettingsRow
              icon="person"
              title="Made by"
              value={who === null ? "Anyone" : isolateForDisplay(who)}
              control={
                <PickMenu
                  label="Change"
                  accessibilityLabel="Show changes by"
                  options={[
                    { key: ANYONE, label: "Anyone" },
                    ...people.map((name) => ({ key: name, label: isolateForDisplay(name) })),
                  ]}
                  selected={who ?? ANYONE}
                  onPick={(key) => setWho(key === ANYONE ? null : key)}
                  testID="activity-who"
                />
              }
            />
            {page.hiddenRoutine > 0 || showRoutine ? (
              <SettingsRow
                icon="clock"
                title="Show routine sign-ins"
                value={showRoutine ? null : `${page.hiddenRoutine}${page.hiddenRoutineToday ? " today" : " hidden"}`}
                control={<Switch value={showRoutine} onValueChange={setShowRoutine} label="Show routine sign-ins" testID="activity-show-routine" />}
              />
            ) : null}
          </SettingsGroup>
        </>
      )}
    </SettingsPage>
  );
}

function ActivityRowView({ row }: { row: ActivityRow }) {
  const { actor, verb, subject, rest } = row.sentence;
  const [open, setOpen] = useState(false);
  /*
    Every name here is somebody else's text: a member's display name, an app's
    name, a note path out of a bucket. Each is isolated so a bidi control
    inside one cannot reorder the words around it.
  */
  const said = [actor === null ? null : isolateForDisplay(actor), verb, subject === null ? null : isolateForDisplay(subject)].filter(Boolean).join(" ");
  return (
    <>
      <SettingsRow
        picture={<Who name={row.actor.name} isAgent={row.actor.isAgent} />}
        title={said}
        value={[rest?.trim() || null, row.detail === null ? null : isolateForDisplay(row.detail), row.when].filter(Boolean).join(" · ")}
        testID="audit-row"
        valueTestID={`audit-detail-${row.key}`}
        control={
          row.notes.length === 0 ? null : (
            <RowButton
              label={open ? "Close" : "View"}
              expanded={open}
              accessibilityLabel={open ? "Close the notes" : `View the ${row.notes.length} notes`}
              onPress={() => setOpen((was) => !was)}
              testID={`audit-more-${row.key}`}
            />
          )
        }
      />
      {open ? (
        <View testID={`audit-notes-${row.key}`}>
          {row.notes.map((name, index) => (
            <SettingsRow key={`${index}-${name}`} nested title={isolateForDisplay(name)} />
          ))}
        </View>
      ) : null}
    </>
  );
}

/**
 * A face for a person; an agent is its bot's own picture or initial, Context its mark: the rule the presence pile
 * follows (Seyi, 2026-12-05). Never a robot.
 */
function Who({ name, isAgent }: { name: string; isAgent: boolean }) {
  const face = useFace(isAgent ? null : name);
  if (isAgent && name === "Context") return <ContextFace size={FACE} />;
  if (isAgent) return <AgentIdentityFace name={name} size={FACE} />;
  return <FaceView face={face} name={name} size={FACE} />;
}

const FACE = 26;
