import type { NeedsMore, Nothing } from "../needsMore";
import { createElement, type ComponentProps } from "react";
import type { NoteEditorProps } from "@context/mail/host/notes";
import { ConflictResolver as Resolver } from "../../files/ConflictResolverEntry";
import { NoteEditor as Editor } from "../../files/NoteEditor";

// The room and comment state are handed back unchanged. Check every other Mail prop here.
type Carried = Pick<ComponentProps<typeof Editor>, "presence" | "texInNote">;
export function NoteEditor(props: NoteEditorProps & Carried) {
  return createElement(Editor, props);
}

export function ConflictResolver(props: ComponentProps<typeof Resolver>) {
  return createElement(Resolver, props);
}

type Fits<Host extends Contract, Contract> = Host;
export type HostEditor = Fits<typeof import("./editor"), typeof import("@context/mail/host/editor")>;
export type HostEditorAsks = Nothing<NeedsMore<typeof import("./editor"), typeof import("@context/mail/host/editor")>>;
