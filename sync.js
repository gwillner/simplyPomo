const keyFor = id => '$' + id;
export const eventId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export function validSession(session) {
  return session && typeof session.id === 'string' && session.id.length > 0 &&
    typeof session.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(session.date) &&
    Number.isInteger(session.minutes) && session.minutes > 0 &&
    typeof session.label === 'string' && typeof session.source === 'string' &&
    (session.start == null || Number.isFinite(session.start)) &&
    (session.recordedAt == null || Number.isFinite(session.recordedAt)) &&
    (session.description == null || typeof session.description === 'string');
}

export function validHabit(habit) {
  return habit && typeof habit.id === 'string' && /^habit:./.test(habit.id) &&
    typeof habit.name === 'string' && habit.name.trim().length > 0 && habit.name.length <= 80 &&
    Number.isFinite(habit.created);
}

export function validCheck(check) {
  return check && typeof check.habit === 'string' && /^habit:./.test(check.habit) &&
    typeof check.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(check.date) &&
    check.id === 'check:' + check.date + ':' + check.habit;
}

// Each synced collection on the state, and the record field that carries its entries.
const collections = [
  { name: 'sessions', field: 'session', valid: validSession },
  { name: 'habits', field: 'habit', valid: validHabit },
  { name: 'checks', field: 'check', valid: validCheck },
];
const collectionOf = item => collections.find(({ field }) => Object.hasOwn(item, field));

export function validOperation(item) {
  if (!item || typeof item.event !== 'string' || !eventId.test(item.event) ||
    typeof item.id !== 'string' || !item.id || !Number.isSafeInteger(item.time) || item.time < 0) return false;
  const present = collections.filter(({ field }) => Object.hasOwn(item, field));
  if (present.length !== 1) return false;
  const [{ field, valid }] = present;
  return item[field] === null || (valid(item[field]) && item[field].id === item.id);
}

export function newer(candidate, current) {
  return !current || candidate.time > current.time ||
    (candidate.time === current.time && candidate.event > current.event);
}

function operation(id, value, time, field = 'session') {
  return { event: crypto.randomUUID(), id, [field]: value, time };
}

export function initializeSync(state) {
  return { ...state, sync: {
    versions: {},
    pending: collections.flatMap(({ name, field }) =>
      (state[name] ?? []).map(entry => operation(entry.id, entry, 0, field))),
  } };
}

export function restoreBackup(state, backup) {
  if (backup?.format !== 'simplyPomo-history-v1' || !Array.isArray(backup.sessions) ||
    !backup.sessions.every(validSession)) throw new Error('This is not a simplyPomo history backup.');
  const existing = new Set(state.sessions.map(session => session.id));
  const added = [];
  for (const session of backup.sessions) {
    if (existing.has(session.id) || state.sync?.versions[keyFor(session.id)]) continue;
    existing.add(session.id);
    added.push(session);
  }
  if (!added.length) return state;
  const labels = [...new Set([...state.settings.labels, ...added.map(session => session.label).filter(Boolean)])];
  const next = { ...state, sessions: [...state.sessions, ...added], settings: { ...state.settings, labels } };
  if (state.sync) next.sync = { ...state.sync,
    pending: [...state.sync.pending, ...added.map(session => operation(session.id, session, 0))] };
  return next;
}

export function queueChanges(previous, next, now = Date.now()) {
  if (!previous?.sync) return next;
  const { versions, pending } = previous.sync;
  const latestPending = new Map(pending.map(item => [item.id, item.time]));
  const changes = [];
  for (const { name, field } of collections) {
    if (previous[name] === next[name]) continue;
    const before = new Map((previous[name] ?? []).map(entry => [entry.id, entry]));
    const after = new Map((next[name] ?? []).map(entry => [entry.id, entry]));
    const queue = (id, value) => changes.push(operation(id, value, Math.max(now,
      (versions[keyFor(id)]?.time ?? 0) + 1, (latestPending.get(id) ?? 0) + 1), field));
    for (const [id, entry] of after) {
      const former = before.get(id);
      if (entry !== former && JSON.stringify(entry) !== JSON.stringify(former)) queue(id, entry);
    }
    for (const id of before.keys()) {
      if (!after.has(id)) queue(id, null);
    }
  }
  return changes.length ? { ...next, sync: { versions, pending: [...pending, ...changes] } } : next;
}

export function mergeHistory(state, remote, acknowledged) {
  const versions = { ...state.sync.versions };
  const remaining = state.sync.pending.filter(item => !acknowledged.has(item.event));
  const entries = new Map(collections.map(({ name }) =>
    [name, new Map((state[name] ?? []).map(entry => [entry.id, entry]))]));
  const changed = new Set();
  const winners = new Map();
  for (const item of [...remote, ...state.sync.pending]) {
    if (newer(item, winners.get(item.id))) winners.set(item.id, item);
  }
  for (const item of winners.values()) {
    const key = keyFor(item.id);
    if (!newer(item, versions[key])) continue;
    versions[key] = { time: item.time, event: item.event };
    const collection = collectionOf(item);
    if (!collection) continue;
    const { name, field } = collection;
    const current = entries.get(name);
    if (item[field]) {
      if (JSON.stringify(current.get(item.id)) !== JSON.stringify(item[field])) {
        current.set(item.id, item[field]);
        changed.add(name);
      }
    } else if (current.delete(item.id)) changed.add(name);
  }
  const next = { ...state, sync: { versions, pending: remaining } };
  for (const name of changed) next[name] = [...entries.get(name).values()];
  const labels = new Set(state.settings.labels);
  for (const session of next.sessions) {
    if (session.label) labels.add(session.label);
  }
  if (labels.size !== state.settings.labels.length) next.settings = { ...state.settings, labels: [...labels] };
  return next;
}
