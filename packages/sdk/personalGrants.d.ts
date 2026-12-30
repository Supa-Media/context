export declare const personalGrants: {
  readonly side: "person";
  readonly topic: "grant_list";
  read(answer: unknown): Array<{
    grantId: string;
    workspaceId: string;
    clientId: string;
    clientName?: string;
    scopes: string[];
    status: "active";
    isMine: true;
    isMachine: boolean;
    lastUsedAt?: number;
  }> | undefined;
};
