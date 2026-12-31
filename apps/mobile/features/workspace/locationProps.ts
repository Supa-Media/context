export type WorkspaceLocationId = "cloud" | "mac";

export interface LocationProps {
  embedded?: boolean;
  busy?: boolean;
  action?: string;
  message?: string;
  onLeave?: () => void;
  value: WorkspaceLocationId;
  onChange: (value: WorkspaceLocationId) => void;
  onContinue: () => void;
}
