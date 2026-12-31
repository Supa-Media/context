/**
 * How one app shows another's things, only if they are there: `IfFolder`, `IfRows` and `IfAction`.
 *
 * No app needs another. A folder nobody made, rows that don't match, an app that is off or was never built in, something
 * the reader may not see, a read that failed and a section that broke all come out the same: nothing is drawn, or
 * `otherwise`. Somebody without access can't tell it from there being nothing, and only a fault is logged.
 *
 * The host supplies what is behind them (`TogetherHost`). Every read and every action is the reader's own.
 */
import { Component, createContext, Suspense, useContext, useEffect, useState, type ComponentType, type ReactElement, type ReactNode } from "react";
import offeredByApps from "./offered.json";
import { appOf, currentName, type Offered } from "./offers.js";
import type { NoteRow, PropertyCondition } from "./data";
import { createAsker, INVALID, questionKey, type Answer, type AskMany, type Question } from "./togetherAsk";

/** The note a page is on. All that one app tells another. */
export type FromNote = Readonly<{ path: string; noteId?: string }>;
/** An app's own button: its words, its form and what pressing it does. */
export type OfferedButton = ComponentType<{ from: FromNote }>;

/** What went wrong, for the host's log. Never a path, a value or a note's words. */
export type TogetherFault = Readonly<{ part: "folder" | "rows" | "action"; name: string; why: string }>;

/** One person's reading of one workspace. Hand over a new one for another person, workspace or grant, and what was read is forgotten. */
export type TogetherData = Readonly<{
  /** One answer for each question, in order, read as the reader. No access is `refused` and no answer is `offline`. Neither is logged. */
  ask: AskMany;
  /** Hears which notes changed, or null for "anything may have", and returns how to stop. */
  subscribe(listener: (paths: readonly string[] | null) => void): () => void;
}>;

export type TogetherHost = Readonly<{
  data: TogetherData;
  /** Where the folder with this job is now, or null: there is none, or the reader can't see it. */
  folder(job: string): string | null;
  /** Whether this app is on here. */
  appOn(app: string): boolean;
  /** Whether the reader may change notes here. */
  canWrite: boolean;
  /** Each offered action's button, by its name in `offered.json`, from the apps this build has. */
  buttons: Readonly<Record<string, OfferedButton>>;
  onFault(fault: TogetherFault): void;
}>;

const Host = createContext<TogetherHost | null>(null);
/** Put around the console's pages by the host. Outside it everything counts as missing. */
export const TogetherProvider = Host.Provider;

const askers = new WeakMap<TogetherData, ReturnType<typeof createAsker>>();
function askerOf(data: TogetherData) {
  let ask = askers.get(data);
  if (!ask) askers.set(data, (ask = createAsker((inputs) => data.ask(inputs))));
  return ask;
}

/** Holds a break to its own section. `what` is what it draws: when that changes, it tries again. */
class Section extends Component<{ what: unknown; otherwise: ReactNode; onBreak?: (error: unknown) => void; children: ReactNode }, { broken: boolean; what: unknown }> {
  override state = { broken: false, what: this.props.what };
  static getDerivedStateFromError() {
    return { broken: true };
  }
  static getDerivedStateFromProps(props: { what: unknown }, state: { what: unknown }) {
    return props.what === state.what ? null : { broken: false, what: props.what };
  }
  override componentDidCatch(error: unknown) {
    this.props.onBreak?.(error);
  }
  override render() {
    return this.state.broken ? this.props.otherwise : this.props.children;
  }
}

/** A function a page hands over runs here, inside its section, so one that throws takes only the section. */
const Draw = ({ draw }: { draw: () => ReactNode }) => <>{draw()}</>;

function Shown({ part, name, what, otherwise, draw }: { part: TogetherFault["part"]; name: string; what: unknown; otherwise: ReactNode; draw: () => ReactNode }) {
  const host = useContext(Host);
  // The error's kind only: its message may hold a note's words.
  const onBreak = (error: unknown) => host?.onFault({ part, name, why: error instanceof Error ? error.name : "broke" });
  return (
    <Section what={what} onBreak={onBreak} otherwise={<Section what={what} otherwise={null}>{otherwise}</Section>}>
      <Suspense fallback={null}>
        <Draw draw={draw} />
      </Suspense>
    </Section>
  );
}

