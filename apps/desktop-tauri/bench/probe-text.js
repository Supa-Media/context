// Runs in the page before its own scripts and counts the text, bytes and long
// lists that pass through it: what is parsed, written, received and stored, by the place
// in the code that asked. Sizes and code positions only, never a value, a note
// path or an address with a name in it.
//
// The answer is kept under one key in localStorage, for a reader outside the
// page: CONTEXT_DESKTOP_INIT_SCRIPT takes this file in a debug build.
(() => {
  if (window.top !== window || window.__textProbe) return;
  const BIG = 64 * 1024;
  const started = performance.now();
  const kinds = {};
  const callers = {};
  const lists = {};
  const time = {};
  const bucket = () => Math.floor((performance.now() - started) / 5000) * 5;
  // The two nearest places in the page's code, as chunk:line:column.
  const where = () => {
    const lines = (new Error().stack || "").split("\n").slice(2);
    const at = lines.map((l) => l.match(/([^@/]*)@?.*?\/?([\w[\]-]+?)(?:-[0-9a-f]{32})?\.js:(\d+):(\d+)/)).filter(Boolean);
    return at.slice(0, 4).map((m) => `${m[2]}:${m[3]}:${m[4]}`).join(" < ") || "native";
  };
  const note = (kind, size) => {
    const k = (kinds[kind] ??= { n: 0, total: 0, max: 0 });
    k.n += 1;
    k.total += size;
    if (size > k.max) k.max = size;
    const t = (time[bucket()] ??= {});
    t[kind] = (t[kind] ?? 0) + size;
    if (size < BIG) return;
    const c = (callers[`${kind} ${where()}`] ??= { n: 0, total: 0, max: 0, first: Math.round(performance.now() - started) });
    c.n += 1;
    c.total += size;
    if (size > c.max) c.max = size;
  };
  const wrap = (owner, name, kind, size) => {
    const real = owner && owner[name];
    if (typeof real !== "function") return;
    owner[name] = function (...args) {
      const out = real.apply(this, args);
      const count = (value) => {
        try {
          const n = size(value, args, this);
          if (n > 0) note(kind, n);
        } catch {}
        return value;
      };
      return out instanceof Promise ? out.then(count) : count(out);
    };
  };
  const length = (value) => (typeof value === "string" ? value.length : (value?.byteLength ?? value?.size ?? 0));
  wrap(JSON, "parse", "json.parse", (_, [text]) => length(text));
  wrap(JSON, "stringify", "json.stringify", length);
  wrap(Response.prototype, "text", "response.text", length);
  wrap(Response.prototype, "arrayBuffer", "response.arrayBuffer", length);
  wrap(Response.prototype, "blob", "response.blob", length);
  wrap(Response.prototype, "json", "response.json", (_, __, self) => Number(self.headers.get("content-length")) || 1);
  wrap(TextDecoder.prototype, "decode", "decode", length);
  wrap(TextEncoder.prototype, "encode", "encode", length);
  wrap(Array.prototype, "join", "join", (value) => (value.length >= BIG ? value.length : 0));
  wrap(Storage.prototype, "setItem", "localStorage.set", (_, [, value]) => length(value));
  wrap(Storage.prototype, "getItem", "localStorage.get", length);
  wrap(WebSocket.prototype, "send", "socket.send", (_, [data]) => length(data));
  wrap(window, "structuredClone", "clone", () => 1);
  const RealSocket = window.WebSocket;
  window.WebSocket = class extends RealSocket {
    constructor(...args) {
      super(...args);
      super.addEventListener("message", (event) => note("socket.message", length(event.data)));
    }
  };
  for (const name of ["ArrayBuffer", "Uint8Array", "Uint32Array", "Float32Array", "Float64Array"]) {
    window[name] = new Proxy(window[name], {
      construct(target, args, like) {
        const made = Reflect.construct(target, args, like);
        if (made.byteLength >= BIG && !(args[0] instanceof ArrayBuffer)) note(name, made.byteLength);
        return made;
      },
    });
  }
  // A long list copied or walked: what it costs is an object or a pointer an
  // item, which no count of text shows. Sizes here are items, not bytes.
  const LONG = 1000;
  const long = (kind, items) => {
    if (items < LONG) return;
    const c = (lists[`${kind} ${where()}`] ??= { n: 0, items: 0, max: 0, first: Math.round(performance.now() - started), last: 0 });
    c.n += 1;
    c.items += items;
    c.last = Math.round(performance.now() - started);
    if (items > c.max) c.max = items;
  };
  for (const name of ["map", "filter", "slice", "concat", "sort", "flatMap", "reduce", "forEach", "find", "some", "every", "values", Symbol.iterator]) {
    const real = Array.prototype[name];
    Object.defineProperty(Array.prototype, name, {
      configurable: true,
      writable: true,
      value(...args) {
        if (this.length >= LONG) long(`array.${String(name)}`, this.length);
        return real.apply(this, args);
      },
    });
  }
  for (const Kind of [Map, Set]) {
    for (const name of ["entries", "keys", "values", "forEach", Symbol.iterator]) {
      const real = Kind.prototype[name];
      Object.defineProperty(Kind.prototype, name, {
        configurable: true,
        writable: true,
        value(...args) {
          if (this.size >= LONG) long(`${Kind.name}.${String(name)}`, this.size);
          return real.apply(this, args);
        },
      });
    }
  }
  for (const name of ["keys", "values", "entries", "assign", "fromEntries"]) {
    const real = Object[name];
    Object[name] = (...args) => {
      const out = real(...args);
      if (name === "keys" || name === "values" || name === "entries") {
        if (out.length >= LONG) long(`Object.${name}`, out.length);
      }
      return out;
    };
  }
  const listed = () =>
    Object.fromEntries(Object.entries(lists).sort(([, a], [, b]) => b.items - a.items).slice(0, 60));
  const top = () =>
    Object.fromEntries(Object.entries(callers).sort(([, a], [, b]) => b.total - a.total).slice(0, 60));
  const setItem = RealSocket && Storage.prototype.setItem;
  window.__textProbe = () => ({
    seconds: Math.round((performance.now() - started) / 1000),
    elements: document.getElementsByTagName("*").length,
    kinds,
    time,
    callers: top(),
    lists: listed(),
  });
  setInterval(() => {
    try {
      setItem.call(localStorage, "__textProbe", JSON.stringify(window.__textProbe()));
    } catch {}
  }, 5000);
})();
