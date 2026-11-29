import {
  defaults, pad, dateKey, fromKey, plusDays, monthStart, monday, anniversary,
  daysBetween, inRange, totalMinutes, advance, sessionCsv, importPomodoros,
} from './model.js';
import { initializeSync, mergeHistory, queueChanges, restoreBackup } from './sync.js';

const storageKey = 'simplyPomo.v1';
const main = document.querySelector('#main');
const nav = document.querySelector('#nav');
const dialog = document.querySelector('#dialog');
const announcement = document.querySelector('#announcement');
const syncStatus = document.querySelector('#sync-status');
const hosted = document.body.dataset.hosted === 'true';
const shell = document.querySelector('#app-shell');
const accessGate = document.querySelector('#access-gate');
const accessForm = document.querySelector('#access-form');
const accessField = document.querySelector('#access-key');
const accessMessage = document.querySelector('#access-message');
const unlockButton = accessForm.querySelector('button');
const accessStorage = 'simplyPomo.accessKey';
let accessKey = '';
let unlocked = !hosted;
let syncBusy = false;
let syncWake;
const icons = {
  today: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  logbook: '<path d="M12 6C9 3 5 4 2 4v15c4 0 7 0 10 2 3-2 6-2 10-2V4c-3 0-7-1-10 2Zm0 0v15"/>',
  habits: '<rect x="3.5" y="3.5" width="17" height="17" rx="4.5"/><path d="m8 12.2 2.8 2.8L16 9.5"/>',
  progress: '<path d="M3 3v18h18M8 16v-4m5 4V6m5 10V9"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2m10-10 2-2"/><circle cx="12" cy="12" r="7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  play: '<path d="m9 5 11 7-11 7z" fill="currentColor" stroke="none"/>',
  left: '<path d="m14 6-6 6 6 6"/>',
  right: '<path d="m10 6 6 6-6 6"/>',
};
const icon = name => '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + icons[name] + '</svg>';
const pages = { today: 'Today', logbook: 'Logbook', habits: 'Habits', progress: 'Progress' };
const views = { week: 'Week', month: 'Month', half: '6 months', life: 'Life' };
const format = (date, options) => date.toLocaleDateString('en-GB', options);
const shortDate = date => format(date, { day: 'numeric', month: 'short' });
const fullDate = date => format(date, { day: 'numeric', month: 'long', year: 'numeric' });
const number = value => value.toLocaleString();
const duration = minutes => minutes < 60 ? minutes + ' min'
  : Math.floor(minutes / 60) + 'h' + (minutes % 60 ? ' ' + (minutes % 60) + 'm' : '');
const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

function readState() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (saved) return { habits: [], checks: [], ...saved };
  } catch {
    announcement.textContent = 'Browser storage is unavailable.';
  }
  return { settings: { ...defaults }, sessions: [], habits: [], checks: [], timer: null, trackingSince: dateKey() };
}
function save(next, queue = true) {
  if (queue) next = queueChanges(state, next);
  state = next;
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
    if (queue && state.sync?.pending.length) {
      showSyncStatus('History waiting to sync');
      scheduleSync();
    }
    return true;
  } catch {
    announcement.textContent = 'Could not save changes to browser storage.';
    return false;
  }
}
let state = readState();
if (!localStorageAvailableEntry()) save(state);

function localStorageAvailableEntry() {
  try { return localStorage.getItem(storageKey) !== null; } catch { return false; }
}

let page = 'today';
let view = 'week';
let offset = 0;
let selectedDay = '';
// Each chart page remembers its own perspective while you move between pages.
const perspectives = {
  logbook: { view: 'week', offset: 0, selectedDay: '' },
  habits: { view: 'month', offset: 0, selectedDay: '' },
};
let chosenLabel = '';
let todayKey = dateKey();
let audio;
let dialogReturn;

function scheduleSync() {
  clearTimeout(syncWake);
  syncWake = setTimeout(syncHistory, 300);
}

function showSyncStatus(message) {
  if (syncStatus.textContent !== message) syncStatus.textContent = message;
}

function accessScreen(message = '') {
  unlocked = false;
  accessKey = '';
  try { sessionStorage.removeItem(accessStorage); } catch { /* Private storage can be disabled. */ }
  if (dialog.open) dialog.close();
  shell.hidden = true;
  accessGate.hidden = false;
  main.replaceChildren();
  accessField.value = '';
  accessMessage.textContent = message;
  document.title = 'simplyPomo';
  accessField.focus();
}

function revealApp() {
  accessGate.hidden = true;
  shell.hidden = false;
  document.querySelector('[data-action="lock"]').hidden = !hosted;
  tick();
  render();
}

