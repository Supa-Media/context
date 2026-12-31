export interface LocationProps {
  deviceSharing: boolean;
  onLeave: () => void;
  onCloud: () => void;
  openLocal: () => Promise<void>;
}
