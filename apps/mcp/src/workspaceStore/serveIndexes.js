/** The calls an index object answers. An index object is never a workspace, so none of these pins one. */

import { isGrantInboxCall, serveGrantInbox } from "./grantInbox.js";
import { isPhoneIndexCall, servePhoneIndex } from "./phoneIndex.js";
import { isRedMainCall, serveRedMainIndex } from "./redMainIndex.js";
import { isShareIndexCall, serveShareIndex } from "./shareTokens.js";
import { isTokenIndexCall, serveTokenIndex } from "./tokenIndex.js";

const INDEXES = [
  [isTokenIndexCall, serveTokenIndex],
  [isRedMainCall, serveRedMainIndex],
  [isShareIndexCall, serveShareIndex],
  [isPhoneIndexCall, servePhoneIndex],
  [isGrantInboxCall, serveGrantInbox],
];

export const isIndexCall = (op) => INDEXES.some(([is]) => is(op));

export const serveIndex = (sql, op, fields) => INDEXES.find(([is]) => is(op))[1](sql, op, fields);
