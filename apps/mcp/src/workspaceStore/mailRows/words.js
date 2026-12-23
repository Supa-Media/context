/** What a message says: its words without the tags a line starts with, which the thread's topic and sides already show. */
export const spoken = (text) => text.replace(/^\[topic: [^\]\n]*\](?: |$)/, "").replace(/^\[also: role:[^\]\n]*\](?: |$)/, "").replace(/^\[approval\](?: |$)/, "");
