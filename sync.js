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

export function validOperation(item) {
  return item && typeof item.event === 'string' && eventId.test(item.event) &&
    typeof item.id === 'string' && item.id && Number.isSafeInteger(item.time) && item.time >= 0 &&
    (item.session === null || (validSession(item.session) && item.session.id === item.id));
}

export function newer(candidate, current) {
  return !current || candidate.time > current.time ||
    (candidate.time === current.time && candidate.event > current.event);
}

function operation(id, session, time) {
  return { event: crypto.randomUUID(), id, session, time };
}

export function initializeSync(state) {
  return { ...state, sync: {
    versions: {},
    pending: state.sessions.map(session => operation(session.id, session, 0)),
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

export function queueSessionChanges(previous, next, now = Date.now()) {
  if (!previous?.sync || previous.sessions === next.sessions) return next;
  const { versions, pending } = previous.sync;
  const before = new Map(previous.sessions.map(session => [session.id, session]));
  const after = new Map(next.sessions.map(session => [session.id, session]));
  const latestPending = new Map(pending.map(item => [item.id, item.time]));
  const changes = [];
  const queue = (id, session) => changes.push(operation(id, session, Math.max(now,
    (versions[keyFor(id)]?.time ?? 0) + 1, (latestPending.get(id) ?? 0) + 1)));
  for (const [id, session] of after) {
    if (session !== before.get(id)) queue(id, session);
  }
  for (const id of before.keys()) {
    if (!after.has(id)) queue(id, null);
  }
  return { ...next, sync: { versions, pending: [...pending, ...changes] } };
}

export function mergeHistory(state, remote, acknowledged) {
  const versions = { ...state.sync.versions };
  const remaining = state.sync.pending.filter(item => !acknowledged.has(item.event));
  const sessions = new Map(state.sessions.map(session => [session.id, session]));
  const winners = new Map();
  for (const item of [...remote, ...state.sync.pending]) {
    if (newer(item, winners.get(item.id))) winners.set(item.id, item);
  }
  let changed = false;
  for (const item of winners.values()) {
    const key = keyFor(item.id);
    if (!newer(item, versions[key])) continue;
    versions[key] = { time: item.time, event: item.event };
    if (item.session) {
      if (JSON.stringify(sessions.get(item.id)) !== JSON.stringify(item.session)) {
        sessions.set(item.id, item.session);
        changed = true;
      }
    } else if (sessions.delete(item.id)) changed = true;
  }
  const labels = new Set(state.settings.labels);
  for (const session of sessions.values()) {
    if (session.label) labels.add(session.label);
  }
  return { ...state, sessions: changed ? [...sessions.values()] : state.sessions,
    settings: labels.size === state.settings.labels.length ? state.settings : { ...state.settings, labels: [...labels] },
    sync: { versions, pending: remaining } };
}
