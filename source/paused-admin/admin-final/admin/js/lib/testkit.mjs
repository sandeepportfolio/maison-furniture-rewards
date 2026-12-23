// Small fakes shared by the unit tests (storage, clock, timers, key store). Not loaded by the admin.
export function memoryStorage(initial = {}) {
  const m = new Map(Object.entries(initial));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    keys: () => [...m.keys()],
    dump: () => Object.fromEntries(m),
  };
}

/** A storage that refuses writes once `limit` characters are stored (a full disk). */
export function tinyStorage(limit) {
  const s = memoryStorage();
  const size = () => Object.values(s.dump()).reduce((n, v) => n + v.length, 0);
  return { ...s, setItem: (k, v) => { const cur = (s.getItem(k) || '').length; if (size() - cur + String(v).length > limit) throw new Error('QuotaExceededError'); s.setItem(k, v); } };
}

/** A clock and timers that only move when told to. */
export function fakeTime(start = 1800000000000) {
  let t = start; let seq = 0; const timers = new Map();
  return {
    now: () => t,
    setTimeout: (fn, ms) => { const id = ++seq; timers.set(id, { at: t + ms, fn }); return id; },
    clearTimeout: (id) => { timers.delete(id); },
    advance(ms) {
      const end = t + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]); t = due[1].at; due[1].fn();
      }
      t = end;
    },
    pendingTimers: () => timers.size,
  };
}

export function memoryKeyStore() {
  let rec;
  return { get: async () => rec, put: async (r) => { rec = r; }, delete: async () => { rec = undefined; }, peek: () => rec };
}

export const json = (status, body, headers = {}) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