/** How often a workspace that isn't ready is asked again, and how long is left between. */
const WAITS = 10;
const WAIT_MS = 3_000;

/**
 * The rows one question finds: null while it is asked, and a page or an error after. `folder` is where a change asks
 * again. Undefined for an index, whose notes may be anywhere: a change to a row it shows does, and "anything may have".
 */
function useAnswer(host: TogetherHost | null, folder: string | undefined, key: string | null, onError: (why: string) => void): Answer | null {
  const [held, setHeld] = useState<{ data: TogetherData; key: string; answer: Answer } | null>(null);
  const data = host?.data;
  useEffect(() => {
    if (!data || key === null) return undefined;
    if (key === INVALID) {
      onError("invalid_question");
      return undefined;
    }
    let live = true;
    let shown: readonly string[] = [];
    let asking = false;
    let again = false;
    let waits = 0;
    let waiting: ReturnType<typeof setTimeout> | undefined;
    // One at a time: however often the folder changes meanwhile, it is asked once more after.
    const read = async () => {
      if (asking) {
        again = true;
        return;
      }
      asking = true;
      clearTimeout(waiting);
      do {
        again = false;
        const answer = await askerOf(data)(key);
        if (!live) return;
        const why = "error" in answer ? answer.error : null;
        // The workspace is still keeping its notes by value, further on with each ask. No answer yet, and no fault.
        if (why === "retry_query" && waits < WAITS) {
          waits += 1;
          waiting = setTimeout(() => void read(), WAIT_MS);
          break;
        }
        waits = 0;
        // Nobody could say, so what is drawn stays. Any other error may mean the rows are no longer the reader's.
        const unsaid = why === "offline" || why === "note_query_unavailable";
        if (!unsaid) shown = "page" in answer ? answer.page.rows.map((row) => row.path) : [];
        setHeld((held) => (unsaid && held?.data === data && held.key === key ? held : { data, key, answer }));
        // Nothing on the reader's device names what they may not see.
        if (why !== null && why !== "refused" && why !== "offline") onError(why);
      } while (again);
      asking = false;
    };
    void read();
    const stop = data.subscribe((paths) => {
      if (paths === null || paths.some((path) => (folder === undefined ? shown.includes(path) : path.startsWith(`${folder}/`)))) void read();
    });
    return () => {
      live = false;
      clearTimeout(waiting);
      stop();
    };
    // `onError` only reports. A new one is no reason to ask again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, folder, key]);
  // Another workspace's rows, or another question's, are never drawn in this one's place.
  return held && held.data === data && held.key === key ? held.answer : null;
}

/** A value in the type its app offers it in, or undefined where the note holds something else. */
function valueAs(type: { list?: boolean } | undefined, value: string | string[] | undefined): string | readonly string[] | undefined {
  if (!type || value === undefined) return undefined;
  if (type.list) return typeof value === "string" ? [value] : value;
  return typeof value === "string" ? value : undefined;
}

type FolderJob<List extends Offered> = keyof List["folders"] & string;
type ActionName<List extends Offered> = keyof List["actions"] & string;
type IndexName<List extends Offered> = keyof List["indexes"] & string;
/** Where a list's rows are: a folder by its job, or an app's index by its public name, which has a dot. */
type Source<List extends Offered> = FolderJob<List> | IndexName<List>;
type Columns<List extends Offered, At extends Source<List>> = (List["folders"] & List["indexes"])[At]["columns"];
type Column<List extends Offered, Job extends Source<List>> = keyof Columns<List, Job> & string;
type Filter<List extends Offered, Job extends Source<List>> = {
  [Name in Column<List, Job>]: Columns<List, Job>[Name] extends { filter: boolean } ? Name : never;
}[Column<List, Job>];
/** What finds a list's rows: the exact value of a column its app offers as a filter, and any other condition beside it. */
type Where<List extends Offered, Job extends Source<List>> =
  { readonly [Key in Column<List, Job>]?: PropertyCondition } &
  { [Name in Filter<List, Job>]: { readonly [Key in Name]: string | undefined } }[Filter<List, Job>];
type ValueOf<Type> = Type extends { list: boolean } ? readonly string[] : string;

/** A row of another app's: only the columns asked for, each missing where the note has none. */
export type OfferedRow<List extends Offered, Job extends Source<List>, Name extends Column<List, Job>> = Readonly<{
  noteId: string;
  path: string;
  properties: { readonly [Key in Name]?: ValueOf<Columns<List, Job>[Key]> };
}>;

/** What a list asks of the rows of `At`, and draws. */
type RowsAsked<List extends Offered, At extends Source<List>, Name extends Column<List, At>> = {
  /**
   * Never everything there: a list on every page must cost what it shows. A value that is undefined, such as the ID
   * of a note with none, matches nothing.
   */
  where: Where<List, At>;
  /** One column. */
  sort?: { readonly [Key in Column<List, At>]?: "asc" | "desc" };
  select: readonly Name[];
  limit: number;
  /** `more` says the rows were cut at the limit. */
  children: (rows: readonly OfferedRow<List, At, Name>[], more: boolean) => ReactNode;
  otherwise?: ReactNode;
};
/** Where its rows are: `folder` by its job, or `index` by its public name. */
type From<List extends Offered, At extends Source<List>> =
  At extends FolderJob<List> ? { folder: At; index?: never } : { index: At; folder?: never };

/** The three parts for one list of offers. Apps import the ones made for `offered.json`, below. A test makes its own. */
export function createParts<const List extends Offered>(offered: List) {
  /** Something drawn only where the workspace has a folder with this job. Needs no app on. */
  function IfFolder({ folder: job, children, otherwise = null }: {
    folder: FolderJob<List>;
    children: ReactNode | ((path: string) => ReactNode);
    otherwise?: ReactNode;
  }): ReactElement {
    const path = useContext(Host)?.folder(job) ?? null;
    if (path === null) return <>{otherwise}</>;
    return <Shown part="folder" name={job} what={path} otherwise={otherwise} draw={() => (typeof children === "function" ? children(path) : children)} />;
  }

  /**
   * The matching rows, drawn only when there are some. A folder's need no app on. An app's index is its own, so its notes,
   * whichever folder they are in, are found only while that app is on.
   */
  function IfRows<At extends Source<List>, const Name extends Column<List, At>>({ folder: job, index, where, sort, select, limit, children, otherwise = null }:
    From<List, At> & RowsAsked<List, At, Name>): ReactElement | null {
    const host = useContext(Host);
    const name: string = (index ?? job)!;
    const folder = job === undefined ? null : (host?.folder(job) ?? null);
    const from = index === undefined ? folder && { folder } : host?.appOn(appOf(index)) ? { offer: index } : null;
    const key = from && questionKey({ ...from, select, limit, where, ...(sort ? { sort } : {}) } as Question);
    const answer = useAnswer(host, folder ?? undefined, key, (why) => host?.onFault({ part: "rows", name, why }));
    if (key && answer === null) return null;
    if (answer === null || !("page" in answer) || answer.page.rows.length === 0) return <>{otherwise}</>;
    const columns = (index === undefined ? offered.folders[name] : offered.indexes[name])?.columns ?? {};
    const rowOf = ({ noteId, path, properties }: NoteRow) => ({
      noteId, path,
      properties: Object.fromEntries(select.map((column) => [column, valueAs(columns[column], properties[column])]).filter(([, value]) => value !== undefined)),
    }) as OfferedRow<List, At, Name>;
    const { rows, nextCursor } = answer.page;
    return <Shown part="rows" name={name} what={answer} otherwise={otherwise} draw={() => children(rows.map(rowOf), nextCursor !== null)} />;
  }

  /** Another app's button, drawn only where that app is on and the reader may use it. The page says where it goes and which note it is on. */
  function IfAction({ id, from, otherwise = null }: { id: ActionName<List>; from: FromNote; otherwise?: ReactNode }): ReactElement {
    const host = useContext(Host);
    const name = currentName(offered, id);
    const may = host && name !== undefined && host.appOn(appOf(name)) && (host.canWrite || offered.actions[name]!.permission === "notes.read");
    const Button = may && Object.hasOwn(host.buttons, name) ? host.buttons[name] : undefined;
    if (!Button) return <>{otherwise}</>;
    return <Shown part="action" name={name!} what={from.path} otherwise={otherwise} draw={() => <Button from={from} />} />;
  }

  return { IfFolder, IfRows, IfAction };
}

export const { IfFolder, IfRows, IfAction } = createParts(offeredByApps);