async function syncHistory() {
  if (syncBusy || (hosted && !accessKey)) return;
  const key = accessKey;
  const isCurrent = () => !hosted || accessKey === key;
  const credentials = hosted ? { Authorization: 'Bearer ' + key } : {};
  syncBusy = true;
  if (hosted && !unlocked) unlockButton.disabled = true;
  try {
    const response = await fetch('/api/history', { headers: credentials, signal: AbortSignal.timeout(12000) });
    if (!isCurrent()) return;
    if (hosted && response.status === 401) {
      accessScreen('That access key didn’t match.');
      return;
    }
    if (hosted && response.status === 503 && !unlocked) {
      const { error } = await response.json();
      if (!isCurrent()) return;
      const messages = {
        access_key_unconfigured: 'Set a valid SIMPLYPOMO_ACCESS_KEY in Vercel and redeploy.',
        redis_unconfigured: 'Connect Upstash Redis to this Vercel environment and redeploy.',
      };
      accessMessage.textContent = messages[error] || 'History is temporarily unavailable. Try again.';
      return;
    }
    if (!response.ok) throw new Error('History unavailable');
    const { enabled, records } = await response.json();
    if (!isCurrent()) return;
    if (!enabled) {
      if (hosted) throw new Error('History unavailable');
      showSyncStatus(state.sync ? 'History sync off on this device' : '');
      return;
    }
    if (!state.sync && !save(initializeSync(state), false)) throw new Error('History could not be saved');
    const pending = state.sync.pending.slice();
    const acknowledged = new Set();
    for (let index = 0; index < pending.length; index += 100) {
      const batch = pending.slice(index, index + 100);
      const written = await fetch('/api/history', {
        method: 'POST', headers: { ...credentials, 'Content-Type': 'application/json' },
        body: JSON.stringify(batch), signal: AbortSignal.timeout(12000),
      });
      if (!isCurrent()) return;
      if (hosted && written.status === 401) {
        accessScreen('Your access key has changed. Enter the new key.');
        return;
      }
      if (!written.ok || !(await written.json()).enabled) throw new Error('History could not be shared');
      if (!isCurrent()) return;
      for (const item of batch) acknowledged.add(item.event);
    }
    const next = mergeHistory(state, records, acknowledged);
    const changed = ['sessions', 'habits', 'checks', 'settings'].some(name => next[name] !== state[name]);
    if (JSON.stringify(next.sync) !== JSON.stringify(state.sync) || changed) {
      if (!save(next, false)) throw new Error('History could not be saved');
    }
    if (hosted && !unlocked) {
      unlocked = true;
      try { sessionStorage.setItem(accessStorage, key); } catch { /* The key can remain in memory. */ }
      accessField.value = '';
      revealApp();
    } else if (changed) render();
    showSyncStatus(state.sync.pending.length ? 'History waiting to sync'
      : hosted ? 'History synced' : 'History saved to sync folder');
    if (state.sync.pending.length) scheduleSync();
  } catch {
    if (!isCurrent()) return;
    if (hosted && !unlocked) accessMessage.textContent = 'Couldn’t reach your history. Try again.';
    else showSyncStatus('History sync unavailable · retrying');
  } finally {
    syncBusy = false;
    unlockButton.disabled = false;
  }
}

function labelField(id, value = '') {
  const options = state.settings.labels.map(label => '<option value="' + escape(label) + '"></option>').join('');
  return '<div class="label-picker"><label for="' + id + '">Label <span>(optional)</span></label>' +
    '<input id="' + id + '" name="label" list="' + id + '-suggestions" value="' + escape(value) +
    '" placeholder="Type or choose a label" autocomplete="off"><datalist id="' + id + '-suggestions">' +
    options + '</datalist></div>';
}
function normalizeLabel(input, labels) {
  const value = input.trim();
  return labels.find(label => label.toLowerCase() === value.toLowerCase()) ?? value;
}
function rememberLabel(label) {
  const settings = state.settings;
  return label && !settings.labels.includes(label)
    ? { ...settings, labels: [...settings.labels, label] } : settings;
}
const stats = sessions => [
  [number(sessions.length), 'Pomodoros'],
  [duration(totalMinutes(sessions)), 'Focus time'],
  [number(new Set(sessions.map(session => session.date)).size), 'Active days'],
];
const metrics = items => '<dl class="metrics">' + items.map(([value, label]) =>
  '<div><dt>' + label + '</dt><dd>' + value + '</dd></div>').join('') + '</dl>';
