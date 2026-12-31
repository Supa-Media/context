export declare const personalGrants: {
  readonly side: "person";
  readonly topic: "grant_list";
  byWorkspace(answer: unknown): { grants: PersonalGrant[]; missing: ReadonlySet<string> } | undefined;
  read(answer: unknown): PersonalGrant[] | undefined;
};
type PersonalGrant = {
    grantId: string;
    workspaceId: string;
    clientId: string;
    clientName?: string;
    scopes: string[];
    status: "active";
    isMine: true;
    isMachine: boolean;
    lastUsedAt?: number;
};
