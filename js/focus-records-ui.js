/* Read-only focus statistics. The live scene stays untouched; no timer/media commands. */
(function () {
  'use strict';
  const records = window.LockInRecords, app = window.LockInApp;
  const root = document.getElementById('records-root'), entry = document.getElementById('records-open');
  if (!records || !app || !root || !entry) return;
  const today = document.getElementById('today-total');
  root.innerHTML = '<div class="records-shell"><header><h1 id="records-heading">专注记录</h1><button type="button" data-records="close" aria-label="关闭专注记录">×</button></header>' +
    '<div class="records-scroll"><p id="records-history"></p><p id="records-error" role="status" aria-live="polite" hidden></p>' +
    '<div class="records-period"><button type="button" data-records="previous" aria-label="上一期间">←</button><label>统计期间<select id="records-period"><option value="day">日</option><option value="week">周</option><option value="month" selected>月</option></select></label><label>日期<input id="records-date" type="date"></label><button type="button" data-records="next" aria-label="下一期间">→</button><button type="button" data-records="today">今天</button></div>' +
    '<h2 id="records-range"></h2><p id="records-summary" role="status" aria-live="polite"></p><section aria-label="本月专注日历"><h2 id="records-calendar-title"></h2><div id="records-calendar" class="records-calendar"></div></section>' +
    '<section aria-labelledby="records-hours-title"><h2 id="records-hours-title">0:00—24:00 专注分布</h2><p id="records-coverage"></p><ol id="records-hours" class="records-hours"></ol></section>' +
    '<section aria-label="已结算记录"><h2>本期间记录</h2><p>自动保存，无需手动存卡。暂停不计时；未知历史不会填进小时图。</p><ol id="records-list"></ol><button type="button" data-records="more" hidden>加载更多记录</button></section></div></div>';
  root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-labelledby', 'records-heading'); root.tabIndex = -1;
  const $ = selector => root.querySelector(selector), key = records.dayKey;
  const warning = document.createElement('p'); warning.id = 'records-warning'; warning.hidden = true; warning.setAttribute('role', 'status'); warning.setAttribute('aria-live', 'polite'); document.body.appendChild(warning);
  const message = document.createElement('p'); message.id = 'records-message'; message.hidden = true; message.setAttribute('role', 'status'); document.body.appendChild(message);
  let opened = false, previousFocus = null, inert = [], limit = 40, epoch = 0, ownedHistory = false;
  const historyId = 'lockin-records-v1';
  const duration = ms => { const seconds = Math.floor(ms / 1000), hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds % 3600 / 60); return (hours ? hours + '小时 ' : '') + minutes + '分 ' + seconds % 60 + '秒'; };
  const dateAt = value => { if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return new Date(); const [y, m, d] = value.split('-').map(Number); const out = new Date(y, m - 1, d, 12); return key(out.getTime()) === value ? out : new Date(); };
  $('#records-date').value = key(Date.now());
  function range() {
    const d = dateAt($('#records-date').value), mode = $('#records-period').value;
    let start = new Date(d.getFullYear(), d.getMonth(), d.getDate()), end = new Date(start);
    if (mode === 'month') { start = new Date(d.getFullYear(), d.getMonth(), 1); end = new Date(d.getFullYear(), d.getMonth() + 1, 0); }
    if (mode === 'week') { start.setDate(start.getDate() - (start.getDay() + 6) % 7); end = new Date(start); end.setDate(end.getDate() + 6); }
    return { from: key(start.getTime()), to: key(end.getTime()) };
  }
  function focusable(element) { if (!element || !element.isConnected || element.disabled || element.closest('[hidden],[inert]')) return false; const s = getComputedStyle(element); return s.display !== 'none' && s.visibility !== 'hidden'; }
  function guard() {
    const focus = app.getFocus(); let text = '';
    if (focus.recovery) text = '请先完成计时恢复决定，再查看记录。';
    else if (focus.editing) text = '请先完成时钟布局调整，再查看记录。';
    else if (focus.state === 'focus') text = '正在专注；请先暂停或结束，再查看记录。';
    else if (['studio-root', 'achievement-root'].some(id => { const el = document.getElementById(id); return el && !el.hidden; }) || document.getElementById('settings-panel')?.classList.contains('open')) text = '请先关闭当前面板，再查看记录。';
    if (text) { message.textContent = text; message.hidden = false; return false; }
    return true;
  }
  function syncWarning() { const state = records.snapshot(); warning.textContent = state.error || ''; warning.hidden = opened || !state.error; $('#records-error').textContent = state.error || ''; $('#records-error').hidden = !state.error; }
  function render() {
    syncWarning(); if (!opened) return;
    const state = records.snapshot(), interval = range(), stats = records.statistics(state.records, interval), loading = state.startedAt === null && !state.error;
    $('#records-history').textContent = state.historyNotice;
    $('#records-range').textContent = interval.from === interval.to ? interval.from : interval.from + ' — ' + interval.to;
    $('#records-summary').textContent = loading ? '正在读取本地记录…' : '已结算 ' + duration(stats.totalMs) + ' · ' + stats.recordsCount + '次 · ' + Object.keys(stats.days).filter(day => stats.days[day] > 0).length + '个专注日';
    $('#records-coverage').textContent = '已知时段 ' + duration(stats.knownMs) + '；旧记录 / 未知时段 ' + duration(stats.unknownMs) + '（未放入小时图）。' + (stats.contextUnknownMs ? ' 其中 ' + duration(stats.contextUnknownMs) + '只确认了时间，背景 / 声音未知。' : '') + ' 图中排除暂停与未计入的离开时间；按当前设备当地时间显示，夏令时重复小时合并。';
    const hours = $('#records-hours'); hours.replaceChildren(); const max = Math.max(1, ...stats.hours);
    stats.hours.forEach((ms, hour) => { const item = document.createElement('li'), label = document.createElement('span'), bar = document.createElement('i'), text = document.createElement('span'); label.textContent = String(hour).padStart(2, '0') + ':00'; text.textContent = duration(ms); bar.style.setProperty('--records-fill', (ms / max * 100).toFixed(2) + '%'); bar.setAttribute('aria-hidden', 'true'); item.dataset.hour = String(hour); item.dataset.ms = String(ms); item.append(label, bar, text); hours.appendChild(item); });
    const selected = dateAt($('#records-date').value), year = selected.getFullYear(), month = selected.getMonth();
    $('#records-calendar-title').textContent = year + '年' + (month + 1) + '月';
    const calendar = $('#records-calendar'); calendar.replaceChildren();
    ['一', '二', '三', '四', '五', '六', '日'].forEach(day => { const label = document.createElement('span'); label.textContent = day; label.setAttribute('aria-hidden', 'true'); calendar.appendChild(label); });
    for (let i = 0; i < (new Date(year, month, 1).getDay() + 6) % 7; i++) { const blank = document.createElement('span'); blank.setAttribute('aria-hidden', 'true'); calendar.appendChild(blank); }
    const calendarStats = records.statistics(state.records, { from: key(new Date(year, month, 1).getTime()), to: key(new Date(year, month + 1, 0).getTime()) });
    for (let day = 1; day <= new Date(year, month + 1, 0).getDate(); day++) { const date = key(new Date(year, month, day).getTime()), ms = calendarStats.days[date] || 0, button = document.createElement('button'); button.type = 'button'; button.dataset.recordsDay = date; button.dataset.ms = String(ms); button.textContent = day + '\n' + (ms ? Math.floor(ms / 60000) + '分' : '—'); button.setAttribute('aria-label', date + '，' + duration(ms)); if (date === $('#records-date').value) button.setAttribute('aria-current', 'date'); calendar.appendChild(button); }
    const relevant = state.records.filter(record => Object.keys(record.days).some(day => day >= interval.from && day <= interval.to && record.days[day] > 0)).reverse();
    const list = $('#records-list'); list.replaceChildren();
    relevant.slice(0, limit).forEach(record => { const item = document.createElement('li'), date = document.createElement('time'), text = document.createElement('span'); date.dateTime = new Date(record.endedAt).toISOString(); date.textContent = new Date(record.endedAt).toLocaleString(); text.textContent = duration(record.elapsedMs) + ' · ' + (record.precision === 'exact' ? '时段完整' : record.precision === 'legacy' ? '旧记录：时段 / 情境未知' : '部分时段或情境未知'); item.append(date, text); list.appendChild(item); });
    if (!relevant.length) { const item = document.createElement('li'); item.textContent = loading ? '正在读取本地记录…' : '本期间暂无已结算记录。进行中的计时不提前计入。'; list.appendChild(item); }
    $('[data-records="more"]').hidden = relevant.length <= limit;
  }
  function open(options) {
    if (opened) { records.retry(); render(); return true; }
    if (!guard()) return false;
    epoch++; previousFocus = document.activeElement; opened = true; root.hidden = false; message.hidden = true; message.textContent = '';
    inert = [document.getElementById('app'), document.getElementById('studio-nav'), today].filter(Boolean).map(el => [el, el.hasAttribute('inert')]); inert.forEach(([el]) => el.setAttribute('inert', ''));
    document.body.classList.add('records-open'); render(); root.focus({ preventScroll: true });
    if (!options || options.history !== false) { try { window.history.pushState(Object.assign({}, window.history.state, { lockinModal: historyId }), '', window.location.href); ownedHistory = true; } catch (_) { ownedHistory = false; } }
    records.retry(); return true;
  }
  function close(options) {
    if (!opened) return false;
    epoch++; opened = false; root.hidden = true; document.body.classList.remove('records-open'); inert.forEach(([el, was]) => { if (!was) el.removeAttribute('inert'); }); inert = []; syncWarning();
    const target = focusable(previousFocus) ? previousFocus : [entry, today && today.classList.contains('show') ? today : null, document.getElementById('settings-btn'), document.getElementById('clock-group')].find(focusable); if (target) target.focus({ preventScroll: true });
    if ((!options || options.history !== false) && ownedHistory && window.history.state?.lockinModal === historyId) { ownedHistory = false; window.history.back(); }
    return true;
  }
  entry.addEventListener('click', event => { event.stopPropagation(); open(); });
  if (today) { const syncToday = () => { const visible = today.classList.contains('show'); today.tabIndex = visible ? 0 : -1; today.setAttribute('aria-hidden', String(!visible)); }; new MutationObserver(syncToday).observe(today, { attributes: true, attributeFilter: ['class'] }); syncToday(); today.setAttribute('role', 'button'); today.setAttribute('aria-label', '查看专注记录与统计'); today.setAttribute('aria-controls', 'records-root'); today.addEventListener('click', event => { event.stopPropagation(); open(); }); today.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); if (!event.repeat) open(); } }); }
  root.addEventListener('click', event => {
    event.stopPropagation(); const button = event.target.closest('button'); if (!button) return;
    if (button.dataset.recordsDay) { $('#records-date').value = button.dataset.recordsDay; $('#records-period').value = 'day'; limit = 40; render(); return; }
    const action = button.dataset.records;
    if (action === 'close') { close(); return; }
    if (action === 'more') { limit += 40; render(); return; }
    if (action === 'today') $('#records-date').value = key(Date.now());
    if (action === 'previous' || action === 'next') { const d = dateAt($('#records-date').value), step = action === 'previous' ? -1 : 1, mode = $('#records-period').value; if (mode === 'month') { d.setDate(1); d.setMonth(d.getMonth() + step); } else d.setDate(d.getDate() + step * (mode === 'week' ? 7 : 1)); $('#records-date').value = key(d.getTime()); }
    limit = 40; render();
  });
  root.addEventListener('change', () => { limit = 40; render(); });
  ['pointerdown', 'pointermove', 'touchstart', 'touchend'].forEach(type => root.addEventListener(type, event => event.stopPropagation()));
  root.addEventListener('keydown', event => {
    if (!opened) return; event.stopPropagation(); if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    if (event.key !== 'Tab') return;
    const all = Array.from(root.querySelectorAll('button,input,select,[tabindex="0"]')).filter(focusable), first = all[0], last = all[all.length - 1];
    if (!first) { event.preventDefault(); root.focus(); }
    else if (event.shiftKey && (document.activeElement === first || document.activeElement === root)) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && (document.activeElement === last || document.activeElement === root)) { event.preventDefault(); first.focus(); }
  });
  document.addEventListener('focusin', event => { if (opened && !root.contains(event.target)) root.focus({ preventScroll: true }); }, true);
  window.addEventListener('popstate', () => { if (window.history.state?.lockinModal === historyId) { ownedHistory = true; open({ history: false }); } else { ownedHistory = false; close({ history: false }); } });
  window.addEventListener('pageshow', () => { if (opened && !guard()) close({ history: false }); else if (opened) { render(); root.focus({ preventScroll: true }); } });
  ['lockin-records-change', 'lockin-records-error'].forEach(type => window.addEventListener(type, render));
  records.ready.then(render); syncWarning();
  window.LockInRecordsUI = Object.freeze({ open: () => open(), close: () => close() });
}());