function heading(title, subtitle, action = '') {
  return '<div class="page-heading"><div><h1 tabindex="-1">' + title + '</h1><p>' + subtitle + '</p></div>' + action + '</div>';
}
const manualButton = '<button class="button quiet" data-action="manual">' + icon('plus') + ' Log session</button>';
function sessionList(sessions) {
  const sorted = [...sessions].sort((a, b) => (b.recordedAt ?? b.start ?? 0) - (a.recordedAt ?? a.start ?? 0));
  return sorted.length ? '<ul class="sessions">' + sorted.map(session =>
    '<li><span class="session-dot"></span><div><strong>' + escape(session.label || 'Focus session') +
    '</strong><small>' + (session.recordedAt ? 'Imported · ' + new Date(session.recordedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : session.start ? new Date(session.start).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Manual entry') +
    '</small>' + (session.description && session.description !== session.label ? '<small>' + escape(session.description) + '</small>' : '') +
    '</div><span>' + duration(session.minutes) + '</span><button class="text-button" data-edit="' +
    escape(session.id) + '" aria-label="Edit ' + escape(session.label || 'focus session') + '">Edit</button></li>').join('') + '</ul>'
    : '<p class="empty">No sessions logged for this day.</p>';
}
const exams = [
  { name: 'MCVM Presentation Slot 1', date: '2027-01-11' },
  { name: 'Intro to Deep Learning', date: '2027-02-08' },
  { name: 'ML for 3D Geometry', date: '2027-02-12' },
  { name: '3D Scanning & MoCap', date: '2027-02-24' },
  { name: 'Machine Learning (retake)', date: '2027-03-30' },
  { name: 'Robotics (retake)', date: '2027-04-02' },
];
function examPanel() {
  const today = fromKey(todayKey);
  return '<section class="panel exam-panel"><h2>Exams</h2><ul class="exams">' + exams.map(exam => {
    const date = fromKey(exam.date);
    const days = daysBetween(today, date);
    const left = days > 0
      ? '<strong>' + days + (days === 1 ? ' day' : ' days') + '</strong><small>' + (days / 7).toFixed(1) + ' weeks</small>'
      : '<strong>' + (days === 0 ? 'Today' : 'Done') + '</strong>';
    return '<li class="' + (days < 0 ? 'past' : '') + '"><div><span>' + escape(exam.name) + '</span><small>' +
      format(date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) + '</small></div>' +
      '<div class="exam-left">' + left + '</div></li>';
  }).join('') + '</ul></section>';
}
function todayPage() {
  const timer = state.timer;
  const sessions = state.sessions.filter(session => session.date === todayKey);
  const today = fromKey(todayKey);
  const phase = timer?.phase === 'break' ? 'Break' : 'Focus';
  const goal = state.settings.goal;
  return heading('Today', format(today, { weekday: 'long', day: 'numeric', month: 'long' }), manualButton) +
    '<div class="today-layout"><section class="panel timer-panel" aria-label="Pomodoro timer">' +
    '<div class="timer-ring" id="ring"><div class="timer-face"><span class="phase">' +
    '<span class="phase-dot"></span>' + phase + (timer && !timer.end ? ' · Paused' : '') +
    '</span><span class="countdown" id="countdown" role="timer"></span><span class="timer-hint">' +
    (phase === 'Break' ? 'Take a breather' : timer ? 'Focus session' : state.settings.rest + ' min break follows') +
    '</span></div></div><div class="timer-controls">' +
    (timer ? '<button class="button primary" data-action="pause">' + (timer.end ? 'Pause' : 'Resume') +
      '</button><button class="button quiet" data-action="cancel">' + (timer.phase === 'break' ? 'End break' : 'Cancel') + '</button>'
      : '<button class="button primary" data-action="start">' + icon('play') + ' Start focus</button>') +
    '</div>' + (timer ? (timer.label ? '<p class="timer-label">' + escape(timer.label) + '</p>' : '')
      : labelField('label', chosenLabel)) +
    '</section><div class="side-stack"><section class="panel summary-panel"><h2>Daily summary</h2>' +
    metrics(stats(sessions).slice(0, 2)) +
    (goal ? '<p class="goal-text">' + sessions.length + ' of ' + goal + ' daily Pomodoros</p><progress max="' + goal +
      '" value="' + Math.min(goal, sessions.length) + '" aria-label="Daily goal"></progress>' : '') +
    '</section>' + examPanel() + '<section class="panel sessions-panel"><h2>Sessions</h2>' + sessionList(sessions) +
    '</section></div></div>';
}
const pomodoroUnit = { name: 'Pomodoros', chart: 'Daily Pomodoros', active: 'Focus logged', none: 'No sessions' };
const habitUnit = { name: 'habits checked', chart: 'Daily habits checked', active: 'Habits checked', none: 'None checked' };
function indexByDay(entries) {
  const byDay = new Map();
  for (const entry of entries) {
    if (!byDay.has(entry.date)) byDay.set(entry.date, []);
    byDay.get(entry.date).push(entry);
  }
  return byDay;
}
const indexSessions = () => indexByDay(state.sessions);
function dayDot(key, byDay, current, unit) {
  const count = byDay.get(key)?.length ?? 0;
  const status = key > todayKey ? 'future' : count ? 'active' : key < state.trackingSince ? 'untracked' : 'past';
  return '<button type="button" class="day-dot ' + status + (key === todayKey ? ' current' : '') +
    '" data-day="' + key + '" tabindex="' + (key === current ? '0' : '-1') + '" aria-pressed="' + (key === selectedDay) +
    '" aria-label="' + key + ', ' + (status === 'untracked' ? 'not tracked' : status === 'future' ? 'upcoming' : count + ' ' + unit.name) +
    '" title="' + key + (count ? ' · ' + count + ' ' + unit.name : '') + '"></button>';
}
function dotGroup(start, end, byDay, current, label, unit) {
  const dots = [];
  for (let date = start; date < end; date = plusDays(date, 1)) dots.push(dayDot(dateKey(date), byDay, current, unit));
  return '<div class="dot-group"><h3>' + label + '</h3><div class="dots">' + dots.join('') + '</div></div>';
}
function dailyBars(start, end, byDay, monthly, unit, scale = 1) {
  const days = Array.from({ length: daysBetween(start, end) }, (_, index) => plusDays(start, index));
  const max = Math.max(1, scale, ...days.map(date => byDay.get(dateKey(date))?.length ?? 0));
  return '<div class="chart-scroll"><div class="daily-bars' + (monthly ? ' month-bars' : '') +
    '" style="--days:' + days.length + '" role="group" aria-label="' + unit.chart + '">' + days.map(date => {
    const key = dateKey(date);
    const count = byDay.get(key)?.length ?? 0;
    return '<button class="bar-button' + (key === todayKey ? ' current' : '') + '" data-day="' + key +
      '" aria-pressed="' + (key === selectedDay) + '" aria-label="' + fullDate(date) + ', ' + count + ' ' + unit.name +
      '"><span class="bar-track"><span class="bar-fill" style="--height:' +
      (count / max * 100) + '%"><span>' + (monthly && !count ? '' : count) + '</span></span></span>' +
      (monthly ? '' : '<span>' + format(date, { weekday: 'short' }) + '</span>') +
      '<small>' + date.getDate() + '</small></button>';
  }).join('') + '</div></div>';
}
const legend = unit => '<div class="legend"><span><i class="active"></i>' + unit.active + '</span><span><i class="past"></i>' +
  unit.none + '</span><span><i class="untracked"></i>Not tracked</span><span><i class="future"></i>Upcoming</span><span><i class="current"></i>Today</span></div>';
function dayDetail(byDay) {
  if (!selectedDay) return '';
  const sessions = byDay.get(selectedDay) ?? [];
  const note = selectedDay > todayKey ? 'Upcoming day.' :
    !sessions.length && selectedDay < state.trackingSince ? 'This day was before you started tracking.' : '';
  return '<section class="panel detail"><div class="section-heading"><h2>' + fullDate(fromKey(selectedDay)) + '</h2>' +
    (selectedDay <= todayKey ? manualButton : '') + '</div>' +
    (note ? '<p class="empty">' + note + '</p>' : metrics(stats(sessions).slice(0, 2)) + sessionList(sessions)) + '</section>';
}
// The shared Week / Month / 6 months / Life chart used by Logbook and Habits.
function timelinePage({ title, subtitle, action = '', entries, byDay, unit, summary, detail, scale }) {
  const today = fromKey(todayKey);
  const tabs = '<nav class="tabs" aria-label="' + title + ' perspective">' + Object.entries(views).map(([key, label]) =>
    '<button data-view="' + key + '" aria-pressed="' + (key === view) + '">' + label + '</button>').join('') + '</nav>';
  const header = heading(title, subtitle, action) + tabs;
  const footer = '<div id="day-detail">' + detail() + '</div>';

  if (view === 'life') {
    const { birth, horizon } = state.settings;
    if (!birth) return header + '<section class="panel life-setup"><h2>Every day, in perspective</h2>' +
      '<p>Add your date of birth to see one dot for every day, up to the age you choose.</p>' +
      '<button class="button primary" data-action="birth">Set up Life view</button></section>' + footer;
    const start = fromKey(birth);
    const end = anniversary(start, horizon);
    const remaining = Math.max(0, daysBetween(today, end));
    const elapsed = Math.min(daysBetween(start, end), Math.max(0, daysBetween(start, today)));
    const percent = (100 * elapsed / daysBetween(start, end)).toFixed(1);
    const current = selectedDay || (today >= end ? dateKey(plusDays(end, -1)) : todayKey);
    const groups = Array.from({ length: horizon }, (_, year) => dotGroup(
      anniversary(start, year), anniversary(start, year + 1), byDay, current, 'Age ' + year, unit
    ));
    return header + '<section class="panel log-panel"><div class="section-heading"><div><h2>' +
      number(remaining) + ' days until age ' + horizon + '</h2><p>' + percent + '% elapsed · one dot per day</p></div>' +
      (today < end ? '<button class="button quiet" data-action="jump">Jump to today</button>' : '') +
      '</div>' + metrics(summary(inRange(entries, start, end))) + legend(unit) +
      '<div class="life-scroll" tabindex="0" aria-label="Life grid">' + groups.join('') + '</div></section>' + footer;
  }

  const start = view === 'week' ? plusDays(monday(today), offset * 7)
    : monthStart(today, view === 'half' ? offset * 6 - 5 : offset);
  const end = view === 'week' ? plusDays(start, 7) : monthStart(start, view === 'half' ? 6 : 1);
  const last = plusDays(end, -1);
  const label = view === 'month' ? format(start, { month: 'long', year: 'numeric' })
    : (start.getFullYear() === last.getFullYear() ? shortDate(start) : fullDate(start)) + ' – ' + fullDate(last);
  const current = selectedDay || (today >= start && today < end ? todayKey : dateKey(start));
  const chart = view !== 'half' ? dailyBars(start, end, byDay, view === 'month', unit, scale) : legend(unit) +
    '<div class="month-groups">' + Array.from({ length: 6 }, (_, index) => {
      const month = monthStart(start, index);
      return dotGroup(month, monthStart(month, 1), byDay, current, format(month, { month: 'long' }), unit);
    }).join('') + '</div>';
  return header + '<section class="panel log-panel"><div class="section-heading"><h2>' + label +
    '</h2><div class="period-nav"><button class="icon-button" data-action="previous" aria-label="Previous period">' + icon('left') +
    '</button><button class="icon-button" data-action="next" aria-label="Next period">' + icon('right') +
    '</button></div></div>' + metrics(summary(inRange(entries, start, end))) + chart + '</section>' + footer;
}
function logbookPage() {
  const byDay = indexSessions();
  return timelinePage({ title: 'Logbook', subtitle: 'See how your focus adds up over time.', action: manualButton,
    entries: state.sessions, byDay, unit: pomodoroUnit, summary: stats, detail: () => dayDetail(byDay) });
}
const habitOrder = () => [...state.habits].sort((a, b) => a.created - b.created);
// Checks whose habit still exists; a habit deleted on another device can leave some behind briefly.
function habitChecks() {
  const ids = new Set(state.habits.map(habit => habit.id));
  return state.checks.filter(check => ids.has(check.habit));
}
function habitStats(checks) {
  const byDay = indexByDay(checks);
  const total = state.habits.length;
  return [
    [number(checks.length), 'Habits checked'],
    [number(byDay.size), 'Active days'],
    [number(total ? [...byDay.values()].filter(day => day.length >= total).length : 0), 'All habits done'],
  ];
}
function habitPanel(byDay) {
  const key = selectedDay || todayKey;
  const habits = habitOrder();
  const done = new Set((byDay.get(key) ?? []).map(check => check.habit));
  const upcoming = key > todayKey;
  const title = key === todayKey ? 'Today’s habits' : fullDate(fromKey(key));
  const summary = upcoming ? 'Upcoming day.' : habits.length ? done.size + ' of ' + habits.length + ' checked' : '';
  const list = habits.length ? '<ul class="habit-list">' + habits.map(habit =>
    '<li><label class="habit-check"><input type="checkbox" data-habit="' + escape(habit.id) + '" data-date="' + key + '"' +
    (done.has(habit.id) ? ' checked' : '') + (upcoming ? ' disabled' : '') + '><span>' + escape(habit.name) +
    '</span></label><button class="text-button" data-habit-edit="' + escape(habit.id) + '" aria-label="Edit ' +
    escape(habit.name) + '">Edit</button></li>').join('') + '</ul>'
    : '<p class="empty">No habits yet. Add the ones you want to check off each day.</p>';
  return '<section class="panel detail habits-panel"><div class="section-heading"><div><h2>' + title + '</h2>' +
    (summary ? '<p>' + summary + '</p>' : '') + '</div>' +
    (key !== todayKey ? '<button class="button quiet" data-action="habit-today">Back to today</button>' : '') + '</div>' +
    list + '<form class="habit-form"><label class="visually-hidden" for="new-habit">New habit</label>' +
    '<input id="new-habit" name="habit" maxlength="80" placeholder="New habit, e.g. Read 20 pages" autocomplete="off" required>' +
    '<button class="button quiet">' + icon('plus') + ' Add habit</button></form></section>';
}
function habitsPage() {
  const checks = habitChecks();
  const byDay = indexByDay(checks);
  return timelinePage({ title: 'Habits', subtitle: 'Check off your daily habits and watch the streaks build.',
    entries: checks, byDay, unit: habitUnit, summary: habitStats, detail: () => habitPanel(byDay),
    scale: state.habits.length });
}
function progressPage() {
  const today = fromKey(todayKey);
  const week = monday(today);
  const month = monthStart(today);
  const comparisons = [
    ['This week', 'Last week', week, plusDays(week, 7), plusDays(week, -7)],
    ['This month', 'Last month', month, monthStart(month, 1), monthStart(month, -1)],
  ];
  const labels = new Map();
  for (const session of state.sessions) {
    const label = session.label || '';
    labels.set(label, (labels.get(label) ?? 0) + session.minutes);
  }
  return heading('Progress', 'Your focus over time.', '<div class="data-actions">' +
    '<button class="button quiet" data-action="import">Import history</button>' +
    '<button class="button quiet" data-action="backup">Back up history</button>' +
    '<button class="button quiet" data-action="export">Export CSV</button></div>') +
    '<section class="panel summary-panel"><h2>All time</h2>' + metrics(stats(state.sessions)) + '</section>' +
    '<div class="progress-grid">' + comparisons.map(([name, previous, start, end, before]) => {
      const current = inRange(state.sessions, start, end);
      const past = inRange(state.sessions, before, start);
      return '<section class="panel summary-panel"><h2>' + name + '</h2>' + metrics(stats(current).slice(0, 2)) +
        '<p class="goal-text">' + previous + ' · ' + past.length + ' Pomodoros · ' + duration(totalMinutes(past)) + '</p></section>';
    }).join('') + '</div><section class="panel summary-panel"><h2>Focus by label</h2>' +
    (labels.size ? '<dl class="label-totals">' + [...labels].sort((a, b) => b[1] - a[1]).map(([label, minutes]) =>
      '<div><dt>' + escape(label || 'Unlabeled') + '</dt><dd>' + duration(minutes) + '</dd></div>').join('') + '</dl>'
      : '<p class="empty">Your focus time by label will appear here.</p>') + '</section>';
}

function render() {
  if (!unlocked) return;
  const lifeScroll = main.querySelector('.life-scroll')?.scrollTop;
  nav.innerHTML = Object.entries(pages).map(([key, label]) => '<button data-page="' + key +
    '" ' + (key === page ? 'aria-current="page"' : '') + '>' + icon(key) + '<span>' + label + '</span></button>').join('');
  main.innerHTML = { today: todayPage, logbook: logbookPage, habits: habitsPage, progress: progressPage }[page]();
  const lifeGrid = main.querySelector('.life-scroll');
  if (lifeGrid && lifeScroll !== undefined) lifeGrid.scrollTop = lifeScroll;
  drawClock();
}
function drawClock() {
  const timer = state.timer;
  const remaining = timer ? (timer.end ? Math.max(0, timer.end - Date.now()) : timer.remaining)
    : state.settings.focus * 60000;
  const seconds = Math.ceil(remaining / 1000);
  const clock = pad(Math.floor(seconds / 60)) + ':' + pad(seconds % 60);
  const countdown = document.querySelector('#countdown');
  if (countdown && countdown.textContent !== clock) countdown.textContent = clock;
  const ring = document.querySelector('#ring');
  if (ring) ring.style.setProperty('--sweep', (timer ? remaining / timer.duration : 1) * 360 + 'deg');
  const title = timer ? clock + ' · ' + (timer.phase === 'break' ? 'Break' : 'Focus') + ' · simplyPomo' : 'simplyPomo';
  if (document.title !== title) document.title = title;
}
async function enableAudio() {
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') await audio.resume();
  } catch {
    announcement.textContent = 'Sound is unavailable in this browser.';
  }
}
function chime(phase) {
  if (!state.settings.sound || audio?.state !== 'running') return;
  const frequencies = phase === 'focus' ? [660, 880] : [880, 660];
  frequencies.forEach((frequency, index) => {
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    const start = audio.currentTime + index * 0.21;
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.18, start + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.44);
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start(start);
    oscillator.stop(start + 0.45);
  });
}
function tick() {
  if (!unlocked) return;
  const now = Date.now();
  const key = dateKey(new Date(now));
  const rollover = key !== todayKey;
  todayKey = key;
  if (state.timer?.end && state.timer.end <= now) {
    const stored = localStorageAvailableEntry() ? readState() : state;
    const next = advance(stored, now);
    if (next !== stored) {
      if (now - stored.timer.end < 60000) chime(stored.timer.phase);
      save(next);
      announcement.textContent = stored.timer.phase === 'break' ? 'Break complete. Ready to focus.' :
        next.timer ? 'Pomodoro saved. Break started.' : 'Pomodoro saved. Ready to focus.';
    } else state = stored;
    render();
  } else if (rollover) render();
  else drawClock();
}

