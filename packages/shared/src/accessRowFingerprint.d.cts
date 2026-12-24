/** Types for `accessRowFingerprint.cjs`; see that file. */
export interface FingerprintGrantee {
  kind: string;
  id?: string;
  role: string;
}
export declare function accessRowText(base: string | null | undefined, grantees: readonly FingerprintGrantee[] | undefined): string;
export declare function accessRowFingerprint(base: string | null | undefined, grantees: readonly FingerprintGrantee[] | undefined): string;
export declare function isAccessRowFingerprint(value: unknown): value is string;
