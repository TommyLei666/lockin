/* LockIn v60 committed-record achievement ledger. No timer/gallery-total inference.
 * Seasons: northern calendar months. Missing precision never becomes invented context. */
(function () {
  'use strict';
  if (window.LockInAchievements) return;
  const MINUTE = 60000, HOUR = 60 * MINUTE, QUALIFY = 20 * MINUTE, UPGRADE = 120 * MINUTE;
  const THEMES = { stars: '星空', dusk: '暮色', ocean: '海洋', rain: '雨夜', dunes: '沙丘', forest: '森林' };
  const LIGHTS = [['morning', '晨光', 6, 10], ['noon', '午光', 10, 13], ['afternoon', '午后', 13, 18], ['evening', '晚光', 18, 22]];
  const SEASONS = { spring: '春', summer: '夏', autumn: '秋', winter: '冬' }, catalog = [];
  function define(id, title, description, series, hidden) { catalog.push({ id, title, description, series, hidden: !!hidden }); }
  define('daily-focus', '今日留痕', '同一天至少一条记录分配满20分钟获得「今日留痕」；当日总计120分钟时原卡升级为「今日有成」。', 'daily');
  define('first-focus', '第一段专注', '完成第一段至少20分钟的真实专注。', 'milestones');
  [1, 5, 10, 25, 50, 100, 200].forEach(n => define('total-' + n + 'h', '累计 ' + n + ' 小时', '已提交记录累计达到' + n + '小时。', 'totals'));
  [3, 7, 14, 30, 60, 100].forEach(n => define('days-' + n, n + ' 个专注日', '累计' + n + '个有效专注日；每日至少一条记录分配满20分钟。', 'days'));
  define('week-three', '这一周，三次赴约', '同一自然周（周一至周日）有3个有效专注日。', 'days');
  define('month-twenty', '一个月的积累', '同一自然月有20个有效专注日。', 'days');
  LIGHTS.forEach(v => define('light-' + v[0], v[1] + '同行', '在' + String(v[2]).padStart(2, '0') + ':00–' + v[3] + ':00实际专注满20分钟，累计7个不同有效日。', 'light'));
  define('light-two', '两种光', '完成任意两张时光卡。', 'light');
  define('light-all', '四时之光', '完成全部四张时光卡。', 'light');
  Object.keys(THEMES).forEach(id => define('scene-' + id, THEMES[id] + '常客', '在内置' + THEMES[id] + '场景实际专注满20分钟，累计3个不同有效日。', 'scenes'));
  define('return-seven', '欢迎回来', '相邻有效专注日相隔至少7个日历日后回归。', 'calendar');
  define('months-two', '跨月同行', '连续两个自然月都有有效专注日。', 'calendar');
  define('anniversary', '周年的约定', '在首个有效专注日之后的某个日历周年再次有效专注，一次解锁（2月29日须遇真实2月29日）。', 'calendar');
  define('month-last', '月末留一页', '在一个自然月的最后一天有效专注。', 'calendar');
  define('holiday-new-year', '元旦', '在公历1月1日有效专注，每年一次。', 'holidays');
  define('holiday-lunar-eve', '除夕', '在农历年的最后一天有效专注；仅使用原生农历日历确认。', 'holidays');
  define('holiday-lunar-new-year', '新春', '在农历正月初一有效专注；仅使用原生农历日历确认。', 'holidays');
  define('holiday-mid-autumn', '中秋', '在非闰农历八月十五有效专注；仅使用原生农历日历确认。', 'holidays');
  Object.keys(SEASONS).forEach(id => define('season-' + id, SEASONS[id] + '日专注', '北半球日历季节：春3–5月、夏6–8月、秋9–11月、冬12–2月；每个年季首次有效专注。冬季归属于12月所在年。', 'seasons'));
  define('hidden-1111', '恰好十一点十一分', '在本地11:11开始，并在同一段记录中实际专注满20分钟。', 'surprises', true);
  define('hidden-rain', '雨中听雨', '内置雨夜与实际可听雨声同时运行，某个有效日实际重叠满20分钟。', 'surprises', true);
  define('hidden-ocean', '海边听海', '内置海洋与实际可听海浪声同时运行，某个有效日实际重叠满20分钟。', 'surprises', true);
  define('hidden-42h', '四十二', '已提交记录累计达到42小时。', 'surprises', true);
  define('hidden-leap-day', '多出的一页', '在真实的2月29日有效专注。', 'surprises', true);
  define('discovery-about', '藏在关于里', '发现关于页的小小插画。', 'surprises', true);
  define('hidden-scene-return', '旧景重逢', '首次达标的内置场景，至少30个日历日后再次在有效日实际使用满20分钟。', 'surprises', true);
  define('discovery-collection', '收藏之间', '发现收藏页的小小插画。', 'surprises', true);
  const definitions = new Map(catalog.map(d => [d.id, d])), clone = value => JSON.parse(JSON.stringify(value));
  function dailyTitle(level) { return level === 2 ? '今日有成' : '今日留痕'; }
  let awards = [], error = null, db = null, queue = Promise.resolve(), booted = false;
  function snapshot() { return { catalog: clone(catalog), awards: clone(awards), error }; }
  function report(message) { error = message; window.dispatchEvent(new CustomEvent('lockin-achievements-error', { detail: { error: message } })); }
  function localDate(time) { const d = new Date(time); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function parseDate(key) {
    if (typeof key !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
    const parts = key.split('-').map(Number), d = new Date(parts[0], parts[1] - 1, parts[2]);
    return parts[0] >= 1970 && parts[0] <= 9999 && localDate(+d) === key ? d : null;
  }
  function nextDay(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1); }
  function ordinal(key) { const d = parseDate(key); return d ? Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / (24 * HOUR) : NaN; }
  function weekKey(key) { const d = parseDate(key); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return localDate(+d); }
  function monthIndex(key) { const d = parseDate(key); return d.getFullYear() * 12 + d.getMonth(); }
  function season(key) {
    const d = parseDate(key), m = d.getMonth() + 1, y = d.getFullYear();
    const name = m >= 3 && m <= 5 ? 'spring' : m >= 6 && m <= 8 ? 'summer' : m >= 9 && m <= 11 ? 'autumn' : 'winter';
    return { name, period: (name === 'winter' && m <= 2 ? y - 1 : y) + '-' + name };
  }
  let chinese = null;
  try { const candidate = new Intl.DateTimeFormat('en-u-ca-chinese', { calendar: 'chinese', year: 'numeric', month: 'numeric', day: 'numeric' }); if (candidate.resolvedOptions().calendar === 'chinese') chinese = candidate; } catch (_) { /* No guessed lunar calendar. */ }
  function lunar(d) {
    if (!chinese) return null;
    try {
      const parts = chinese.formatToParts(d), get = name => parts.find(v => v.type === name)?.value;
      const month = get('month'), day = Number(get('day')), year = Number(get('relatedYear'));
      if (!/^\d+(bis)?$/.test(month || '') || !Number.isInteger(day) || !Number.isInteger(year) || !year) return null;
      return { month: parseInt(month, 10), day, year, leap: /bis$/.test(month) };
    } catch (_) { return null; }
  }
  function openDB() {
    if (db) return Promise.resolve(db);
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) return reject(new Error('本地成就存储不可用；请重试。'));
      let request;
      try { request = window.indexedDB.open('lockin-achievements', 1); } catch (e) { reject(e); return; }
      request.onupgradeneeded = () => { const value = request.result; if (!value.objectStoreNames.contains('awards')) value.createObjectStore('awards', { keyPath: 'id' }); if (!value.objectStoreNames.contains('meta')) value.createObjectStore('meta', { keyPath: 'id' }); };
      request.onerror = () => reject(request.error || new Error('成就存储打开失败。'));
      request.onblocked = () => reject(new Error('成就存储被其他页面阻塞；关闭旧页面后重试。'));
      request.onsuccess = () => { db = request.result; db.onversionchange = () => { db.close(); db = null; }; resolve(db); };
    });
  }
  function validAward(value) {
    if (!value || !definitions.has(value.definitionId) || value.id !== value.key || typeof value.id !== 'string' || !Number.isFinite(value.earnedAt) || value.earnedAt < 0 || value.earnedAt > Date.now() || !value.facts || !Number.isInteger(value.level) || value.level < 1) return false;
    // Accept the previous generic title only for lossless, atomic title normalization.
    if (value.definitionId === 'daily-focus' && (![1, 2].includes(value.level) || !['今日专注', '今日留痕', '今日有成'].includes(value.title))) return false;
    const expected = value.definitionId === 'daily-focus' ? 'daily:' + value.period : value.definitionId + (value.period ? ':' + value.period : '');
    return value.key === expected && (value.facts.source === 'committed-records' || value.facts.source === 'discovery');
  }
  function load() {
    return openDB().then(database => new Promise((resolve, reject) => {
      const tx = database.transaction(['awards'], 'readonly'), req = tx.objectStore('awards').getAll(); let values = [];
      req.onsuccess = () => { values = req.result.filter(validAward); };
      tx.oncomplete = () => { awards = values; resolve(); };
      tx.onabort = () => reject(tx.error || new Error('成就读取失败。')); tx.onerror = () => {};
    }));
  }
  // Timestamp stepping catches repeated DST hours; local boundaries catch skipped/half-hour hours.
  function split(from, to, visitor) {
    let cursor = from;
    while (cursor < to) {
      const d = new Date(cursor), midnight = +nextDay(d), hour = new Date(cursor); hour.setHours(hour.getHours() + 1, 0, 0, 0);
      const remaining = HOUR - (d.getMinutes() * MINUTE + d.getSeconds() * 1000 + d.getMilliseconds());
      const end = Math.min(to, midnight, +hour > cursor ? +hour : to, cursor + remaining);
      if (!(end > cursor)) return;
      visitor(localDate(cursor), d.getHours(), end - cursor, end); cursor = end;
    }
  }
  function normalize(input, now) {
    const records = [], ids = new Map(), conflicted = new Set(), fingerprints = new Set(); let rejected = 0;
    for (const r of Array.isArray(input) ? input : []) {
      if (!r || typeof r.id !== 'string' || !r.id || r.id.length > 300) { rejected++; continue; }
      let fingerprint; try { fingerprint = JSON.stringify(r); } catch (_) { rejected++; continue; }
      if (ids.has(r.id) && ids.get(r.id).fingerprint !== fingerprint) conflicted.add(r.id);
      else if (!ids.has(r.id)) ids.set(r.id, { r, fingerprint });
    }
    const ordered = [...ids.values()].map(v => v.r).sort((a, b) => a.endedAt - b.endedAt || a.id.localeCompare(b.id)), occupied = [], dayAllocated = new Map();
    function position(from) { let low = 0, high = occupied.length; while (low < high) { const middle = (low + high) >>> 1; if (occupied[middle].from < from) low = middle + 1; else high = middle; } return low; }
    function overlaps(s) { const i = position(s.from); return i > 0 && occupied[i - 1].to > s.from || i < occupied.length && occupied[i].from < s.to; }
    for (const r of ordered) {
      if (conflicted.has(r.id) || r.version !== 1 || !Number.isSafeInteger(r.elapsedMs) || r.elapsedMs <= 0 || !Number.isSafeInteger(r.endedAt) || r.endedAt < 0 || r.endedAt > now || !r.days || typeof r.days !== 'object' || Array.isArray(r.days)) { rejected++; continue; }
      const entries = Object.entries(r.days); if (!entries.length || entries.length > 100000) { rejected++; continue; }
      let sum = 0, valid = true;
      for (const [key, ms] of entries) { const d = parseDate(key); if (!d || key > localDate(r.endedAt) || !Number.isSafeInteger(ms) || ms < 0 || ms > +nextDay(d) - +d) { valid = false; break; } sum += ms; }
      if (!valid || sum !== r.elapsedMs || !Number.isSafeInteger(sum)) { rejected++; continue; }
      const startKnown = Number.isSafeInteger(r.startedAt) && r.startedAt >= 0 && r.startedAt <= r.endedAt;
      if ((r.startedAt != null && !startKnown) || (startKnown && r.elapsedMs > r.endedAt - r.startedAt)) { rejected++; continue; }
      if (startKnown && entries.some(([key, ms]) => { const d = parseDate(key); return ms > Math.max(0, Math.min(+nextDay(d), r.endedAt) - Math.max(+d, r.startedAt)); })) { rejected++; continue; }
      const repeat = JSON.stringify([r.endedAt, r.elapsedMs, entries.filter(v => v[1] > 0).sort()]); if (fingerprints.has(repeat)) { rejected++; continue; }
      if (entries.some(([key, ms]) => (dayAllocated.get(key) || 0) + ms > +nextDay(parseDate(key)) - +parseDate(key))) { rejected++; continue; }
      let segments = [], precise = (r.precision === 'exact' || r.precision === 'partial') && Array.isArray(r.segments) && r.segments.length <= 10000;
      if (precise) {
        segments = r.segments.slice().sort((a, b) => (a?.from ?? 0) - (b?.from ?? 0)); const allocated = {}; let duration = 0, previous = -1;
        for (const s of segments) {
          if (!s || !Number.isSafeInteger(s.from) || !Number.isSafeInteger(s.to) || s.from < 0 || s.to <= s.from || s.to > r.endedAt || s.to > now || (startKnown && s.from < r.startedAt) || s.from < previous) { precise = false; break; }
          previous = s.to; duration += s.to - s.from; split(s.from, s.to, (key, hour, ms) => { allocated[key] = (allocated[key] || 0) + ms; });
        }
        if (duration > r.elapsedMs || Object.keys(allocated).some(key => allocated[key] > (r.days[key] || 0))) precise = false;
      }
      if (!precise) segments = [];
      // A single timer cannot own the same running spans twice: quarantine later overlap.
      if (segments.some(overlaps)) { rejected++; continue; }
      fingerprints.add(repeat); segments.forEach(s => occupied.splice(position(s.from), 0, { from: s.from, to: s.to })); entries.forEach(([key, ms]) => dayAllocated.set(key, (dayAllocated.get(key) || 0) + ms));
      records.push({ id: r.id, endedAt: r.endedAt, elapsedMs: r.elapsedMs, days: r.days, startedAt: startKnown ? r.startedAt : null, segments });
    }
    return { records, rejected };
  }
  function candidates(input, now) {
    const normalized = normalize(input, now), records = normalized.records, found = new Map(), dayTotals = new Map(), validDays = new Map(), contexts = new Map(); let total = 0, knownMs = 0;
    function add(id, r, facts, period, level) {
      const definition = definitions.get(id), key = id === 'daily-focus' ? 'daily:' + period : id + (period ? ':' + period : ''); if (found.has(key)) return;
      const end = r.segments.at(-1), sourceContext = end && end.to === r.endedAt ? { from: end.from, to: end.to, theme: typeof end.theme === 'string' ? end.theme : null, backgroundKind: ['builtin', 'asset'].includes(end.backgroundKind) ? end.backgroundKind : 'unknown', assetId: typeof end.assetId === 'string' ? end.assetId : null } : null;
      found.set(key, { id: key, key, definitionId: id, title: id === 'daily-focus' ? dailyTitle(level || 1) : definition.title, description: definition.description, earnedAt: r.endedAt, period: period || null, sourceSessionId: r.id || null, level: level || 1, facts: { version: 1, source: 'committed-records', sourceContext, ...facts } });
    }
    function context(name, date, ms, r) {
      if (!contexts.has(name)) contexts.set(name, new Map()); const dates = contexts.get(name), previous = dates.get(date) || { ms: 0, r }; dates.set(date, { ms: previous.ms + ms, r: previous.ms >= QUALIFY ? previous.r : r });
    }
    for (const r of records) {
      total += r.elapsedMs;
      if (r.elapsedMs >= QUALIFY) add('first-focus', r, { thresholdMs: QUALIFY, actualMs: r.elapsedMs, date: localDate(r.endedAt) });
      for (const n of [1, 5, 10, 25, 50, 100, 200]) if (total >= n * HOUR) add('total-' + n + 'h', r, { thresholdMs: n * HOUR, cumulativeMs: total, date: localDate(r.endedAt) });
      if (total >= 42 * HOUR) add('hidden-42h', r, { thresholdMs: 42 * HOUR, cumulativeMs: total, date: localDate(r.endedAt) });
      for (const [date, ms] of Object.entries(r.days)) {
        const old = dayTotals.get(date) || { ms: 0, r }; dayTotals.set(date, { ms: old.ms + ms, r: old.ms >= UPGRADE ? old.r : r });
        if (ms >= QUALIFY && !validDays.has(date)) validDays.set(date, r);
      }
      let actual = 0;
      for (const s of r.segments) {
        actual += s.to - s.from;
        split(s.from, s.to, (date, hour, ms) => {
          knownMs += ms; const light = LIGHTS.find(v => hour >= v[2] && hour < v[3]); if (light) context('light-' + light[0], date, ms, r);
          if (s.backgroundKind === 'builtin' && Object.hasOwn(THEMES, s.theme)) context('scene-' + s.theme, date, ms, r);
          const audible = s.audioPlaying === true && typeof s.audioVolume === 'number' && Number.isFinite(s.audioVolume) && s.audioVolume > 0 && s.audioVolume <= 1;
          if (audible && s.backgroundKind === 'builtin' && s.theme === 'rain' && s.audioTrack === 'rain') context('hidden-rain', date, ms, r);
          if (audible && s.backgroundKind === 'builtin' && s.theme === 'ocean' && s.audioTrack === 'waves') context('hidden-ocean', date, ms, r);
        });
      }
      if (r.startedAt !== null && actual >= QUALIFY) { const d = new Date(r.startedAt); if (d.getHours() === 11 && d.getMinutes() === 11) add('hidden-1111', r, { date: localDate(r.startedAt), startedAt: r.startedAt, actualMs: actual, thresholdMs: QUALIFY }); }
    }
    const dates = [...validDays.keys()].sort(), weeks = new Map(), months = new Map(), dayUpgradeSources = {};
    for (const date of dates) {
      const r = validDays.get(date), day = dayTotals.get(date), d = parseDate(date), y = d.getFullYear(); dayUpgradeSources[date] = day.r.id;
      add('daily-focus', r, { date, day: date, thresholdMs: QUALIFY, qualifyingSessionMs: r.days[date], actualMs: day.ms, dailyTotalMs: day.ms, upgradeThresholdMs: UPGRADE }, date, day.ms >= UPGRADE ? 2 : 1);
      const wk = weekKey(date), mo = date.slice(0, 7); if (!weeks.has(wk)) weeks.set(wk, []); weeks.get(wk).push(date); if (!months.has(mo)) months.set(mo, []); months.get(mo).push(date);
      const sea = season(date); add('season-' + sea.name, r, { date, convention: 'calendarNorth', winterYear: 'December-start', season: sea.name }, sea.period);
      if (d.getDate() === new Date(y, d.getMonth() + 1, 0).getDate()) add('month-last', r, { date });
      if (d.getMonth() === 0 && d.getDate() === 1) add('holiday-new-year', r, { date, calendar: 'gregory' }, String(y));
      if (d.getMonth() === 1 && d.getDate() === 29) add('hidden-leap-day', r, { date, calendar: 'gregory' });
      const l = lunar(new Date(y, d.getMonth(), d.getDate(), 12)), nextL = lunar(new Date(y, d.getMonth(), d.getDate() + 1, 12));
      if (l && nextL && nextL.year !== l.year && nextL.month === 1 && nextL.day === 1 && !nextL.leap) add('holiday-lunar-eve', r, { date, calendar: 'native-chinese', lunarYear: l.year }, String(l.year));
      if (l && l.month === 1 && l.day === 1 && !l.leap) add('holiday-lunar-new-year', r, { date, calendar: 'native-chinese', lunarYear: l.year }, String(l.year));
      if (l && l.month === 8 && l.day === 15 && !l.leap) add('holiday-mid-autumn', r, { date, calendar: 'native-chinese', lunarYear: l.year }, String(l.year));
    }
    [3, 7, 14, 30, 60, 100].forEach(n => { if (dates.length >= n) add('days-' + n, validDays.get(dates[n - 1]), { date: dates[n - 1], validDays: n, thresholdDays: n }); });
    for (const [week, values] of weeks) if (values.length >= 3) add('week-three', validDays.get(values[2]), { date: values[2], weekStartsMonday: week, qualifyingDates: values.slice(0, 3) });
    for (const [month, values] of months) if (values.length >= 20) add('month-twenty', validDays.get(values[19]), { date: values[19], month, qualifyingDates: values.slice(0, 20) });
    for (let i = 1; i < dates.length; i++) if (ordinal(dates[i]) - ordinal(dates[i - 1]) >= 7) add('return-seven', validDays.get(dates[i]), { date: dates[i], previousDate: dates[i - 1], gapCalendarDays: ordinal(dates[i]) - ordinal(dates[i - 1]) });
    const monthDates = [...months.values()].map(v => v[0]);
    for (let i = 1; i < monthDates.length; i++) if (monthIndex(monthDates[i]) - monthIndex(monthDates[i - 1]) === 1) add('months-two', validDays.get(monthDates[i]), { date: monthDates[i], previousMonth: monthDates[i - 1].slice(0, 7) });
    if (dates.length) { const target = dates.find(date => date.slice(0, 4) > dates[0].slice(0, 4) && date.slice(5) === dates[0].slice(5)); if (target) add('anniversary', validDays.get(target), { date: target, firstDate: dates[0], calendar: 'gregory' }); }
    const lightEarned = [], sceneFirst = [];
    for (const [name, values] of contexts) {
      const qualified = [...values.entries()].filter(([date, v]) => v.ms >= QUALIFY && validDays.has(date)).sort((a, b) => a[0].localeCompare(b[0]));
      if (name.startsWith('light-') || name.startsWith('scene-')) {
        const count = name.startsWith('light-') ? 7 : 3;
        if (qualified.length >= count) { const [date, value] = qualified[count - 1]; add(name, value.r, { date, qualifyingDates: qualified.slice(0, count).map(v => v[0]), minimumOverlapMs: QUALIFY, thresholdDays: count }); if (count === 7) lightEarned.push({ name, date, r: value.r }); }
        if (name.startsWith('scene-') && qualified.length) sceneFirst.push({ name, qualified, first: qualified[0][0] });
      } else if (qualified.length) { const [date, value] = qualified[0]; add(name, value.r, { date, actualMs: value.ms, actualOverlapMs: value.ms, thresholdMs: QUALIFY, audioPlaying: true, audibleVolumeVerified: true }); }
    }
    lightEarned.sort((a, b) => a.r.endedAt - b.r.endedAt || a.name.localeCompare(b.name));
    if (lightEarned.length >= 2) add('light-two', lightEarned[1].r, { date: lightEarned[1].date, lightDefinitions: lightEarned.slice(0, 2).map(v => v.name) });
    if (lightEarned.length === 4) add('light-all', lightEarned[3].r, { date: lightEarned[3].date, lightDefinitions: lightEarned.map(v => v.name) });
    sceneFirst.sort((a, b) => a.first.localeCompare(b.first) || a.name.localeCompare(b.name));
    if (sceneFirst.length) { const first = sceneFirst[0], revisit = first.qualified.find(v => ordinal(v[0]) - ordinal(first.first) >= 30); if (revisit) add('hidden-scene-return', revisit[1].r, { date: revisit[0], firstDate: first.first, sceneDefinition: first.name, gapCalendarDays: ordinal(revisit[0]) - ordinal(first.first) }); }
    return { values: [...found.values()], stats: { validRecordCount: records.length, rejectedRecordCount: normalized.rejected, totalMs: total, knownContextMs: knownMs, unknownContextMs: total - knownMs, validDayCount: dates.length, calendar: chinese ? 'native-chinese' : 'unavailable', seasonConvention: 'calendarNorth', dayUpgradeSources } };
  }
  function commit(values, stats, silent) {
    return openDB().then(database => new Promise((resolve, reject) => {
      let tx, committed = [], newAwards = [], updatedAwards = [];
      try {
        tx = database.transaction(['awards', 'meta'], 'readwrite'); const store = tx.objectStore('awards'), request = store.getAll();
        request.onsuccess = () => {
          try {
            const existing = new Map();
            for (const previous of request.result.filter(validAward)) {
              const current = previous.definitionId === 'daily-focus' && previous.title !== dailyTitle(previous.level) ? { ...previous, title: dailyTitle(previous.level) } : previous;
              if (current !== previous) store.put(current); // No new earning or fact/date/source change.
              existing.set(current.key, current);
            }
            for (const value of values) {
              const previous = existing.get(value.key);
              if (!previous) { store.put(value); existing.set(value.key, value); newAwards.push(value); }
              else if (value.definitionId === 'daily-focus' && value.level > previous.level) {
                const upgraded = { ...previous, title: dailyTitle(value.level), level: value.level, facts: { ...previous.facts, actualMs: value.facts.dailyTotalMs, dailyTotalMs: value.facts.dailyTotalMs, upgradeThresholdMs: UPGRADE, upgradedFromSourceSessionId: stats?.dayUpgradeSources?.[value.period] || value.sourceSessionId } };
                store.put(upgraded); existing.set(value.key, upgraded); updatedAwards.push(upgraded);
              }
            }
            committed = [...existing.values()].sort((a, b) => a.earnedAt - b.earnedAt || a.id.localeCompare(b.id));
            tx.objectStore('meta').put(stats ? { id: 'engine', version: 1, evaluatedAt: Date.now(), ...stats } : { id: 'last-discovery', version: 1, evaluatedAt: Date.now(), discoveryIds: values.map(v => v.definitionId) });
          } catch (e) { reject(e); try { tx.abort(); } catch (_) {} }
        };
        tx.oncomplete = () => { awards = committed; error = null; if (!silent && (newAwards.length || updatedAwards.length)) window.dispatchEvent(new CustomEvent('lockin-achievements-change', { detail: { newAwards: clone(newAwards), updatedAwards: clone(updatedAwards) } })); resolve(snapshot()); };
        tx.onabort = () => reject(tx.error || new Error('成就未写入；存储可能已满，请重试。')); tx.onerror = () => {};
      } catch (e) { reject(e); }
    }));
  }
  function enqueue(work) { const result = queue.then(work).catch(e => { if (e?.name === 'InvalidStateError' || e?.name === 'AbortError') { try { db?.close(); } catch (_) {} db = null; } report('成就尚未保存：' + (e?.message || String(e)) + ' 可重试，已保存成就不受影响。'); return snapshot(); }); queue = result.then(() => undefined); return result; }
  async function run(silent) {
    const records = window.LockInRecords; if (!records?.snapshot || !records.ready) throw new Error('专注记录模块尚未就绪。'); await records.ready;
    const state = records.snapshot(); if (!state || !Array.isArray(state.records)) throw new Error('专注记录快照无效。');
    const result = candidates(state.records, Date.now()), next = await commit(result.values, result.stats, silent);
    if (state.error) { report('专注记录尚有未保存或读取失败的数据：' + state.error + '；仅已提交记录计入成就。'); return snapshot(); }
    if (result.stats.rejectedRecordCount) { report('有' + result.stats.rejectedRecordCount + '条记录未通过时间、分日或重复校验；已保留原记录，只将有效的已提交记录计入成就。'); return snapshot(); }
    return next;
  }
  const ready = enqueue(async () => { await load(); await run(true); booted = true; return snapshot(); });
  function evaluate() { return enqueue(async () => { if (!booted) await load(); const value = await run(false); booted = true; return value; }); }
  function discover(id) {
    if (id !== 'discovery-about' && id !== 'discovery-collection') return Promise.resolve(false);
    return enqueue(async () => { if (!booted) await load(); const definition = definitions.get(id), now = Date.now(); await commit([{ id, key: id, definitionId: id, title: definition.title, description: definition.description, earnedAt: now, period: null, sourceSessionId: null, level: 1, facts: { version: 1, source: 'discovery', date: localDate(now), discoveryId: id } }], null, false); return !error; });
  }
  window.LockInAchievements = Object.freeze({ ready, snapshot, evaluate, discover });
  window.addEventListener('lockin-records-change', () => { evaluate(); });
  window.addEventListener('lockin-records-error', () => { report('专注记录保存或读取失败；仅已提交记录计入成就，请在记录页重试。'); });
})();
