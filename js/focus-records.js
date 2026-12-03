/* Automatic focus ledger v1. Independent of timer startup, Studio and achievements.
 * Only transaction-complete data is public. Failed settlements stay queued, never evicted.
 * No timer, media action, polling, network or inference of missing historical intervals. */
(function () {
  'use strict';
  const DB = 'lockin-records', PENDING = 'lockin.records.pending.v1';
  const MAX_RECORDS = 100000, MAX_BYTES = 64 * 1024 * 1024, MAX_SEGMENTS = 2048, MAX_DAYS = 3700;
  const NOTICE = '自动记录从启用本功能起积累；仅只读导入旧仓库中仍存在的有效专注记录。旧累计或已删除的旧卡无法补成完整历史，未知时段不倒推。';
  const finite = n => typeof n === 'number' && Number.isFinite(n);
  const stamp = n => finite(n) && n > 0 && finite(new Date(n).getTime());
  const string = (s, max) => typeof s === 'string' && s.length > 0 && s.length <= max;
  const clone = value => JSON.parse(JSON.stringify(value));
  const pad = n => String(n).padStart(2, '0');
  const dayKey = at => { const d = new Date(at); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  function validDay(key) { if (typeof key !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return false; const [y, m, d] = key.split('-').map(Number); return y >= 1000 && dayKey(new Date(y, m - 1, d).getTime()) === key; }
  // Native local civil-hour boundaries (not repeated fixed 24h); repeated DST hours share a bin.
  function visitHours(from, to, visit) {
    for (let guard = 0; from < to && guard < MAX_DAYS * 26; guard++) {
      const d = new Date(from), next = new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() + 1).getTime();
      const until = Math.min(to, next);
      if (!(until > from)) break;
      visit(dayKey(from), d.getHours(), until - from); from = until;
    }
  }
  function normalize(raw, legacyImport) {
    if (!raw || typeof raw !== 'object' || raw.version !== 1 || !string(raw.id, 160) || !stamp(raw.endedAt) || !finite(raw.elapsedMs) || raw.elapsedMs <= 0 || raw.elapsedMs > MAX_DAYS * 90000000 || !raw.days || typeof raw.days !== 'object' || Array.isArray(raw.days)) return null;
    const keys = Object.keys(raw.days);
    if (!keys.length || keys.length > MAX_DAYS) return null;
    let total = 0; const days = {};
    for (const key of keys) { if (!validDay(key) || !finite(raw.days[key]) || raw.days[key] < 0 || raw.days[key] > 90000000) return null; days[key] = raw.days[key]; total += raw.days[key]; }
    if (Math.abs(total - raw.elapsedMs) > 2) return null;
    const legacy = !!legacyImport || (raw.legacy === true) || (raw.recordsVersion !== 1 && raw.version !== 1) || (!Array.isArray(raw.segments) && raw.recordsVersion !== 1);
    const startedAt = !legacyImport && stamp(raw.startedAt) && raw.startedAt <= raw.endedAt ? raw.startedAt : null;
    const segments = [], allocation = {}; let covered = 0, prior = -Infinity, incomplete = false;
    const source = !legacyImport && Array.isArray(raw.segments) ? raw.segments.slice(0, MAX_SEGMENTS).filter(s => s && finite(s.from)).sort((a, b) => a.from - b.from) : [];
    if (Array.isArray(raw.segments) && raw.segments.length > MAX_SEGMENTS) incomplete = true;
    for (const s of source) {
      if (!stamp(s.from) || !stamp(s.to) || s.to <= s.from || s.to > raw.endedAt || s.from < prior || startedAt !== null && s.from < startedAt || covered + s.to - s.from > raw.elapsedMs) { incomplete = true; continue; }
      const usage = {}; visitHours(s.from, s.to, (day, _hour, ms) => { usage[day] = (usage[day] || 0) + ms; });
      if (Object.values(usage).reduce((n, ms) => n + ms, 0) !== s.to - s.from || Object.keys(usage).some(day => (allocation[day] || 0) + usage[day] > (days[day] || 0))) { incomplete = true; continue; }
      Object.keys(usage).forEach(day => { allocation[day] = (allocation[day] || 0) + usage[day]; });
      const kind = ['builtin', 'asset', 'unknown'].includes(s.backgroundKind) ? s.backgroundKind : 'unknown';
      const theme = kind === 'builtin' && ['stars', 'dusk', 'ocean', 'rain', 'dunes', 'forest'].includes(s.theme) ? s.theme : null;
      const assetId = kind === 'asset' && string(s.assetId, 160) ? s.assetId : null;
      const audioTrack = string(s.audioTrack, 160) ? s.audioTrack : null;
      const audioVolume = finite(s.audioVolume) && s.audioVolume >= 0 && s.audioVolume <= 1 ? s.audioVolume : null;
      const item = { from: s.from, to: s.to, theme, backgroundKind: kind === 'builtin' && !theme || kind === 'asset' && !assetId ? 'unknown' : kind, assetId, audioTrack, audioVolume, audioPlaying: s.audioPlaying === true && audioTrack !== null };
      if (item.backgroundKind === 'unknown') incomplete = true;
      segments.push(item); prior = s.to; covered += s.to - s.from;
    }
    return { version: 1, id: raw.id, startedAt, endedAt: raw.endedAt, elapsedMs: raw.elapsedMs, days, segments, precision: legacy ? 'legacy' : !incomplete && covered === raw.elapsedMs ? 'exact' : 'partial', legacy };
  }
  let state = { records: [], error: null, startedAt: null, historyNotice: NOTICE };
  const pending = new Map(); let dbPromise = null, queue = Promise.resolve(), spoolError = false, spoolReadFailed = false, loaded = false;
  function emit(type) { window.dispatchEvent(new CustomEvent(type, { detail: { error: state.error } })); }
  function failure(error) { const quota = /quota|capacity|limit/i.test(String(error && (error.name + ' ' + error.message))); state.error = (quota ? '自动记录存储配额或容量不足；没有覆盖或删除旧记录。' : '自动记录尚未保存：本地数据库读取或写入失败。') + ' 待补存记录保留并会在下次结算、返回页面或打开记录时重试。' + (spoolError ? ' 补存副本也未能写入，请保留本页，勿刷新。' : ''); emit('lockin-records-error'); }
  function saveSpool() {
    // An unreadable old spool is NOT an empty spool: never clear or overwrite unknown data.
    if (spoolReadFailed) { spoolError = true; return; }
    try { if (pending.size) localStorage.setItem(PENDING, JSON.stringify(Array.from(pending.values()))); else localStorage.removeItem(PENDING); spoolError = false; }
    catch (_) { spoolError = true; }
  }
  function loadSpool() {
    try {
      const raw = JSON.parse(localStorage.getItem(PENDING) || '[]');
      if (!Array.isArray(raw)) throw new Error('invalid pending ledger');
      const values = raw.map(value => normalize(value, false));
      if (values.some(value => !value)) throw new Error('invalid pending record retained');
      values.forEach(r => { if (!pending.has(r.id)) pending.set(r.id, r); });
      spoolReadFailed = false; return true;
    } catch (_) { spoolReadFailed = true; spoolError = true; return false; }
  }
  loadSpool();
  function database() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      let request, finished = false;
      const timer = setTimeout(() => fail(new Error('records open timeout')), 5000);
      function fail(error) { if (finished) return; finished = true; clearTimeout(timer); reject(error); }
      try { request = indexedDB.open(DB, 1); } catch (error) { fail(error); return; }
      request.onupgradeneeded = () => { if (finished) { request.transaction.abort(); return; } request.result.createObjectStore('records', { keyPath: 'id' }); request.result.createObjectStore('meta'); };
      request.onerror = () => fail(request.error || new Error('records open failed'));
      request.onblocked = () => fail(new Error('records database blocked'));
      request.onsuccess = () => { const db = request.result; if (finished) { db.close(); return; } finished = true; clearTimeout(timer); db.onversionchange = () => { db.close(); dbPromise = null; failure(new Error('records version changed')); }; resolve(db); };
    }).catch(error => { dbPromise = null; throw error; });
    return dbPromise;
  }
  function transact(db, stores, mode, work) {
    return new Promise((resolve, reject) => {
      let tx, value, cause, finished = false;
      const timer = setTimeout(() => { cause = new Error('records transaction timeout'); try { tx.abort(); } catch (_) {} fail(cause); }, 8000);
      function fail(error) { if (finished) return; finished = true; clearTimeout(timer); reject(error || cause || new Error('records transaction abort')); }
      try {
        tx = db.transaction(stores, mode);
        tx.oncomplete = () => { if (!finished) { finished = true; clearTimeout(timer); resolve(value); } };
        tx.onabort = () => fail(cause || tx.error); tx.onerror = () => {};
        work(tx, result => { value = result; }, error => { cause = error; tx.abort(); });
      } catch (error) { cause = error; if (tx) { try { tx.abort(); } catch (_) {} } fail(error); }
    });
  }
  async function legacyRecords() {
    // No nonexistent Studio database is created and no source transaction is ever readwrite.
    if (typeof indexedDB.databases === 'function') { const databases = await indexedDB.databases(); if (!databases.some(db => db.name === 'lockin-studio')) return []; }
    return new Promise((resolve, reject) => {
      let request, absent = false, finished = false, db;
      const timer = setTimeout(() => finish(new Error('legacy records read timeout')), 5000);
      function finish(error, values) { if (finished) return; finished = true; clearTimeout(timer); if (db) db.close(); error ? reject(error) : resolve(values || []); }
      try { request = indexedDB.open('lockin-studio'); } catch (error) { finish(error); return; }
      request.onupgradeneeded = () => { absent = true; request.transaction.abort(); };
      request.onerror = () => absent ? finish(null, []) : finish(request.error || new Error('legacy read failed'));
      request.onblocked = () => finish(new Error('legacy read blocked'));
      request.onsuccess = async () => {
        db = request.result; if (finished) { db.close(); return; }
        if (!db.objectStoreNames.contains('items')) { finish(null, []); return; }
        try {
          const values = await transact(db, ['items'], 'readonly', (tx, set) => { const req = tx.objectStore('items').getAll(); req.onsuccess = () => set(req.result); });
          const records = [];
          values.forEach(item => { if (!item || item.version !== 1 || item.kind !== 'focus' || item.source !== 'core-settlement' || !item.record || item.id !== 'focus:' + item.record.id || !stamp(item.createdAt) || !stamp(item.updatedAt)) return; const record = normalize(item.record, true); if (record) records.push(record); });
          finish(null, records);
        } catch (error) { finish(error); }
      };
    });
  }
  function bytes(value) { return typeof TextEncoder === 'function' ? new TextEncoder().encode(JSON.stringify(value)).byteLength : JSON.stringify(value).length * 3; }
  async function synchronize() {
    try {
      if (spoolReadFailed) loadSpool();
      const db = await database();
      // Source failure must not prevent new core settlements being durably recorded.
      let imported = [], importFailure = null;
      try { imported = await legacyRecords(); } catch (error) { importFailure = error; }
      const batch = new Map(imported.map(r => [r.id, r])); pending.forEach((r, id) => batch.set(id, r));
      const result = await transact(db, ['records', 'meta'], 'readwrite', (tx, set, abort) => {
        let all, meta, count = 0;
        function apply() {
          if (++count !== 2) return;
          try {
            const merged = new Map(), corrupt = [], existingIds = new Set();
            all.forEach(raw => { if (raw && typeof raw.id === 'string') existingIds.add(raw.id); const r = normalize(raw, raw && raw.legacy === true); if (r) merged.set(r.id, r); else corrupt.push(raw); });
            batch.forEach((r, id) => { const old = merged.get(id); if (!old && existingIds.has(id)) throw new Error('corrupt existing record retained'); if (!old || old.legacy && !r.legacy) { tx.objectStore('records').put(r); merged.set(id, r); } });
            const records = Array.from(merged.values()).sort((a, b) => a.endedAt - b.endedAt || a.id.localeCompare(b.id));
            if (all.length + Array.from(batch.keys()).filter(id => !existingIds.has(id)).length > MAX_RECORDS || bytes(records) + bytes(corrupt) > MAX_BYTES) throw new Error('records capacity limit');
            const startedAt = stamp(meta) ? meta : Date.now(); if (!stamp(meta)) tx.objectStore('meta').put(startedAt, 'startedAt');
            set({ records, startedAt, corrupt: corrupt.length });
          } catch (error) { abort(error); }
        }
        const r = tx.objectStore('records').getAll(); r.onsuccess = () => { all = r.result; apply(); };
        const m = tx.objectStore('meta').get('startedAt'); m.onsuccess = () => { meta = m.result; apply(); };
      });
      // A new event received during the await is not accidentally removed with this batch.
      batch.forEach((r, id) => { if (pending.get(id) === r) pending.delete(id); }); saveSpool();
      state = { records: result.records, startedAt: result.startedAt, error: null, historyNotice: NOTICE + (result.corrupt ? ' 检测到损坏旧条目，原件保留但未纳入统计。' : '') };
      const warnings = [];
      if (importFailure) warnings.push('旧仓库记录尚未读入；新结算记录已提交。下次打开或结算时自动重试，旧库保持原样。');
      if (spoolReadFailed) warnings.push('旧补存副本暂不可读取或格式损坏，原副本已保留且没有覆盖。新结算记录已提交；下次有效边界会重试读取旧副本。');
      if (spoolError && pending.size) warnings.push('仍有待补存记录仅在本页；补存副本未能写入，请保留本页，勿刷新。');
      state.error = warnings.length ? warnings.join(' ') : null;
      loaded = true; emit('lockin-records-change');
      if (state.error) emit('lockin-records-error');
      return !state.error;
    } catch (error) { failure(error); return false; }
  }
  function retry() { const next = queue.then(synchronize); queue = next.catch(() => {}); return next; }
  window.addEventListener('lockin:session-settled', event => {
    const raw = event.detail, record = normalize(raw, false); if (!record) return;
    pending.set(record.id, record); saveSpool(); retry();
  });
  window.addEventListener('pageshow', () => { if (loaded || state.error || pending.size) retry(); });
  window.addEventListener('lockin:session-ended', () => { if (state.error || pending.size) retry(); });
  window.addEventListener('lockin:records-checkpoint', () => { if (state.error || pending.size) retry(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && (state.error || pending.size)) retry(); });
  function statistics(records, options) {
    const list = Array.isArray(records) ? records : state.records, o = options || {}, days = {}, hours = Array(24).fill(0);
    const contains = day => (!o.from || day >= o.from) && (!o.to || day <= o.to);
    let totalMs = 0, knownMs = 0, contextUnknownMs = 0, recordsCount = 0;
    list.forEach(record => {
      let included = false;
      Object.keys(record.days).forEach(day => { if (contains(day)) { days[day] = (days[day] || 0) + record.days[day]; totalMs += record.days[day]; if (record.days[day] > 0) included = true; } });
      if (included) recordsCount++;
      record.segments.forEach(span => visitHours(span.from, span.to, (day, hour, ms) => { if (!contains(day)) return; hours[hour] += ms; knownMs += ms; if (span.backgroundKind === 'unknown') contextUnknownMs += ms; }));
    });
    return { days, totalMs, hours, knownMs, unknownMs: Math.max(0, totalMs - knownMs), contextUnknownMs, recordsCount };
  }
  const ready = retry();
  window.LockInRecords = Object.freeze({ ready, snapshot: () => clone(state), whenIdle: () => queue, retry, statistics, dayKey });
}());
