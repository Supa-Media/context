// Structural checks only. Resolve ownership, sources, versions and grants in the receiving store.
const id = x => typeof x === 'string' && x.length <= 512 && !!x.trim()
const words = x => typeof x === 'string' && x.length <= 32000 && !!x.trim()
const count = x => Number.isSafeInteger(x) && x >= 0
const optional = check => x => x === undefined || check(x)
const list = check => x => Array.isArray(x) && x.length <= 100 && x.every(check)
function shape(x, fields) {
  return !!x && typeof x === 'object' && !Array.isArray(x) &&
    Object.keys(x).every(key => Object.hasOwn(fields, key)) &&
    Object.entries(fields).every(([key, check]) => check(Object.hasOwn(x, key) ? x[key] : undefined))
}
const validRef = x => shape(x, {storeId:id, id, version:optional(id)})
const validFence = x => shape(x, {
  thread:validRef, requestId:id, revision:count, ownerEpoch:count,
  part:optional(p => shape(p, {id, generation:count})),
})
function validChecklist(items) {
  return list(item => shape(item, {
    id, text:words, evidence:optional(list(validRef)),
    state:s => ['todo','doing','done','blocked'].includes(s),
    ...(item?.state === 'blocked' ? {blocker:words} : {}),
  }))(items) && new Set(items.map(i => i.id)).size === items.length
}
function destination(x) {
  return x?.mode === 'reuse' ? shape(x, {mode:m => m === 'reuse', thread:validRef}) :
    shape(x, {mode:m => m === 'create', title:id, sourceBinding:validRef, project:optional(validRef)})
}
function validCommand(x) {
  const common = {v:v => v === 1, commandId:id, op:id}
  const target = validFence
  switch (x?.op) {
    case 'start':
      return shape(x, {...common, origin:validRef, intentId:id, instructions:words, destination})
    case 'thread_status':
      return shape(x, {...common, target, expectedChecklistRevision:count, items:validChecklist})
    case 'revise': case 'steer':
      return shape(x, {...common, target, instructions:words, source:validRef})
    case 'pause': case 'cancel': case 'resume': case 'restart':
      return shape(x, {...common, target, reason:words})
    case 'fork':
      return shape(x, {...common, thread:validRef, expectedRevision:count, selected:list(validRef), destination:validRef})
    default: return false
  }
}
const validEvent = x => shape(x, {
  v:v => v === 1, eventId:id, thread:validRef, sequence:count,
  at:t => id(t) && t.endsWith('Z') && Number.isFinite(Date.parse(t)),
  kind:k => ['message','correction','progress','checklist','schedule','report','pause','resume','restart','cancel','handoff','failure','receipt'].includes(k),
  actor:validRef, source:validRef, audience:validRef, requestId:optional(id), executionId:optional(id),
})
const validEffect = x => shape(x, {
  operationId:id, target:validFence, purpose:p => ['ack','update','final','action'].includes(p),
  outcomeId:id, destination:validRef, payload:validRef, receipt:optional(validRef),
  state:s => ['queued','sending','confirmed','uncertain','void'].includes(s),
})
module.exports = {validRef, validFence, validChecklist, validCommand, validEvent, validEffect}
