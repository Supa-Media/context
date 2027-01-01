import { useRef, useState, type ReactNode } from "react";
import { Button } from "../../../../design/components/Button";
import { Dialog, DialogActions } from "../../../../design/components/Dialog";
import { TextField } from "../../../../design/components/Input";
import { newSeatId, problemWith, type OrgEdit } from "../edits";
import { HolderFace } from "../HolderFace";
import { areaIn, seatIn, type OrgHolder } from "../model";
import { holderWords, useOrg } from "../orgUi";
import { nameTaken } from "./menuActs";
import { PickBox } from "./PickBox";
import { AreaPicker, HolderPicker, insideSaid, SeatPicker } from "./pickers";
import { useDialogEscape } from "./useDialogEscape";

const FACE = 20;

/** "Add a position" and "Add an area": a name, where it goes, and whose it is. Once added, its panel opens. */
export function AddDialog({ asked }: { asked: { what: "seat" | "area"; parent: string | null; seat?: string } }) {
  return asked.what === "seat" ? <AddSeat under={asked.parent} /> : <AddArea inside={asked.parent} {...(asked.seat === undefined ? {} : { seat: asked.seat })} />;
}

function AddSeat({ under }: { under: string | null }) {
  const ui = useOrg();
  const { model } = ui;
  const [title, setTitle] = useState("");
  const [parent, setParent] = useState(() => seatIn(model, under)?.id ?? (ui.open?.kind === "seat" ? ui.open.id : (ui.team?.id ?? null)));
  const [holder, setHolder] = useState<OrgHolder | null>(null);
  const up = seatIn(model, parent);
  const edit: OrgEdit = { kind: "seat.add", id: newSeatId([ui.base, model], title), title: title.trim(), parent, holder };
  const add = () => {
    if (!ui.edit(edit)) return;
    ui.setAsking(null);
    // A team folded away would hide the one just added to it.
    if (parent !== null && ui.folded.has(parent)) ui.toggleFold(parent);
    if (parent !== null) ui.reveal(parent);
    ui.openPanel({ kind: "seat", id: edit.id });
  };
  return (
    <Form title="Add a position" label="Title" eg="Support lead" name={title} setName={setTitle} problem={() => problemWith(model, edit)} onAdd={add}>
      {(menus) => (
        <>
          <PickBox label="Reports to" value={up?.title ?? "Nobody"} lead={<HolderFace holder={up?.holder ?? null} size={FACE} />} testID="org-add-parent" menu={menus((anchor, close) => <SeatPicker on={parent} anchor={anchor} title="Reports to" onPick={setParent} onClose={close} />)} />
          <PickBox label="Held by" value={holderWords(holder)} lead={<HolderFace holder={holder} size={FACE} />} testID="org-add-holder" menu={menus((anchor, close) => <HolderPicker on={holder?.id ?? null} anchor={anchor} title="Held by" onPick={setHolder} onClose={close} />)} />
        </>
      )}
    </Form>
  );
}

function AddArea({ inside, seat: given }: { inside: string | null; seat?: string }) {
  const ui = useOrg();
  const { model } = ui;
  const [name, setName] = useState("");
  const [parent, setParent] = useState(() => areaIn(model, inside)?.id ?? (inside === null && given === undefined && ui.open?.kind === "area" ? ui.open.id : model.root));
  const [seat, setSeat] = useState(() => given ?? (parent === model.root ? null : areaIn(model, parent)?.seat) ?? ui.team?.id ?? null);
  const [id] = useState(() => ui.newId());
  const by = seatIn(model, seat);
  const add = () => {
    if (seat === null || !ui.edit({ kind: "area.add", id, name: name.trim(), parent, seat })) return;
    ui.setAsking(null);
    if (!ui.show.areas) ui.toggleShow("areas");
    ui.reveal(seat);
    ui.openPanel({ kind: "area", id });
  };
  const problem = () => problemWith(model, { kind: "area.add", id, name, parent, seat: seat ?? "" }) ?? (nameTaken(model, name, parent) ? "There is already an area with this name there." : null);
  return (
    <Form title="Add an area" label="Name" eg="Support" name={name} setName={setName} problem={problem} onAdd={add}>
      {(menus) => (
        <>
          <PickBox label="Inside" value={insideSaid(model, parent)} testID="org-add-parent" menu={menus((anchor, close) => <AreaPicker on={parent} anchor={anchor} title="Inside" onPick={setParent} onClose={close} />)} />
          <PickBox label="Run by" value={by?.title ?? "Pick a position"} lead={<HolderFace holder={by?.holder ?? null} size={FACE} />} testID="org-add-holder" menu={menus((anchor, close) => <SeatPicker on={seat} anchor={anchor} title="Run by" onPick={setSeat} onClose={close} />)} />
        </>
      )}
    </Form>
  );
}

type DrawMenu = Parameters<typeof PickBox>[0]["menu"];

function Form({ title, label, eg, name, setName, problem, onAdd, children }: {
  title: string;
  label: string;
  eg: string;
  name: string;
  setName: (name: string) => void;
  problem: () => string | null;
  onAdd: () => void;
  /** The boxes under the name; each hands its menu through `menus`, so Escape knows one is open. */
  children: (menus: (draw: DrawMenu) => DrawMenu) => ReactNode;
}) {
  const ui = useOrg();
  const [wrong, setWrong] = useState<string | null>(null);
  const over = useRef(false);
  const menus = (draw: DrawMenu): DrawMenu => (anchor, close) => {
    over.current = true;
    return draw(anchor, () => {
      over.current = false;
      close();
    });
  };
  const close = () => ui.setAsking(null);
  const shut = useDialogEscape(() => over.current, close);
  const add = () => {
    if (name.trim() === "") return;
    const why = problem();
    if (why === null) onAdd();
    else setWrong(why);
  };
  return (
    <Dialog title={title} onClose={shut} testID="org-add-dialog">
      <TextField
        label={label}
        size="md"
        value={name}
        autoFocus
        placeholder={eg}
        onChangeText={(next) => {
          setName(next);
          setWrong(null);
        }}
        onSubmitEditing={add}
        {...(wrong === null ? {} : { error: wrong })}
        testID="org-add-name"
      />
      {children(menus)}
      <DialogActions>
        <Button kind="quiet" label="Cancel" onPress={close} testID="org-add-cancel" />
        <Button kind="primary" label="Add it" disabled={name.trim() === ""} onPress={add} testID="org-add-done" />
      </DialogActions>
    </Dialog>
  );
}