function showDialog(title, body, submit, extra = '') {
  dialogReturn = document.activeElement;
  dialog.innerHTML = '<form><div class="section-heading"><h2 id="dialog-title">' + title +
    '</h2><button type="button" class="icon-button" data-action="close" aria-label="Close">×</button></div>' +
    body + '<div class="dialog-actions">' + extra + '<button type="button" class="button quiet" data-action="close">Cancel</button>' +
    '<button class="button primary">' + submit + '</button></div></form>';
  if (!dialog.open) dialog.showModal();
}
const numeric = (name, value, min, max) => '<input name="' + name + '" type="number" min="' + min + '" max="' + max +
  '" step="1" required value="' + value + '">';
function birthFields() {
  return '<label>Date of birth<input name="birth" type="date" min="1900-01-01" max="' + todayKey + '" value="' +
    escape(state.settings.birth) + '"></label><label>Show days until age' + numeric('horizon', state.settings.horizon, 1, 120) + '</label>';
}
function settingsDialog(birthOnly = false) {
  const settings = state.settings;
  showDialog(birthOnly ? 'Set up Life view' : 'Settings', (birthOnly ? '' :
    '<div class="field-pair"><label>Focus minutes' + numeric('focus', settings.focus, 1, 240) +
    '</label><label>Break minutes' + numeric('rest', settings.rest, 1, 120) + '</label></div>' +
    '<label class="check"><input type="checkbox" name="sound"' + (settings.sound ? ' checked' : '') + '> Play timer sounds</label>' +
    '<label>Daily goal (0 turns it off)' + numeric('goal', settings.goal, 0, 99) + '</label>') +
    '<div class="field-pair">' + birthFields() + '</div>', 'Save',
    birthOnly ? '' : '<button type="button" class="button quiet export-button" data-action="export">Export CSV</button>');
  const form = dialog.querySelector('form');
  if (birthOnly) form.elements.birth.required = true;
  form.onsubmit = event => {
    event.preventDefault();
    const fields = new FormData(form);
    const next = { ...state.settings, birth: fields.get('birth'), horizon: Number(fields.get('horizon')) };
    if (!birthOnly) {
      for (const key of ['focus', 'rest', 'goal']) next[key] = Number(fields.get(key));
      next.sound = fields.has('sound');
      if (next.sound) void enableAudio();
    }
    save({ ...state, settings: next });
    dialog.close();
    render();
  };
}
function manualDialog(session) {
  const date = session?.date || (page === 'logbook' && selectedDay <= todayKey && selectedDay) || todayKey;
  showDialog(session ? 'Edit session' : 'Log session',
    '<label>Date<input name="date" type="date" required min="1900-01-01" max="' + todayKey + '" value="' + date + '"></label>' +
    '<label>Focus minutes' + numeric('minutes', session?.minutes ?? state.settings.focus, 1, 240) + '</label>' +
    labelField('session-label', session?.label),
    'Save session', session ? '<button type="button" class="text-button danger" data-delete="' +
      escape(session.id) + '">Delete session</button>' : '');
  dialog.querySelector('form').onsubmit = event => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const label = normalizeLabel(fields.get('label'), state.settings.labels);
    const entry = { ...session, id: session?.id ?? crypto.randomUUID(), source: session?.source ?? 'manual',
      start: session?.start ?? null, date: fields.get('date'), minutes: Number(fields.get('minutes')), label };
    const sessions = session ? state.sessions.map(item => item.id === entry.id ? entry : item) : [...state.sessions, entry];
    save({ ...state, sessions, settings: rememberLabel(label) });
    dialog.close();
    render();
  };
}
function importDialog() {
  showDialog('Import history', '<label>CSV or simplyPomo backup<input name="history" type="file" accept=".csv,.json,text/csv,application/json" required></label>' +
    '<p class="import-status" role="status"></p>', 'Import');
  const form = dialog.querySelector('form');
  const status = form.querySelector('.import-status');
  const submit = form.querySelector('button:not([type])');
  form.onsubmit = async event => {
    event.preventDefault();
    submit.disabled = true;
    try {
      const file = form.elements.history.files[0];
      const input = await file.text();
      if (!form.isConnected || !dialog.open) return;
      const previous = state;
      if (/\.json$/i.test(file.name)) {
        const next = restoreBackup(state, JSON.parse(input.replace(/^\uFEFF/, '')));
        if (next !== state && !save(next, false)) {
          state = previous;
          throw new Error('Could not save the restored sessions in this browser.');
        }
        status.textContent = number(next.sessions.length - previous.sessions.length) + ' sessions restored';
        form.reset();
        render();
        if (state.sync?.pending.length) showSyncStatus('History waiting to sync');
        scheduleSync();
        return;
      }
      const { sessions, duplicates, invalid } = importPomodoros(input, state.sessions, todayKey);
      if (sessions.length) {
        const labels = [...state.settings.labels];
        for (const session of sessions) {
          session.label = normalizeLabel(session.label, labels);
          if (session.label && !labels.includes(session.label)) labels.push(session.label);
        }
        if (!save({ ...state, sessions: [...state.sessions, ...sessions], settings: { ...state.settings, labels } })) {
          state = previous;
          throw new Error('Could not save the imported sessions in this browser.');
        }
        render();
      }
      status.textContent = [number(sessions.length) + ' imported', duplicates && number(duplicates) + ' already in your log',
        invalid && number(invalid) + ' invalid rows skipped'].filter(Boolean).join(' · ');
      form.reset();
    } catch (error) {
      status.textContent = error.message || 'Could not read the CSV file.';
    } finally {
      submit.disabled = false;
    }
  };
}
function exportCsv() {
  downloadHistory(sessionCsv(state.sessions), 'text/csv;charset=utf-8', '.csv');
}
function downloadHistory(content, type, extension) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([content], { type }));
  link.download = 'simplypomo-' + todayKey + extension;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
