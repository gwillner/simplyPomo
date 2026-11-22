export const defaults = {
  focus: 25, rest: 5, sound: true, birth: '', horizon: 80, goal: 0, labels: [],
};
export const pad = value => String(value).padStart(2, '0');
export const dateKey = (date = new Date()) =>
  [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-');
export const fromKey = key => new Date(key + 'T12:00:00');
export const plusDays = (date, count) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + count, 12);
export const monthStart = (date, offset = 0) =>
  new Date(date.getFullYear(), date.getMonth() + offset, 1, 12);
export const monday = date => plusDays(date, -((date.getDay() + 6) % 7));
export const anniversary = (date, years) => {
  const year = date.getFullYear() + years;
  const month = date.getMonth();
  return new Date(year, month, Math.min(date.getDate(), new Date(year, month + 1, 0).getDate()), 12);
};
const calendarTime = date => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
export const daysBetween = (a, b) => Math.round((calendarTime(b) - calendarTime(a)) / 86400000);
export const inRange = (sessions, start, end) => {
  const first = dateKey(start);
  const last = dateKey(end);
  return sessions.filter(session => session.date >= first && session.date < last);
};
export const totalMinutes = sessions => sessions.reduce((sum, session) => sum + session.minutes, 0);

export function advance(state, now) {
  let { timer } = state;
  if (!timer?.end || now < timer.end) return state;
  if (timer.phase === 'break') return { ...state, timer: null };

  const completedAt = timer.end;
  const session = {
    id: timer.id, date: dateKey(new Date(completedAt)), start: timer.start,
    minutes: timer.minutes, label: timer.label, source: 'timer',
  };
  const sessions = state.sessions.some(entry => entry.id === session.id)
    ? state.sessions : [...state.sessions, session];
  const duration = timer.breakMinutes * 60000;
  const end = completedAt + duration;
  timer = now < end ? { phase: 'break', duration, end } : null;
  return { ...state, sessions, timer };
}

export function sessionCsv(sessions) {
  const quote = value => '"' + String(value ?? '').replaceAll('"', '""') + '"';
  const safeLabel = label => /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(label) ? "'" + label : label;
  const timestamp = session => session.recordedAt ?? session.start ?? 0;
  const rows = [...sessions].sort((a, b) => a.date.localeCompare(b.date) || timestamp(a) - timestamp(b));
  return ['date,start_time,focus_minutes,label,source,description,recorded_at', ...rows.map(session => {
    const start = session.start ? new Date(session.start) : null;
    const time = start ? [start.getHours(), start.getMinutes(), start.getSeconds()].map(pad).join(':') : '';
    return [session.date, time, session.minutes, safeLabel(session.label), session.source,
      safeLabel(session.description ?? ''), session.recordedAt ? new Date(session.recordedAt).toISOString() : '']
      .map(quote).join(',');
  })].join('\r\n') + '\r\n';
}

function csvRows(input) {
  const source = input.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cursor = 0;
  const field = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|[\r\n]|$)/y;
  while (cursor < source.length) {
    field.lastIndex = cursor;
    const match = field.exec(source);
    if (!match || field.lastIndex === cursor) throw new Error('The CSV contains a malformed field.');
    row.push(match[1] === undefined ? match[2] : match[1].replaceAll('""', '"'));
    cursor = field.lastIndex;
    if (match[3] !== ',') {
      if (row.some(value => value.trim())) rows.push(row);
      row = [];
    }
  }
  if (row.length) rows.push([...row, '']);
  return rows;
}

export function importPomodoros(input, existing, today = dateKey()) {
  const [header = [], ...rows] = csvRows(input);
  const names = header.map(name => name.trim().toLowerCase());
  const columns = ['created', 'category', 'description', 'amount', 'duration'].map(name => names.indexOf(name));
  if (columns.includes(-1)) {
    throw new Error('Expected a CSV with Created, Category, Description, Amount, and Duration columns.');
  }
  const ids = new Set(existing.map(session => session.id));
  const sessions = [];
  let duplicates = 0;
  let invalid = 0;
  for (const row of rows) {
    const [created, category, description, count, duration] = columns.map(index => row[index]?.trim() ?? '');
    const recorded = new Date(created);
    const amount = Number(count);
    const minutes = Number(duration);
    if (row.length !== header.length || !/^\d{4}-\d{2}-\d{2}T/.test(created) ||
      !Number.isFinite(recorded.getTime()) || !Number.isInteger(amount) || amount < 1 || amount > 1000 ||
      !Number.isInteger(minutes) || minutes < 1 || minutes > 240) {
      invalid++;
      continue;
    }
    const date = dateKey(recorded);
    if (date > today) {
      invalid++;
      continue;
    }
    const label = category || description;
    for (let index = 0; index < amount; index++) {
      const id = 'csv:' + JSON.stringify([created, category, description, minutes, index]);
      if (ids.has(id)) {
        duplicates++;
        continue;
      }
      ids.add(id);
      sessions.push({ id, date, start: null, recordedAt: recorded.getTime(),
        minutes, label, description, source: 'import' });
    }
  }
  return { sessions, duplicates, invalid };
}

