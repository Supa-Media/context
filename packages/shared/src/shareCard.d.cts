import type { TexPose } from "./texShared/ink/texPoses.cjs";
export function notePose(title: string): TexPose;
export function shareCardNameOf(kind: "note" | "folder" | "form", title: string): string;
export function coverVersion(leaf: string): string;