function selectDay(button) {
  if (selectedDay) {
    const former = main.querySelector('[data-day="' + selectedDay + '"]');
    former?.setAttribute('aria-pressed', 'false');
  }
  selectedDay = button.dataset.day;
  button.setAttribute('aria-pressed', 'true');
  if (button.classList.contains('day-dot')) {
    main.querySelector('.day-dot[tabindex="0"]')?.setAttribute('tabindex', '-1');
    button.tabIndex = 0;
  }
  const habits = page === 'habits';
  const byDay = habits ? indexByDay(habitChecks()) : indexSessions();
  document.querySelector('#day-detail').innerHTML = habits ? habitPanel(byDay) : dayDetail(byDay);
  announcement.textContent = fullDate(fromKey(selectedDay)) + ' · ' + (byDay.get(selectedDay)?.length ?? 0) + ' ' +
    (habits ? habitUnit : pomodoroUnit).name;
}
function toggleHabit(habit, date, done) {
  if (date > todayKey || !state.habits.some(item => item.id === habit)) return;
  const id = 'check:' + date + ':' + habit;
  const checks = state.checks.filter(check => check.id !== id);
  if (done) checks.push({ id, habit, date });
  save({ ...state, checks });
}
function addHabit(input) {
  const name = input.trim().slice(0, 80);
  if (!name) return false;
  if (state.habits.some(habit => habit.name.toLowerCase() === name.toLowerCase())) {
    announcement.textContent = name + ' is already on your list.';
    return false;
  }
  save({ ...state, habits: [...state.habits, { id: 'habit:' + crypto.randomUUID(), name, created: Date.now() }] });
  return true;
}
function habitDialog(habit) {
  showDialog('Edit habit', '<label>Name<input name="name" required maxlength="80" value="' + escape(habit.name) + '"></label>',
    'Save habit', '<button type="button" class="text-button danger" data-habit-delete="' + escape(habit.id) + '">Delete habit</button>');
  dialog.querySelector('form').onsubmit = event => {
    event.preventDefault();
    const name = new FormData(event.currentTarget).get('name').trim();
    if (!name) return;
    save({ ...state, habits: state.habits.map(item => item.id === habit.id ? { ...item, name } : item) });
    dialog.close();
    render();
  };
}
function deleteHabitDialog(habit) {
  const count = state.checks.filter(check => check.habit === habit.id).length;
  const previousReturn = dialogReturn;
  showDialog('Delete habit?', '<p>“' + escape(habit.name) + '” and its ' + number(count) +
    (count === 1 ? ' check-in' : ' check-ins') + ' will be removed from every day.</p>', 'Delete');
  dialogReturn = previousReturn;
  dialog.querySelector('form').onsubmit = event => {
    event.preventDefault();
    save({ ...state, habits: state.habits.filter(item => item.id !== habit.id),
      checks: state.checks.filter(check => check.habit !== habit.id) });
    dialog.close();
    render();
  };
}
function restoreFocus(selector) {
  main.querySelector(selector)?.focus({ preventScroll: true });
}

