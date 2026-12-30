/**
 * A device-local preference for one workspace and folder. Legacy strings
 * and JSON have version zero. The host supplies storage lazily so a blocked
 * browser or a native client can still remember choices for this session.
 */
export function definePreference({ key, version, storage, fallback, decode }) {
  if (!key || key.includes("\u001f") || !Number.isSafeInteger(version) || version < 1) {
    throw new TypeError("Invalid preference key or version");
  }
  const memory = new Map();
  const scope = (workspace, folder) => [key, workspace, folder].join("\u001f");

  function readStored(device, name) {
    const raw = device.getItem(name);
    if (raw == null) return fallback;
    let data;
    try { data = JSON.parse(raw); } catch { data = raw; }
    if (data && typeof data === "object" && ("version" in data || "schemaVersion" in data)) {
      if ("schemaVersion" in data || !Number.isSafeInteger(data.version) || data.version < 1 || data.version > version) {
        throw new TypeError("Unsupported preference version");
      }
      return decode(data.value, data.version);
    }
    return decode(data, 0);
  }

  return {
    read(workspace, folder) {
      const name = scope(workspace, folder);
      if (memory.has(name)) return memory.get(name);
      try {
        const device = storage();
        return device ? readStored(device, name) : fallback;
      } catch {
        return fallback;
      }
    },
    write(workspace, folder, value) {
      const name = scope(workspace, folder);
      const next = decode(value, version);
      if (memory.size >= 128 && !memory.has(name)) memory.delete(memory.keys().next().value);
      memory.set(name, next);
      try {
        const device = storage();
        // Recheck at edit time. A newer client may have saved since render.
        if (!device || JSON.stringify(readStored(device, name)) === JSON.stringify(next)) return;
        device.setItem(name, JSON.stringify({ version, value: next }));
      } catch {
        // Unknown versions and unavailable storage both stay untouched.
      }
    },
    clearMemory() { memory.clear(); },
  };
}
