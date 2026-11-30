"use strict";
/**
 * An action's argument line, as orient's manual says it and Tex's six-tool turn writes a call out: read from the
 * action's own table entry (`toolActions.cjs`) and the schema of the tool that carries it. Pure over its inputs; the
 * gateway (`orient/manual.js`) passes its live carrier, Tex the one its catalog holds (`toolCatalog.cjs`).
 */
const { ACTIONS } = require("./toolActions.cjs");

/** A JSON Schema property as a short type: `string`, `"a"|"b"`, `string[]`, `{a, b}`. */
function typeOf(schema) {
  if (!schema || typeof schema !== "object") return "any";
  if (Array.isArray(schema.enum)) return schema.enum.map((value) => JSON.stringify(value)).join("|");
  const options = schema.oneOf || schema.anyOf;
  if (Array.isArray(options)) return [...new Set(options.map(typeOf))].join("|");
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  return types
    .map((type) => {
      if (type === "array") return `${typeOf(schema.items)}[]`;
      if (type === "object" && schema.properties && Object.keys(schema.properties).length) {
        const required = new Set(schema.required || []);
        const keys = Object.keys(schema.properties).map((key) => (required.has(key) ? `${key}*` : key));
        return `{${keys.join(", ")}}`;
      }
      return type || "any";
    })
    .join("|");
}

/**
 * A property list as `name*: type · name: type`, `*` marking the required ones.
 * Shared by the tool lines below and orient's manual of actions.
 *
 * @param {Record<string, object>} properties
 * @param {string[]} [required]
 * @param {string[]} [skip] names left out
 */
function argumentsLine(properties = {}, required = [], skip = []) {
  const needed = new Set(required);
  const left = new Set(skip);
  const args = Object.entries(properties)
    .filter(([name]) => !left.has(name))
    .map(([name, schema]) => `${name}${needed.has(name) ? "*" : ""}: ${typeOf(schema)}`);
  return args.length ? args.join(" · ") : "none";
}

/** Top-level fields of a `write` call that name a note. */
const NOTE_FIELDS = ["path", "content", "expected_etag"];

/** Fields every tool takes that are addressing, not an action's own argument. */
const ADDRESSING = ["context", "mailbox"];

/** A probe call, to read which top-level fields and nested argument an action's `take` produces. */
const PROBE = { path: "p", content: "c", expected_etag: "e", args: {} };

/**
 * What an action's `take` puts where, read by running it once on a probe.
 * A `nested` action (comment, mail, upload, website, api) returns its own
 * arguments under one key; a note action keeps the note fields at the top;
 * a plain one returns its arguments unchanged.
 */
function shapeOf(entry, carrier = null) {
  const produced = entry.take(PROBE) || {};
  const keys = Object.keys(produced);
  // A note field the carrying tool does not take is not one to send at all.
  const takes = carrier?.inputSchema?.properties || {};
  return {
    note: NOTE_FIELDS.filter((field) => keys.includes(field) && Object.hasOwn(takes, field)),
    nested: keys.find((key) => !NOTE_FIELDS.includes(key)) ?? null,
  };
}

/** Every nested argument key any action uses: they are sub-objects, never top-level tool arguments. */
const NESTED_KEYS = new Set(
  Object.values(ACTIONS).flatMap((table) =>
    Object.values(table)
      .map((entry) => shapeOf(entry).nested)
      .filter(Boolean)
  )
);

/**
 * The argument list an action takes, from its carrying tool's schema: the
 * advertised one, or `carrier` where the caller holds its own definition
 * (the texting assistant's, `agent/sixTools.js`).
 */
function actionArguments(entry, carrier = entry.carrier ?? null) {
  const schema = carrier?.inputSchema || {};
  const { nested } = shapeOf(entry, carrier);
  if (nested) {
    const sub = schema.properties?.[nested];
    // A list (upload's files) travels as `args.files`, see `tools/v2/actions.js`.
    if (sub?.type === "array") return argumentsLine({ files: sub }, ["files"]);
    return argumentsLine(sub?.properties || {}, sub?.required || []);
  }
  // Fields the action keeps at the top level are said there, not here; a
  // `manage` action has no top level, so its path is one of its args.
  return argumentsLine(schema.properties || {}, schema.required || [], [
    ...ADDRESSING,
    ...shapeOf(entry, carrier).note,
    ...NESTED_KEYS,
  ]);
}

module.exports = { ADDRESSING, NESTED_KEYS, NOTE_FIELDS, actionArguments, argumentsLine, shapeOf, typeOf };