document.querySelector('[data-action="settings"]').innerHTML = icon('settings');
dialog.addEventListener('close', () => {
  if (dialogReturn?.isConnected) dialogReturn.focus();
  else main.querySelector('h1')?.focus();
});
main.addEventListener('keydown', event => {
  const button = event.target.closest('.day-dot');
  if (!button || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
  const columns = getComputedStyle(button.parentElement).gridTemplateColumns.split(' ').length;
  const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[event.key];
  event.preventDefault();
  const next = main.querySelector('[data-day="' + dateKey(plusDays(fromKey(button.dataset.day), delta)) + '"]');
  if (next) {
    selectDay(next);
    next.focus();
  }
});
main.addEventListener('change', event => {
  const box = event.target.closest('input[data-habit]');
  if (!box) return;
  toggleHabit(box.dataset.habit, box.dataset.date, box.checked);
  render();
  restoreFocus('input[data-habit="' + CSS.escape(box.dataset.habit) + '"]');
});
main.addEventListener('submit', event => {
  if (!event.target.matches('.habit-form')) return;
  event.preventDefault();
  if (addHabit(event.target.elements.habit.value)) {
    render();
    restoreFocus('#new-habit');
  }
});
document.addEventListener('input', event => {
  if (event.target.id === 'label') chosenLabel = event.target.value;
});
document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  const { page: target, view: perspective, action, edit, day, delete: remove, habitEdit, habitDelete } = button.dataset;
  if (target) {
    if (perspectives[page]) perspectives[page] = { view, offset, selectedDay };
    page = target;
    if (perspectives[page]) ({ view, offset, selectedDay } = perspectives[page]);
    render();
    window.scrollTo(0, 0);
    nav.querySelector('[aria-current]')?.focus({ preventScroll: true });
  } else if (perspective) {
    view = perspective;
    offset = 0;
    selectedDay = '';
    render();
    restoreFocus('[data-view="' + view + '"]');
  } else if (day) selectDay(button);
  else if (edit) {
    const session = state.sessions.find(item => item.id === edit);
    if (session) manualDialog(session);
  } else if (remove) {
    const session = state.sessions.find(item => item.id === remove);
    if (!session) return;
    const previousReturn = dialogReturn;
    showDialog('Delete session?', '<p>The session from ' + fullDate(fromKey(session.date)) + ' will be removed.</p>', 'Delete');
    dialogReturn = previousReturn;
    dialog.querySelector('form').onsubmit = event => {
      event.preventDefault();
      save({ ...state, sessions: state.sessions.filter(item => item.id !== remove) });
      dialog.close();
      render();
    };
  } else if (habitEdit || habitDelete) {
    const habit = state.habits.find(item => item.id === (habitEdit || habitDelete));
    if (habit) (habitEdit ? habitDialog : deleteHabitDialog)(habit);
  } else if (action === 'habit-today') {
    selectedDay = '';
    render();
    restoreFocus('#new-habit');
  } else if (action === 'settings' || action === 'birth') settingsDialog(action === 'birth');
  else if (action === 'close') dialog.close();
  else if (action === 'manual') manualDialog();
  else if (action === 'import') importDialog();
  else if (action === 'backup') downloadHistory(JSON.stringify({ format: 'simplyPomo-history-v1', sessions: state.sessions }),
    'application/json', '.json');
  else if (action === 'export') exportCsv();
  else if (action === 'lock') accessScreen();
  else if (action === 'previous' || action === 'next') {
    offset += action === 'previous' ? -1 : 1;
    selectedDay = '';
    render();
    restoreFocus('[data-action="' + action + '"]');
  } else if (action === 'jump') {
    const dot = main.querySelector('.day-dot.current');
    if (dot) {
      selectDay(dot);
      dot.scrollIntoView({ block: 'nearest' });
      dot.focus({ preventScroll: true });
    }
  } else if (['start', 'pause', 'cancel'].includes(action)) {
    if (state.settings.sound) void enableAudio();
    const now = Date.now();
    const phase = state.timer?.phase;
    tick();
    const timer = state.timer;
    if (action === 'start' && !timer) {
      const { focus, rest } = state.settings;
      chosenLabel = normalizeLabel(chosenLabel, state.settings.labels);
      save({ ...state, settings: rememberLabel(chosenLabel),
        timer: { phase: 'focus', id: crypto.randomUUID(), start: now, end: now + focus * 60000,
        minutes: focus, duration: focus * 60000, breakMinutes: rest, label: chosenLabel } });
    } else if (action === 'pause' && timer?.phase === phase && timer) {
      save({ ...state, timer: timer.end ? { ...timer, end: null, remaining: timer.end - now }
        : { ...timer, end: now + timer.remaining } });
    } else if (action === 'cancel' && timer?.phase === phase && timer) save({ ...state, timer: null });
    render();
    restoreFocus('.timer-controls .primary');
  }
});
window.addEventListener('storage', event => {
  if (event.key !== storageKey) return;
  state = readState();
  render();
});
accessForm.addEventListener('submit', event => {
  event.preventDefault();
  if (syncBusy) return;
  const key = accessField.value.trim();
  if (!/^[a-f0-9]{64}$/.test(key)) {
    accessMessage.textContent = 'Enter your 64-character simplyPomo key.';
    return;
  }
  accessKey = key;
  accessMessage.textContent = 'Unlocking…';
  void syncHistory();
});
window.addEventListener('focus', () => { if (unlocked) void syncHistory(); });
document.addEventListener('visibilitychange', tick);
if (hosted) {
  accessGate.hidden = false;
  try { accessKey = sessionStorage.getItem(accessStorage) ?? ''; } catch { /* Ask for the key. */ }
  if (accessKey) accessMessage.textContent = 'Unlocking…';
  else accessField.focus();
} else revealApp();
setInterval(tick, 250);
setInterval(() => { if (unlocked && !document.hidden) void syncHistory(); }, 30000);
void syncHistory();

