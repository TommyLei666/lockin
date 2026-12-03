/* LockIn — 极简学习专注 PWA
 * 零依赖、零构建，全部离线可用。
 * 计时一律基于时间戳差值（Date.now），禁止用 setInterval/setTimeout 累加计数。
 */
(function () {
  'use strict';

  /* ============ 常量 ============ */
  const STORE_TOTAL = 'lockin.total';      // 今日专注累计 { date, ms, lastSessionId? }
  const STORE_SESSION = 'lockin.session';  // v1：未结束的专注 / 待确认恢复 / 待结算
  const STORE_GOAL = 'lockin.focusGoal';    // 目标分钟，0 = 自由正计时
  const STORE_PENDING = 'lockin.pending';   // 累计写入失败的结束记录，独立于当前会话重试
  const CHECKPOINT_MS = 15000;
  const RECOVERY_GAP_MS = 5 * 60 * 1000;
  const STORE_MASK = 'lockin.mask';        // 遮罩深度（百分比数字）
  const STORE_BG = 'lockin.bg';            // IndexedDB 不可用时的图片 dataURL 兜底
  const STORE_KEN = 'lockin.kenburns';     // 缓慢缩放开关
  const STORE_THEME = 'lockin.theme';      // 氛围主题（v0.1）
  const STORE_LAYOUT = 'lockin.layout';    // 时钟布局 {x, y, scale, opacity}（v0.2）
  const STORE_FONT = 'lockin.font';        // 字体：default | serif | mono | rounded
  const STORE_STYLE = 'lockin.style';      // 时间样式：flip | simple | tube | thin
  const FLIP_MS = 330;                     // 翻牌动画总时长，与 CSS 保持一致
  const DB_NAME = 'lockin';
  const DB_STORE = 'background';
  const DB_KEY = 'current';
  const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
  const FONTS = ['default', 'serif', 'mono', 'rounded'];    // v0.3 字体档位
  const STYLES = ['flip', 'simple', 'tube', 'thin'];     // v0.3 时间样式档位
  const STORE_CYCLE = 'lockin.cycle';            // 昼夜变化开关（v0.5，'0'=关，默认开不落盘）
  const STORE_WEATHER = 'lockin.weather';        // 天气联动配置 {on, lat, lon, label}（v0.5）
  const STORE_WCACHE = 'lockin.weather.cache';   // 天气缓存 v2 {city, code, dataAt, retrievedAt}
  const STORE_VIDEOBG = 'lockin.videoBg';        // 仅用于清理旧版持久化关闭记录；实拍每次打开默认开启

  /* ============ DOM 引用 ============ */
  const clockEl = document.getElementById('clock');
  const statusLine = document.getElementById('status-line');
  const statusText = document.getElementById('status-text');
  const controlsEl = document.getElementById('controls');
  const btnStart = document.getElementById('btn-start');
  const btnPause = document.getElementById('btn-pause');
  const btnResume = document.getElementById('btn-resume');
  const btnEnd = document.getElementById('btn-end');
  const focusActions = document.getElementById('focus-actions');
  const focusGoals = document.getElementById('focus-goals');
  const goalButtons = Array.prototype.slice.call(focusGoals.querySelectorAll('[data-goal]'));
  const customGoalEl = document.getElementById('focus-custom');
  const customMinutes = document.getElementById('focus-custom-minutes');
  const customApply = document.getElementById('focus-custom-apply');
  const customError = document.getElementById('focus-custom-error');
  const focusFeedback = document.getElementById('focus-feedback');
  const focusHint = document.getElementById('focus-hint');
  const recoveryEl = document.getElementById('focus-recovery');
  const recoveryText = document.getElementById('focus-recovery-text');
  const recoverCount = document.getElementById('btn-recover-count');
  const recoverSkip = document.getElementById('btn-recover-skip');
  const layoutTools = document.getElementById('layout-tools');
  const layoutDone = document.getElementById('layout-done');
  const todayEl = document.getElementById('today-total');
  const settingsBtn = document.getElementById('settings-btn');
  const settingsPanel = document.getElementById('settings-panel');
  const fileInput = document.getElementById('file-input');
  const kenToggle = document.getElementById('kenburns-toggle');
  const maskRange = document.getElementById('mask-range');
  const maskValue = document.getElementById('mask-value');
  const maskRow = document.getElementById('mask-row');
  const maskHint = document.getElementById('mask-hint');
  const resetBtn = document.getElementById('reset-bg');
  const bgCustom = document.getElementById('bg-custom');
  const imgEl = document.getElementById('bg-image');
  const videoEl = document.getElementById('bg-video');
  const appEl = document.getElementById('app');
  const themeCanvas = document.getElementById('bg-theme');
  const sceneRainCanvas = document.getElementById('scene-rain');
  const themePills = Array.prototype.slice.call(document.querySelectorAll('.theme-pill'));
  const fontPills = Array.prototype.slice.call(document.querySelectorAll('.opt-pill[data-font]'));
  const stylePills = Array.prototype.slice.call(document.querySelectorAll('.opt-pill[data-style]'));
  const clockGroup = document.getElementById('clock-group');
  const scaleRange = document.getElementById('scale-range');
  const scaleValue = document.getElementById('scale-value');
  const opacityRange = document.getElementById('opacity-range');
  const opacityValue = document.getElementById('opacity-value');
  const layoutToggle = document.getElementById('layout-toggle');
  const resetLayoutBtn = document.getElementById('reset-layout');
  const cycleToggle = document.getElementById('cycle-toggle');
  const weatherToggle = document.getElementById('weather-toggle');
  const weatherBox = document.getElementById('weather-box');
  const cityInput = document.getElementById('weather-city');
  const weatherSearchBtn = document.getElementById('weather-search');
  const weatherResults = document.getElementById('weather-results');
  const weatherStatusEl = document.getElementById('weather-status');
  const videoToggle = document.getElementById('videobg-toggle');
  const themeVideoLayer = document.getElementById('bg-theme-video');
  const posterEl = document.getElementById('bg-theme-poster');

  /* ============ 运行状态 ============ */
  let state = 'clock';        // clock | focus | paused
  let startTimestamp = 0;     // 本段专注开始的时间戳（时间戳算法核心）
  let accumulatedMs = 0;      // 之前暂停时已结算的毫秒数
  let lastRender = 0;         // 渲染节流用
  let lastDayKey = '';        // 跨天检测
  let lastDateStr = '';       // 日期行去重
  let settingsOpen = false;
  let wakeLock = null;
  let wakeLockEpoch = 0;
  let wakeLockPending = false;
  let sessionId = '';
  let sessionTemporary = false; // 无法迁移旧待结算记录时，不覆盖它，允许临时计时
  let volatileCompleted = [];    // 所有存储均失败时仅能在本页面暂存，明确提示勿刷新
  let sessionStartedAt = 0;
  let sessionSegments = []; // Optional v60 evidence; never changes core elapsed/day accounting.
  let recordsStartedAt = null, recordsSpanFrom = 0, recordsContext = null;
  const RECORD_SEGMENTS_MAX = 2048;
  let sessionDays = {};       // 已结算片段按当地自然日拆分，不改旧累计
  let goalMinutes = 25;
  let goalReached = false;
  let sessionSaveFailed = false;
  let endedPending = false;
  let recovery = null;        // {from,to}，待决定期间始终暂停，区间固定且可再次刷新
  let checkpointAt = 0;
  let backgroundAt = 0;
  let customGoalOpen = false;
  let controlsVisible = false;
  let controlsHideTimer = 0;
  let controlsIdleTimer = 0;
  let controlsActivityAt = 0;
  const CONTROLS_IDLE_MS = 10000; // 即使指针 / 焦点仍在附近，十秒无操作也强制隐身
  let feedbackTimer = 0;
  let focusActionUntil = 0;
  let lastFocusAction = null;
  let controlsPointerUntil = 0;
  let pointerNear = false;
  let lastPointerType = '';
  let focusKeyboard = true;    // 只有键盘 / 辅助技术焦点常驻；指针点击焦点不阻止淡出
  let focusDocked = false;
  let focusNormalTop = 0;
  let suppressLayoutClickUntil = 0;
  let bgUrl = null;           // 当前背景 objectURL
  let backgroundRef = null;   // 素材库集成引用；不耦合计时 / 场景引擎
  let hasImage = false;       // 当前背景是否为图片（Ken Burns 用）
  let maskLevel = 45;         // 遮罩深度滑杆值（仅自定义背景激活时生效）
  const digits = [];          // 6 位翻牌数字元素

  // 时钟布局（v0.2）：x/y 为相对默认居中布局的像素偏移，scale/opacity 为 0-1 小数
  let layout = { x: 0, y: 0, scale: 1, opacity: 1 };
  let layoutEditing = false;
  let layoutDragging = false;
  let layoutDragStart = null;

  const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reduceMotion = mq.matches;

  /* ============ 通用工具 ============ */
  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  function todayKey(at) {
    const d = new Date(typeof at === 'number' ? at : Date.now());
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  // 把毫秒格式化成 6 位数字串 HHMMSS（正计时用，小时封顶 99 防止破版）
  function formatHMS(ms) {
    const total = Math.floor(ms / 1000);
    const h = Math.min(99, Math.floor(total / 3600));
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    return pad2(h) + pad2(m) + pad2(s);
  }

  function formatTotal(ms) {
    const total = Math.floor(ms / 1000);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) return h + 'h ' + m + 'm';
    if (m > 0) return m + 'm';
    return s + 's';
  }

  /* ============ 翻牌钟 ============ */
  // 每位数字由 4 个半片组成：静态上半、静态下半、翻下的旧上半（leaf-top）、翻入的新下半（leaf-bottom）
  function makeDigit() {
    const el = document.createElement('div');
    el.className = 'flip-digit';
    el.dataset.value = '0';
    el.innerHTML =
      '<div class="top"><span>0</span></div>' +
      '<div class="bottom"><span>0</span></div>' +
      '<div class="leaf-top"><span>0</span></div>' +
      '<div class="leaf-bottom"><span>0</span></div>' +
      '<div class="seam"></div>';
    el._parts = {
      top: el.querySelector('.top > span'),
      bottom: el.querySelector('.bottom > span'),
      leafTop: el.querySelector('.leaf-top > span'),
      leafBottom: el.querySelector('.leaf-bottom > span')
    };
    el._timer = 0;
    digits.push(el);
    return el;
  }

  function makeColon() {
    const el = document.createElement('div');
    el.className = 'clock-colon';
    el.innerHTML = '<i></i><i></i>';
    return el;
  }

  function buildClock() {
    const groups = [2, 2, 2]; // 时 / 分 / 秒
    groups.forEach(function (count, gi) {
      if (gi > 0) clockEl.appendChild(makeColon());
      for (let i = 0; i < count; i++) clockEl.appendChild(makeDigit());
    });
  }

  // 翻牌动画：静态上半立即换成新数字，旧上半（leaf-top）3D 翻下遮挡；
  // 随后新下半（leaf-bottom）从 90deg 翻入，动画结束后再同步静态下半。
  function updateDigit(el, next) {
    const prev = el.dataset.value;
    if (prev === next) return;
    el.dataset.value = next;
    const p = el._parts;
    p.top.textContent = next;
    p.bottom.textContent = prev;
    p.leafTop.textContent = prev;
    p.leafBottom.textContent = next;
    clearTimeout(el._timer);
    el.classList.remove('flipping');
    void el.offsetWidth; // 强制回流，保证动画可被重新触发
    if (reduceMotion) {  // 减弱动态：不做翻牌，直接切换
      p.bottom.textContent = next;
      return;
    }
    el.classList.add('flipping');
    el._timer = setTimeout(function () {
      p.bottom.textContent = el.dataset.value;
      el.classList.remove('flipping');
    }, FLIP_MS);
  }

  function setDigits(str) {
    const label = str.slice(0, 2) + ':' + str.slice(2, 4) + ':' + str.slice(4, 6);
    if (clockEl.getAttribute('aria-label') !== label) clockEl.setAttribute('aria-label', label);
    for (let i = 0; i < digits.length; i++) {
      updateDigit(digits[i], str.charAt(i) || '0');
    }
  }

  /* ============ 状态行 ============ */
  function setStatusText(text, focusing) {
    if (statusText.textContent === text && statusLine.classList.contains('focusing') === !!focusing) return;
    statusText.textContent = text;
    statusLine.classList.toggle('focusing', !!focusing);
    statusLine.classList.remove('swap');
    void statusLine.offsetWidth;
    statusLine.classList.add('swap');
  }

  function updateDateLine(d) {
    const str = WEEKDAYS[d.getDay()] + ' · ' + (d.getMonth() + 1) + '月' + d.getDate() + '日';
    if (str === lastDateStr) return;
    lastDateStr = str;
    if (state === 'clock') setStatusText(str, false);
  }

  // 环境光晕状态（v0.1）：专注中琥珀呼吸 / 暂停琥珀静态 / 时钟模式白色恒定
  function syncHalo() {
    appEl.classList.toggle('focusing', state === 'focus');
    appEl.classList.toggle('paused', state === 'paused');
  }

  /* ============ 今日专注（localStorage，按自然日累计） ============ */
  function loadTodayMs() {
    try {
      const raw = localStorage.getItem(STORE_TOTAL);
      if (!raw) return 0;
      const obj = JSON.parse(raw);
      if (!obj || obj.date !== todayKey()) return 0; // 跨天自动清零
      return Number.isFinite(obj.ms) && obj.ms > 0 ? obj.ms : 0;
    } catch (e) {
      return 0;
    }
  }

  function showTodayTotal(ms) {
    todayEl.textContent = '今日专注 ' + formatTotal(ms);
    todayEl.classList.add('show');
  }

  function hideTodayTotal() {
    todayEl.classList.remove('show');
  }

  function refreshTodayDisplay() {
    const ms = loadTodayMs();
    if (ms > 0) showTodayTotal(ms);
    else hideTodayTotal();
  }

  // 结束先写 pending 记录，再以 session id 幂等结算；刷新落在两次写入之间也不重复。
  // 当天累计仅加该自然日片段，午夜前的时间不错误归入今天。
  // Addon notification is isolated from successful core settlement. No addon is required.
  function notifyCompletedSession(record) {
    try { window.dispatchEvent(new CustomEvent('lockin:session-settled', { detail: JSON.parse(JSON.stringify(record)) })); } catch (e) { /* addon failures never change settlement */ }
  }

  function commitCompletedSession(record) {
    try {
      const key = todayKey();
      let saved = null;
      try { saved = JSON.parse(localStorage.getItem(STORE_TOTAL) || 'null'); } catch (e) { /* 损坏视为无数据 */ }
      const sameDay = saved && saved.date === key;
      const settledIds = sameDay && Array.isArray(saved.settledSessionIds) ? saved.settledSessionIds.filter(function (id) { return typeof id === 'string'; }).slice(-255) : [];
      if (sameDay && typeof saved.lastSessionId === 'string' && settledIds.indexOf(saved.lastSessionId) === -1) settledIds.push(saved.lastSessionId);
      if (settledIds.indexOf(record.id) !== -1) { notifyCompletedSession(record); return true; }
      const previous = sameDay && Number.isFinite(saved.ms) && saved.ms > 0 ? saved.ms : 0;
      const addition = record.days && Number.isFinite(record.days[key]) ? Math.max(0, record.days[key]) : 0;
      settledIds.push(record.id);
      localStorage.setItem(STORE_TOTAL, JSON.stringify({ date: key, ms: previous + addition, lastSessionId: record.id, settledSessionIds: settledIds.slice(-256) }));
      notifyCompletedSession(record);
      return true;
    } catch (e) {
      showFeedback('浏览器存储不可用，本次计时仍可使用，但无法保存累计。');
      return false;
    }
  }

  function readPendingRecords() {
    try {
      const records = JSON.parse(localStorage.getItem(STORE_PENDING) || '[]');
      return Array.isArray(records) ? records.filter(function (record) {
        return record && record.version === 1 && record.state === 'completed' && typeof record.id === 'string' && record.days && typeof record.days === 'object';
      }) : [];
    } catch (e) { return []; }
  }

  function queueCompleted(record) {
    const records = readPendingRecords();
    if (!records.some(function (item) { return item.id === record.id; })) {
      if (records.length >= 128) return false; // 满额不丢弃任何旧记录
      records.push(record);
    }
    try { localStorage.setItem(STORE_PENDING, JSON.stringify(records)); return true; } catch (e) { return false; }
  }

  function retryPendingRecords() {
    const byId = new Map();
    readPendingRecords().concat(volatileCompleted).forEach(function (record) { byId.set(record.id, record); });
    if (!byId.size) { endedPending = false; syncStorageWarning(); return; }
    const remaining = Array.from(byId.values()).filter(function (record) { return !commitCompletedSession(record); });
    try {
      if (remaining.length) localStorage.setItem(STORE_PENDING, JSON.stringify(remaining));
      else localStorage.removeItem(STORE_PENDING);
      volatileCompleted = [];
    } catch (e) { volatileCompleted = remaining; }
    endedPending = remaining.length > 0;
    syncStorageWarning();
  }

  function checkDayChange() {
    const key = todayKey();
    if (key === lastDayKey) return;
    lastDayKey = key;
    if (state === 'clock') refreshTodayDisplay(); // 凌晨 0 点后自动重置显示
  }

  /* ============ Wake Lock（专注时保持屏幕常亮） ============ */
  // 失败一律静默（部分浏览器 / file:// 下不支持）；回到可见且专注中时重新申请。
  async function requestWakeLock() {
    if (!navigator.wakeLock || document.visibilityState !== 'visible' || state !== 'focus' || recovery || wakeLock || wakeLockPending) return;
    const epoch = ++wakeLockEpoch;
    wakeLockPending = true;
    try {
      const lock = await navigator.wakeLock.request('screen');
      if (epoch !== wakeLockEpoch || state !== 'focus' || recovery || document.hidden) {
        await lock.release(); // 申请尚未返回就暂停：迟到的锁立即释放
        return;
      }
      wakeLock = lock;
      lock.addEventListener('release', function () { if (wakeLock === lock) wakeLock = null; });
    } catch (e) { /* 不支持 / 拒绝不影响计时 */ }
    finally { if (epoch === wakeLockEpoch) wakeLockPending = false; }
  }

  async function releaseWakeLock() {
    ++wakeLockEpoch;
    wakeLockPending = false;
    const lock = wakeLock;
    wakeLock = null;
    try { if (lock) await lock.release(); } catch (e) { /* 静默 */ }
  }

  /* ============ 目标倒计时 / 自由正计时：显式动作与会话恢复 ============ */
  function remainingAllowance() {
    return goalMinutes ? Math.max(0, goalMinutes * 60000 - accumulatedMs) : Infinity;
  }

  function elapsedFocus(now) {
    return accumulatedMs + (state === 'focus' ? Math.min(remainingAllowance(), Math.max(0, now - startTimestamp)) : 0);
  }

  // Outside idle-hiding controls and transient feedback: never imply a failed write succeeded.
  function syncStorageWarning() {
    const el = document.getElementById('focus-storage-warning');
    const messages = [];
    if (sessionTemporary || sessionSaveFailed) messages.push('本段仅在此页面计时，最新进度未保存；请勿刷新或关页。');
    if (endedPending || volatileCompleted.length) messages.push('已结束记录待补存入累计；请保留此页面，存储恢复后重试。');
    el.textContent = messages.join(' ');
    el.hidden = !messages.length;
  }

  function splitFocusDays(days, from, to) {
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return;
    // Date 的本地午夜而非固定 24h，兼容夏令时。极端损坏数据不进入无界循环。
    for (let i = 0; from < to && i < 3700; i++) {
      const d = new Date(from);
      const midnight = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
      const until = Math.min(to, midnight);
      if (until <= from) break;
      const key = todayKey(from);
      days[key] = (days[key] || 0) + until - from;
      from = until;
    }
  }

  // Evidence follows existing timer boundaries; it owns no timer, media or elapsed state.
  function recordsReadContext() {
    if (backgroundAt || document.hidden) return recordsUnknownContext();
    let sound = null;
    try { sound = window.LockInAudio && window.LockInAudio.getSelection(); } catch (_) { /* unknown */ }
    const custom = bgCustom.classList.contains('active');
    const audioVolume = sound && typeof sound.volume === 'number' && Number.isFinite(sound.volume) && sound.volume >= 0 && sound.volume <= 1 ? sound.volume : null;
    return { theme: custom ? null : currentTheme, backgroundKind: custom ? (backgroundRef ? 'asset' : 'unknown') : 'builtin',
      assetId: custom && typeof backgroundRef === 'string' ? backgroundRef : null,
      audioTrack: sound && typeof sound.track === 'string' ? sound.track : null, audioVolume: audioVolume,
      audioPlaying: !!(sound && sound.playing === true && !sound.loading && audioVolume !== null && audioVolume > 0) };
  }
  function recordsUnknownContext() { return { theme: null, backgroundKind: 'unknown', assetId: null, audioTrack: null, audioVolume: null, audioPlaying: false }; }
  function recordsAppend(from, to, context) {
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return;
    const next = Object.assign({ from: from, to: to }, context || recordsUnknownContext());
    const last = sessionSegments[sessionSegments.length - 1];
    if (last && last.to === from && ['theme', 'backgroundKind', 'assetId', 'audioTrack', 'audioVolume', 'audioPlaying'].every(function (key) { return last[key] === next[key]; })) last.to = to;
    else if (sessionSegments.length < RECORD_SEGMENTS_MAX) sessionSegments.push(next);
    // Once full, keep earlier evidence and core ground truth; ledger reports partial coverage.
  }
  function recordsAdvance(until) {
    if (recordsSpanFrom && until > recordsSpanFrom) recordsAppend(recordsSpanFrom, until, recordsContext);
    if (!recordsSpanFrom || until > recordsSpanFrom) recordsSpanFrom = until;
  }
  function recordsContextBoundary() {
    if (state === 'focus' && recordsSpanFrom) {
      const now = Date.now();
      let until = startTimestamp + Math.min(remainingAllowance(), Math.max(0, now - startTimestamp));
      if (checkpointAt && now - checkpointAt >= RECOVERY_GAP_MS) until = Math.min(until, checkpointAt);
      recordsAdvance(until);
    }
    recordsContext = recordsReadContext();
  }
  window.addEventListener('lockin-audio-change', recordsContextBoundary);

  function settleRunning(now) {
    if (state !== 'focus') return;
    const until = startTimestamp + Math.min(remainingAllowance(), Math.max(0, now - startTimestamp));
    recordsAdvance(until);
    splitFocusDays(sessionDays, startTimestamp, until);
    accumulatedMs += until - startTimestamp;
    startTimestamp = until;
  }

  function validGoal(value) {
    return Number.isInteger(value) && value >= 0 && value <= 720;
  }

  function showFeedback(text) {
    clearTimeout(feedbackTimer);
    focusFeedback.textContent = text;
    feedbackTimer = setTimeout(function () { focusFeedback.textContent = ''; }, 6500);
  }

  function focusStatus() {
    if (state === 'clock') return;
    const target = goalMinutes ? ' · 目标 ' + goalMinutes + ' 分' : ' · 自由计时';
    setStatusText((state === 'focus' ? '专注中' : '已暂停') + (goalReached ? ' · 目标已达成' : target), state === 'focus');
  }

  function checkFocusGoal(now) {
    if (state === 'clock' || (goalReached && state === 'paused') || !goalMinutes || elapsedFocus(now) < goalMinutes * 60000) return;
    const first = !goalReached;
    settleRunning(now); // cap actual interval/day split at its deadline
    goalReached = true;
    state = 'paused';
    startTimestamp = 0;
    releaseWakeLock();
    syncFocusUI();
    if (first) showFeedback('已完成 ' + goalMinutes + ' 分钟目标。做得很好，结束后计入累计。');
    persistSession(now);
  }

  function persistSession(now) {
    if (state === 'clock' || !sessionId) return;
    checkFocusGoal(now);
    if (state === 'focus') settleRunning(now);
    checkpointAt = now;
    const record = {
      version: 1, id: sessionId, state: state, startedAt: sessionStartedAt,
      elapsedMs: accumulatedMs, runningSince: state === 'focus' ? startTimestamp : 0,
      checkpointAt: now, goalMinutes: goalMinutes, goalReached: goalReached,
      days: sessionDays, recovery: recovery, recordsVersion: 1, recordsStartedAt: recordsStartedAt, segments: sessionSegments
    };
    if (!sessionTemporary) {
      try { localStorage.setItem(STORE_SESSION, JSON.stringify(record)); sessionSaveFailed = false; }
      catch (e) { sessionSaveFailed = true; }
    }
    syncStorageWarning();
    try { window.dispatchEvent(new Event('lockin:records-checkpoint')); } catch (_) { /* optional ledger retry only */ }
  }

  function removeSession() {
    try { localStorage.removeItem(STORE_SESSION); } catch (e) { /* 静默 */ }
  }

  function syncFocusUI() {
    const idle = state === 'clock';
    btnStart.hidden = !idle;
    btnPause.hidden = state !== 'focus';
    btnResume.hidden = state !== 'paused' || goalReached;
    btnEnd.hidden = idle;
    [btnStart, btnPause, btnResume, btnEnd].forEach(function (button) { button.disabled = layoutEditing || !!recovery; });
    focusActions.hidden = !!recovery;
    focusGoals.hidden = !idle || layoutEditing;
    goalButtons.forEach(function (button) {
      const selected = button.dataset.goal === 'custom' ? goalMinutes > 0 && [25, 40, 60].indexOf(goalMinutes) === -1 : Number(button.dataset.goal) === goalMinutes;
      button.setAttribute('aria-pressed', String(selected));
      if (button.dataset.goal === 'custom') {
        button.setAttribute('aria-expanded', String(customGoalOpen));
        button.textContent = selected ? goalMinutes + ' 分' : '自定义';
      }
      button.disabled = !idle || layoutEditing;
    });
    customGoalEl.hidden = !idle || !customGoalOpen || layoutEditing;
    customMinutes.disabled = !idle || layoutEditing;
    customApply.disabled = !idle || layoutEditing;
    recoveryEl.hidden = !recovery;
    recoverCount.disabled = layoutEditing;
    recoverSkip.disabled = layoutEditing;
    if (recovery) {
      const gapMinutes = Math.max(1, Math.round((recovery.to - recovery.from) / 60000));
      recoveryText.textContent = '已在离开前的检查点暂停。离开约 ' + gapMinutes + ' 分钟：是否计入这段时间' + (goalMinutes ? '（最多计至目标）' : '') + '？确认前不会继续或结算。';
      recoverCount.textContent = goalMinutes ? '计入，未到目标则继续' : '计入离开时间并继续';
    }
    focusHint.hidden = !!recovery;
    focusHint.textContent = layoutEditing ? '布局编辑中 · 点击完成后再操作专注' :
      idle ? (goalMinutes ? '目标倒计时 · 空格开始 / 暂停' : '自由正计时 · 空格开始 / 暂停') :
      goalReached ? '目标已完成 · 结束后可开始新一段' : '空格暂停 / 继续 · Esc 暂停';
    syncHalo();
    focusStatus();
    updateControlsViewport();
  }

  function mayAct() {
    return !layoutEditing && !settingsOpen && !recovery;
  }

  function startFocus() {
    if (state !== 'clock' || !mayAct() || customGoalOpen) return;
    // 先重试旧累计；失败时移入独立队列，不让「开始」变成无反应。
    retryPendingRecords();
    sessionTemporary = false;
    try {
      const pending = JSON.parse(localStorage.getItem(STORE_SESSION) || 'null');
      if (pending && pending.version === 1 && pending.state === 'completed') {
        if (commitCompletedSession(pending)) removeSession();
        else if (queueCompleted(pending)) {
          removeSession();
          showFeedback('上次记录已保留等待补存，可以继续专注。');
        } else {
          sessionTemporary = true;
          showFeedback('存储空间不足：上次记录已保留，本段仅临时计时，请勿刷新或关页。');
        }
      }
    } catch (e) { /* 存储完全不可用仍允许临时计时 */ }
    const now = Date.now();
    state = 'focus';
    sessionId = 'focus-' + now.toString(36) + '-' + Math.random().toString(36).slice(2, 10);
    sessionStartedAt = now;
    recordsStartedAt = now; sessionSegments = []; recordsSpanFrom = now; recordsContext = recordsReadContext();
    startTimestamp = now;
    accumulatedMs = 0;
    sessionDays = {};
    goalReached = false;
    hideTodayTotal();
    syncFocusUI();
    persistSession(now);
    revealFocusControls();
    requestWakeLock();
    render(now);
  }

  function pauseFocus() {
    if (state !== 'focus' || !mayAct()) return;
    const now = Date.now();
    settleRunning(now);
    startTimestamp = 0;
    state = 'paused';
    checkFocusGoal(now);
    releaseWakeLock();
    syncFocusUI();
    persistSession(now);
    revealFocusControls();
    render(now);
  }

  function resumeFocus() {
    if (state !== 'paused' || goalReached || !mayAct()) return;
    const now = Date.now();
    startTimestamp = now;
    recordsSpanFrom = now; recordsContext = recordsReadContext();
    state = 'focus';
    syncFocusUI();
    persistSession(now);
    revealFocusControls();
    requestWakeLock();
    render(now);
  }

  function endFocus() {
    if (state === 'clock' || !mayAct()) return;
    const now = Date.now();
    settleRunning(now);
    checkFocusGoal(now);
    const record = { version: 1, id: sessionId, state: 'completed', endedAt: now, elapsedMs: accumulatedMs, days: sessionDays, startedAt: recordsStartedAt, recordsVersion: 1, segments: sessionSegments };
    const wasTemporary = sessionTemporary;
    let pendingSaved = false;
    if (wasTemporary) pendingSaved = queueCompleted(record);
    else {
      try { localStorage.setItem(STORE_SESSION, JSON.stringify(record)); pendingSaved = true; } catch (e) { /* 尽力保存 */ }
    }
    const committed = commitCompletedSession(record);
    if (!committed) {
      volatileCompleted.push(record); // also retain a retry handle for a durable completed snapshot
      if (!pendingSaved) showFeedback('本次记录仅暂存在此页面，存储恢复后会重试；请勿刷新或关页。');
    }
    state = 'clock'; // 先切状态，双击绝不再次结算
    startTimestamp = 0;
    accumulatedMs = 0;
    sessionId = '';
    sessionSegments = []; recordsStartedAt = null; recordsSpanFrom = 0; recordsContext = null;
    sessionDays = {};
    goalReached = false;
    // 若无法写 pending，不能让旧 running 快照在刷新后复活并再次结算。
    if (!wasTemporary && (committed || !pendingSaved)) removeSession();
    sessionTemporary = false;
    sessionSaveFailed = false;
    endedPending = !committed || readPendingRecords().length > 0;
    syncStorageWarning();
    releaseWakeLock();
    syncFocusUI();
    refreshTodayDisplay();
    lastDateStr = '';
    updateDateLine(new Date(now));
    revealFocusControls();
    render(now);
    try { window.dispatchEvent(new CustomEvent('lockin:session-ended', { detail: { id: record.id, committed: committed } })); } catch (e) { /* optional result UI */ }
  }

  function beginRecovery(from, to) {
    if (recovery || state !== 'focus') return;
    checkFocusGoal(from);
    if (goalReached) { persistSession(to); return; }
    settleRunning(from);
    state = 'paused';
    startTimestamp = 0;
    recovery = { from: from, to: Math.max(from, to) };
    releaseWakeLock();
    syncFocusUI();
    persistSession(to);
    revealFocusControls();
  }

  function decideRecovery(includeGap) {
    if (!recovery || layoutEditing || settingsOpen) return;
    const now = Date.now();
    const gap = recovery;
    recovery = null; // 决定先清除，固定区间只计一次
    if (includeGap) {
      const until = gap.from + Math.min(remainingAllowance(), gap.to - gap.from);
      recordsAppend(gap.from, until, recordsUnknownContext());
      splitFocusDays(sessionDays, gap.from, until);
      accumulatedMs += until - gap.from;
      state = 'focus';
      startTimestamp = now; // 决策等待时间不计入
      recordsSpanFrom = now; recordsContext = recordsReadContext();
    }
    checkFocusGoal(now);
    syncFocusUI();
    persistSession(now);
    revealFocusControls();
    if (includeGap) requestWakeLock();
    render(now);
  }

  function restoreSession() {
    retryPendingRecords();
    try {
      const savedGoal = localStorage.getItem(STORE_GOAL);
      const rawGoal = savedGoal !== null && /^\d+$/.test(savedGoal) ? Number(savedGoal) : 25;
      if (validGoal(rawGoal)) goalMinutes = rawGoal;
      const record = JSON.parse(localStorage.getItem(STORE_SESSION) || 'null');
      if (!record || record.version !== 1 || typeof record.id !== 'string') { syncFocusUI(); return; }
      if (record.state === 'completed') {
        endedPending = !commitCompletedSession(record);
        if (!endedPending) removeSession();
        else volatileCompleted.push(record);
        syncStorageWarning();
        syncFocusUI();
        return;
      }
      if (['focus', 'paused'].indexOf(record.state) === -1 || !Number.isFinite(record.elapsedMs) || record.elapsedMs < 0 ||
          !Number.isFinite(record.checkpointAt) || record.checkpointAt <= 0) { syncFocusUI(); return; }
      const now = Date.now();
      state = record.state;
      sessionId = record.id;
      sessionStartedAt = Number.isFinite(record.startedAt) ? record.startedAt : record.checkpointAt;
      recordsStartedAt = record.recordsVersion === 1 ? (Number.isFinite(record.recordsStartedAt) ? record.recordsStartedAt : null) : (Number.isFinite(record.startedAt) ? record.startedAt : null);
      sessionSegments = [];
      if (record.recordsVersion === 1 && Array.isArray(record.segments)) record.segments.slice(0, RECORD_SEGMENTS_MAX).forEach(function (span) {
        if (span && Number.isFinite(span.from) && Number.isFinite(span.to) && span.to > span.from && span.to <= record.checkpointAt && ['builtin', 'asset', 'unknown'].indexOf(span.backgroundKind) !== -1) {
          sessionSegments.push({ from: span.from, to: span.to, theme: typeof span.theme === 'string' ? span.theme : null, backgroundKind: span.backgroundKind, assetId: typeof span.assetId === 'string' ? span.assetId : null, audioTrack: typeof span.audioTrack === 'string' ? span.audioTrack : null, audioVolume: typeof span.audioVolume === 'number' && Number.isFinite(span.audioVolume) && span.audioVolume >= 0 && span.audioVolume <= 1 ? span.audioVolume : null, audioPlaying: span.audioPlaying === true });
        }
      });
      recordsSpanFrom = record.checkpointAt; recordsContext = recordsUnknownContext();
      accumulatedMs = record.elapsedMs;
      checkpointAt = record.checkpointAt;
      sessionDays = {};
      if (record.days && typeof record.days === 'object') Object.keys(record.days).forEach(function (key) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(key) && Number.isFinite(record.days[key]) && record.days[key] >= 0) sessionDays[key] = record.days[key];
      });
      // Untargeted v1 records were free elapsed sessions, not new 25m sessions.
      goalMinutes = validGoal(record.goalMinutes) ? record.goalMinutes : 0;
      goalReached = !!record.goalReached;
      if (record.recovery && Number.isFinite(record.recovery.from) && Number.isFinite(record.recovery.to) && record.recovery.to >= record.recovery.from) {
        recovery = { from: record.recovery.from, to: record.recovery.to };
        state = 'paused';
      }
      // Preserve recorded legacy overrun instead of deleting earned time.
      if (goalMinutes && accumulatedMs >= goalMinutes * 60000) { state = 'paused'; goalReached = true; recovery = null; }
      startTimestamp = state === 'focus' ? record.checkpointAt : 0;
      hideTodayTotal();
      if (state === 'focus' && now - checkpointAt >= RECOVERY_GAP_MS) beginRecovery(checkpointAt, now);
      else {
        syncFocusUI();
        persistSession(now);
        if (state === 'focus') requestWakeLock();
      }
      checkFocusGoal(now);
      recordsContextBoundary();
      if (recovery) revealFocusControls();
    } catch (e) { syncFocusUI(); /* 存储不可用 / 损坏，不阻止启动 */ }
  }

  // 检查点只在前台定期保存；冻结/后台长间隔回来时先决策，不能默默计入一整夜。
  function checkpointFocus() {
    if (document.hidden || backgroundAt) return;
    if (endedPending || volatileCompleted.length) {
      retryPendingRecords();
      if (state === 'clock') refreshTodayDisplay();
    }
    if (state === 'clock') return;
    const now = Date.now();
    if (state === 'focus' && checkpointAt && now - checkpointAt >= RECOVERY_GAP_MS) beginRecovery(checkpointAt, now);
    else persistSession(now);
  }

  /* ============ 渲染循环（时间戳算法） ============ */
  // 每帧读取 Date.now() 与 startTimestamp 求差，后台被冻结再回来时间依然准确；
  // 显示节流到每 100ms 一次，翻牌动画本身由 CSS 完成。
  function render(now) {
    checkDayChange();
    if (state === 'clock') {
      const d = new Date(now);
      setDigits(pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds()));
      updateDateLine(d);
    } else {
      // 先检查长冻结再渲染/达标，避免恢复瞬间把整夜计入目标。
      if (state === 'focus' && checkpointAt && now - checkpointAt >= RECOVERY_GAP_MS && !document.hidden && !backgroundAt) beginRecovery(checkpointAt, now);
      checkFocusGoal(now);
      const elapsed = elapsedFocus(now);
      const display = goalMinutes ? Math.ceil(Math.max(0, goalMinutes * 60000 - elapsed) / 1000) * 1000 : elapsed;
      setDigits(formatHMS(display));
    }
  }

  let loopRaf = 0;

  function loop() {
    tickCustomGlass(performance.now());
    loopRaf = requestAnimationFrame(loop);
    const now = Date.now();
    if (now - lastRender < 100) return;
    lastRender = now;
    render(now);
  }

  // 回到可见时立即补渲染并确保主循环唯一且存活（后台冻结恢复后显示不滞后）
  function kickClock() {
    lastRender = 0;
    cancelAnimationFrame(loopRaf);
    loopRaf = requestAnimationFrame(loop);
    render(Date.now());
  }

  /* ============ 控制显隐：指针接近 / 触摸揭示 / 键盘焦点 ============ */
  function controlsPinned() {
    // 仅短暂保护正在点按 / 键盘操作的目标；自定义、恢复、编辑模式均不能常驻挡图。
    return Date.now() < controlsPointerUntil ||
      (focusKeyboard && (controlsEl.contains(document.activeElement) || clockGroup.contains(document.activeElement) || layoutTools.contains(document.activeElement)));
  }

  function setControlsVisible(visible) {
    controlsVisible = !!visible;
    if (!controlsVisible) {
      // 空闲隐藏也移开键盘焦点；保留输入值、目标和待恢复决定，不让隐藏层占焦。
      const focused = document.activeElement;
      if (controlsEl.contains(focused) || layoutTools.contains(focused)) focused.blur();
      clearTimeout(controlsHideTimer);
      clearTimeout(controlsIdleTimer);
      controlsHideTimer = 0;
      controlsIdleTimer = 0;
      controlsPointerUntil = 0;
    }
    appEl.classList.toggle('focus-ui-visible', controlsVisible);
    controlsEl.classList.toggle('show', controlsVisible);
    controlsEl.setAttribute('aria-hidden', String(!controlsVisible));
    controlsEl.toggleAttribute('inert', !controlsVisible);
    layoutTools.toggleAttribute('inert', !controlsVisible);
    // inert 之外保留 tabindex 兜底；隐藏控件不会成为看不见的 Tab 目标。
    [controlsEl, layoutTools].forEach(function (container) {
      container.querySelectorAll('button, input').forEach(function (element) {
        if (controlsVisible) element.removeAttribute('tabindex');
        else element.setAttribute('tabindex', '-1');
      });
    });
  }

  function scheduleControlsHide(delay) {
    clearTimeout(controlsHideTimer);
    controlsHideTimer = setTimeout(function () {
      controlsHideTimer = 0;
      if (controlsPinned() || pointerNear) return;
      setControlsVisible(false);
    }, typeof delay === 'number' ? delay : 1400);
  }

  function revealFocusControls(userActivity) {
    if (!userActivity && !controlsVisible) return; // 被动事件只能维护已显示 UI，绝不从隐藏态自行弹出
    const now = Date.now();
    if (userActivity) controlsActivityAt = now;
    // 检查点 / 达标 / 恢复等程序事件不能自行唤出 UI，或延长闲置倒计时。
    const remaining = CONTROLS_IDLE_MS - (now - controlsActivityAt);
    if (!controlsActivityAt || remaining <= 0) return;
    clearTimeout(controlsHideTimer);
    clearTimeout(controlsIdleTimer);
    setControlsVisible(true);
    controlsIdleTimer = setTimeout(function () { setControlsVisible(false); }, remaining);
    // 触屏按十秒无操作隐藏；鼠标离开附近后更早淡出。
    if (lastPointerType !== 'touch' && !pointerNear) scheduleControlsHide();
  }

  function insideNearRect(x, y, rect, margin) {
    return rect.width > 0 && rect.height > 0 && x >= rect.left - margin && x <= rect.right + margin && y >= rect.top - margin && y <= rect.bottom + margin;
  }

  function nearFocusControlArea(x, y) {
    // 唤出锚点仅是按钮所在行：不把大时钟、整个容器或停靠背景算成热区。
    const rect = controlsEl.getBoundingClientRect();
    const width = Math.min(320, rect.width);
    const anchor = {
      left: rect.left + (rect.width - width) / 2,
      right: rect.left + (rect.width + width) / 2,
      top: rect.top,
      bottom: rect.top + Math.min(46, rect.height),
      width: width,
      height: Math.min(46, rect.height)
    };
    if (insideNearRect(x, y, anchor, 12)) return true;
    // 预设、输入及恢复按钮按各自真实边界 + 12px 判定；隐藏行不参与。
    const targets = Array.prototype.slice.call(controlsEl.querySelectorAll('button, input'));
    if (layoutEditing) targets.push(layoutDone);
    return targets.some(function (element) {
      return !element.closest('[hidden]') && insideNearRect(x, y, element.getBoundingClientRect(), 12);
    });
  }

  function onFocusPointerMove(event) {
    if (event.pointerType === 'touch') {
      pointerNear = false; // 不依赖移动端会粘住的 :hover
      if (controlsVisible && (layoutDragging || controlsEl.contains(event.target))) revealFocusControls(true);
      return;
    }
    focusKeyboard = false;
    lastPointerType = event.pointerType || 'mouse';
    pointerNear = nearFocusControlArea(event.clientX, event.clientY);
    if (pointerNear) revealFocusControls(true);
    else if (controlsVisible && !controlsHideTimer) scheduleControlsHide();
  }

  function setGoal(minutes) {
    if (state !== 'clock' || layoutEditing || !validGoal(minutes)) return;
    goalMinutes = minutes;
    customGoalOpen = false;
    customError.textContent = '';
    customMinutes.removeAttribute('aria-invalid');
    try { localStorage.setItem(STORE_GOAL, String(minutes)); } catch (e) { /* 静默 */ }
    syncFocusUI();
    revealFocusControls();
  }

  function applyCustomGoal() {
    if (state !== 'clock' || layoutEditing) return;
    const text = customMinutes.value.trim();
    const minutes = Number(text);
    if (!/^\d+$/.test(text) || !Number.isInteger(minutes) || minutes < 1 || minutes > 720) {
      customError.textContent = '请输入 1–720 之间的整数分钟。';
      customMinutes.setAttribute('aria-invalid', 'true');
      revealFocusControls();
      return;
    }
    setGoal(minutes);
    // 收起输入后移交焦点，避免软键盘 / 已隐藏输入一直占焦。
    btnStart.focus({ preventScroll: true });
  }

  function updateControlsViewport() {
    const viewport = window.visualViewport;
    const height = viewport ? viewport.height : window.innerHeight;
    const top = viewport ? viewport.offsetTop : 0;
    const keyboardOpen = window.innerHeight - height > 120;
    const expanded = customGoalOpen || !!recovery;
    const reserve = expanded ? 205 : (state === 'clock' ? 110 : 46);
    // 停靠时以相同的 46px 占位重新测量，且在同一任务中还原，不产生可见跳动。
    // 不受用户对时钟单独的位移 / 缩放影响，也可适应横竖屏与软键盘变化。
    if (focusDocked) {
      controlsEl.classList.remove('viewport-dock');
      appEl.classList.remove('controls-docked');
    }
    focusNormalTop = controlsEl.getBoundingClientRect().top;
    focusDocked = keyboardOpen || focusNormalTop + reserve > top + height - 34 || height < 440;
    controlsEl.classList.toggle('viewport-dock', focusDocked);
    appEl.classList.toggle('controls-docked', focusDocked);
    const available = Math.max(100, Math.min(height - 24, expanded ? 270 : 170));
    controlsEl.style.setProperty('--controls-dock-top', (top + height - available - 12) + 'px');
    controlsEl.style.setProperty('--controls-dock-height', available + 'px');
    settingsPanel.style.setProperty('--settings-max-height', Math.max(80, height - 84) + 'px');
  }

  function editableTarget(target) {
    return !!(target && target.closest && target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])'));
  }

  function runFocusAction(action) {
    const now = Date.now();
    // 动作先于首帧 / visibilitychange 到达时仍不能静默结算长冻结。
    if (state === 'focus' && checkpointAt && now - checkpointAt >= RECOVERY_GAP_MS) {
      beginRecovery(checkpointAt, now);
      return;
    }
    if (now < focusActionUntil && action === lastFocusAction) return;
    lastFocusAction = action;
    focusActionUntil = now + 300;
    const focused = document.activeElement;
    action();
    // 当前动作按钮会被隐藏时，将键盘焦点留在一个可见控件上。
    if (focusKeyboard && focused && controlsEl.contains(focused) && (focused.hidden || focused.closest('[hidden]'))) {
      const next = state === 'focus' ? btnPause : state === 'paused' ? btnResume : btnStart;
      if (!next.hidden && !next.disabled) next.focus({ preventScroll: true });
    }
  }

  function bindFocusControls() {
    btnStart.addEventListener('click', function () { runFocusAction(startFocus); });
    btnPause.addEventListener('click', function () { runFocusAction(pauseFocus); });
    btnResume.addEventListener('click', function () { runFocusAction(resumeFocus); });
    btnEnd.addEventListener('click', function () { runFocusAction(endFocus); });
    recoverCount.addEventListener('click', function () { runFocusAction(function () { decideRecovery(true); }); });
    recoverSkip.addEventListener('click', function () { runFocusAction(function () { decideRecovery(false); }); });
    goalButtons.forEach(function (button) {
      button.addEventListener('click', function () {
        if (state !== 'clock' || layoutEditing) return;
        if (button.dataset.goal !== 'custom') { setGoal(Number(button.dataset.goal)); return; }
        customGoalOpen = !customGoalOpen;
        customError.textContent = '';
        customMinutes.removeAttribute('aria-invalid');
        if (customGoalOpen) customMinutes.value = goalMinutes ? String(goalMinutes) : '';
        syncFocusUI();
        revealFocusControls();
        if (customGoalOpen) customMinutes.focus({ preventScroll: true });
      });
    });
    customApply.addEventListener('click', applyCustomGoal);
    let composing = false;
    document.addEventListener('compositionstart', function () { composing = true; });
    document.addEventListener('compositionend', function () { composing = false; });
    customMinutes.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' && !composing && !event.isComposing && !event.repeat && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) { event.preventDefault(); applyCustomGoal(); }
    });
    document.addEventListener('pointermove', onFocusPointerMove, { passive: true });
    document.addEventListener('pointerdown', function (event) {
      focusKeyboard = false;
      lastPointerType = event.pointerType || 'mouse';
      const touching = lastPointerType === 'touch';
      pointerNear = touching ? false : nearFocusControlArea(event.clientX, event.clientY);
      const touchTarget = controlsEl.contains(event.target) || clockGroup.contains(event.target) || layoutTools.contains(event.target);
      if ((touching && touchTarget) || (!touching && pointerNear)) {
        controlsPointerUntil = Date.now() + 1200;
        revealFocusControls(true);
      }
    }, { passive: true });
    document.addEventListener('pointerleave', function () { pointerNear = false; scheduleControlsHide(); });
    window.addEventListener('blur', function () { pointerNear = false; scheduleControlsHide(); });
    document.addEventListener('focusin', function (event) {
      if (clockGroup.contains(event.target) || controlsEl.contains(event.target) || layoutTools.contains(event.target)) revealFocusControls(focusKeyboard);
    });
    controlsEl.addEventListener('focusout', function () { if (controlsVisible) scheduleControlsHide(); });
    controlsEl.addEventListener('click', function () { revealFocusControls(true); });
    controlsEl.addEventListener('input', function () { revealFocusControls(true); });
    layoutTools.addEventListener('click', function () { revealFocusControls(true); });
    document.addEventListener('keydown', function (event) {
      if (!event.isComposing && event.keyCode !== 229) focusKeyboard = true;
      if (controlsEl.contains(event.target) || clockGroup.contains(event.target) || layoutTools.contains(event.target)) revealFocusControls(true);
      // 仅 return 不会阻止按钮原生 Enter 重复激活；必须取消重复按键默认动作。
      if (event.repeat && (event.key === 'Enter' || event.code === 'Space' || event.key === ' ') &&
          event.target && event.target.closest && event.target.closest('#controls button')) {
        event.preventDefault();
        return;
      }
      if (composing || event.isComposing || event.keyCode === 229 || event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || editableTarget(event.target)) return;
      if (event.key === 'Escape') {
        if (settingsOpen) { closeSettings(); settingsBtn.focus({ preventScroll: true }); }
        else if (layoutEditing) setEditing(false);
        else if (customGoalOpen) { customGoalOpen = false; syncFocusUI(); revealFocusControls(); }
        else if (state === 'focus' && !recovery) runFocusAction(pauseFocus);
        else return;
        event.preventDefault();
        return;
      }
      if (event.code !== 'Space' && event.key !== ' ' && event.key !== 'Spacebar') return;
      // 按钮上空格保留原生点击，不同时触发全局切换。
      if (event.target && event.target.closest && event.target.closest('button, a, label')) return;
      if (settingsOpen || layoutEditing || recovery || customGoalOpen) return;
      event.preventDefault();
      revealFocusControls(true);
      runFocusAction(state === 'clock' ? startFocus : state === 'focus' ? pauseFocus : resumeFocus);
    });
    window.addEventListener('resize', updateControlsViewport);
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', updateControlsViewport);
      window.visualViewport.addEventListener('scroll', updateControlsViewport);
    }
    setControlsVisible(false);
  }

  /* ============ IndexedDB（背景持久化） ============ */
  // 所有操作都包 try/catch：file:// 或隐私模式下 IndexedDB 不可用时静默降级。
  function idbOpen() {
    return new Promise(function (resolve, reject) {
      let req;
      try {
        req = indexedDB.open(DB_NAME, 1);
      } catch (e) {
        reject(e);
        return;
      }
      let expired = false, missing = false;
      const deadline = setTimeout(function () { expired = true; reject(new Error('旧背景读取超时')); }, 5000);
      req.onupgradeneeded = function () {
        // 没有旧 DB 时不新建它；迁移只读旧数据，新库由 library.js 创建。
        missing = true;
        try { req.transaction.abort(); } catch (e) { /* 请求错误会进入兜底 */ }
      };
      req.onsuccess = function () { clearTimeout(deadline); if (expired) req.result.close(); else resolve(req.result); };
      req.onerror = function () { clearTimeout(deadline); if (missing) resolve(null); else reject(req.error || new Error('IndexedDB open failed')); };
      req.onblocked = function () { clearTimeout(deadline); expired = true; reject(new Error('IndexedDB blocked')); };
    });
  }

  function idbGet() {
    return idbOpen().then(function (db) {
      if (!db) return null;
      return new Promise(function (resolve, reject) {
        let tx, done = false;
        const timer = setTimeout(function () {
          if (done) return;
          done = true;
          try { if (tx) tx.abort(); } catch (e) { /* 已完成 */ }
          db.close(); reject(new Error('旧背景读取超时'));
        }, 5000);
        function finish(error, value) {
          if (done) return;
          done = true; clearTimeout(timer); db.close();
          if (error) reject(error); else resolve(value || null);
        }
        try {
          tx = db.transaction(DB_STORE, 'readonly');
          const rq = tx.objectStore(DB_STORE).get(DB_KEY);
          rq.onsuccess = function () { finish(null, rq.result); };
          rq.onerror = function () { finish(rq.error || new Error('get failed')); };
          tx.onabort = function () { finish(tx.error || new Error('旧背景读取中止')); };
        } catch (error) { finish(error); }
      });
    });
  }

  /* ============ 背景应用 ============ */
  // source 一律为已检查的 Blob；旧 dataURL 先由迁移入口安全转 Blob。
  function applyBackground(source, type) {
    let nextUrl = null;
    try {
      const src = nextUrl = URL.createObjectURL(source);
      recordsContextBoundary();
      // 先解除两个媒体元素的旧 source，再撤销 URL；切视频也不保留旧图片解码。
      imgEl.removeAttribute('src');
      videoEl.pause();
      videoEl.removeAttribute('src');
      videoEl.load();
      if (bgUrl) URL.revokeObjectURL(bgUrl);
      bgUrl = nextUrl; nextUrl = null;
      videoEl.muted = true;
      if (type === 'video') {
        hasImage = false;
        imgEl.hidden = true;
        imgEl.classList.remove('kenburns');
        videoEl.hidden = false;
        videoEl.src = src;
        const p = videoEl.play();
        if (p && typeof p.catch === 'function') p.catch(function () { /* 自动播放被拒时静默 */ });
      } else {
        videoEl.hidden = true;
        try {
          videoEl.pause();
          videoEl.removeAttribute('src');
          videoEl.load();
        } catch (e) { /* 静默 */ }
        hasImage = true;
        imgEl.hidden = false;
        imgEl.src = src;
        imgEl.classList.toggle('kenburns', kenToggle.checked && !reduceMotion);
      }
      bgCustom.classList.add('active');
      syncMask();            // 遮罩只作用于自定义背景：套用滑杆值并恢复可用
      syncThemeVisibility(); // 用户背景优先：隐藏并停画主题画布
      return true;
    } catch (e) {
      if (nextUrl) URL.revokeObjectURL(nextUrl);
      return false; /* 素材库负责显示错误。 */
    }
  }

  function resetBackground() {
    recordsContextBoundary();
    // 只清当前画面；素材库和旧版背景原件均不删除。
    backgroundRef = null;
    if (bgUrl) {
      try { URL.revokeObjectURL(bgUrl); } catch (e) { /* 静默 */ }
      bgUrl = null;
    }
    hasImage = false;
    bgCustom.classList.remove('active');
    imgEl.removeAttribute('src');
    imgEl.hidden = true;
    imgEl.classList.remove('kenburns');
    try {
      videoEl.pause();
      videoEl.removeAttribute('src');
      videoEl.load();
    } catch (e) { /* 静默 */ }
    videoEl.hidden = true;
    try { fileInput.value = ''; } catch (e) { /* 静默 */ }
    syncMask();            // 无自定义背景：遮罩归 0 并置灰滑杆
    syncThemeVisibility(); // 恢复默认背景后主题回归
    recordsContextBoundary();
  }

  /* ============ 氛围主题引擎（v0.1） ============ */
  // 六主题画在 #bg-theme：rAF 驱动节流 ~30fps、document.hidden 停画、DPR 上限 2、
  // resize 防抖 150ms 重建；用户导入自定义背景时画布隐藏并停画（用户背景优先）。
  const THEME_FPS_MS = 1000 / 30;
  const THEME_RESIZE_MS = 150;
  const THEMES = ['stars', 'dusk', 'ocean', 'rain', 'dunes', 'forest'];
  // 实拍视频：暮色/墨海 + 原分辨率 RIFE ×4 的沙丘/森林；星轨和雨夜保持原渲染。
  const VIDEO_SRC = {
    dusk: 'assets/video/dusk.mp4',
    ocean: 'assets/video/ocean.mp4',
    dunes: 'assets/video/dunes.mp4',
    forest: 'assets/video/forest.mp4'
  };
  const VIDEO_POSTER = {
    dusk: 'assets/video/dusk.jpg',
    ocean: 'assets/video/ocean.jpg',
    dunes: 'assets/video/dunes.jpg',
    forest: 'assets/video/forest.jpg'
  };
  // 新场景无额外星点/雨丝；海报也是关视频、失败降级时的静态构图。
  const LANDSCAPES = {
    dunes: { top: '#24201b', bottom: '#61503a', dim: 0.20 },
    forest: { top: '#0d1410', bottom: '#1b3021', dim: 0.06 }
  };
  const landscapePosters = {};
  const VIDEO_FADE_S = 2.2;      // v0.6.1: longer crossfade, softer loop seam
  const VIDEO_RATE = 1.0;        // v0.6.1: native rate (6.6-8x slow-mo baked into assets via ffmpeg blend)
  const VIDEO_READY_MS = 5000;   // 5s 仍未可播：静默回落 canvas

  let themeCtx = null;
  try { themeCtx = themeCanvas.getContext('2d'); } catch (e) { themeCtx = null; }

  let currentTheme = 'stars';   // 默认 = 深空星野
  let themeVisible = true;      // 自定义背景激活时为 false
  let themeRunning = false;
  let themeRaf = 0;
  let themeLastTs = -1;         // 上一绘制帧时间戳；-1 表示下一帧只对时
  let themeTime = 0;            // 主题内部时间（秒），只在绘制时推进，hidden 恢复后不跳变/不加速
  let themeW = 0;
  let themeH = 0;
  let themeState = null;
  let themeResizeTimer = 0;
  let noisePattern = null;
  // 昼夜节律 / 天气联动（v0.5）
  let cycleOn = true;         // 昼夜变化开关
  let weatherState = null;    // 天气叠加层粒子
  let weatherCfg = { on: false, lat: 0, lon: 0, label: '' };
  let weatherLive = null;     // 最近一次天气 {kind, name, cloud, temp, ts}
  let weatherTimer = 0;
  let testHour = null;        // 测试钩子：强制小时
  let forcedWeather = null;   // 测试钩子：强制天气 kind
  // 实拍视频背景（v0.6）
  let videoBgOn = true;          // 「实拍背景」每次打开默认开；手动关闭仅本次页面有效
  let videoLayerActive = false;  // 视频层是否替代天空底色（canvas 只画粒子/叠加层）
  let videoFailed = false;       // 当前主题视频加载失败/超时，已回落 canvas
  let videoEls = [];             // 当前主题的 A/B 两个 video 元素（切主题即销毁）
  let videoActiveIdx = 0;        // 当前可见（播放中）的视频下标
  let videoFading = false;       // 交叉淡化进行中
  let videoCanPlay = false;      // 当前主题视频已可播（海报之上已淡入）
  let videoFadeTimer = 0;
  let videoReadyTimer = 0;
  let videoLayerKey = '';        // 当前视频层配置签名，重复 sync 时直接跳过

  function rand(a, b) { return a + Math.random() * (b - a); }

  // 细噪点贴图：预渲染一次，之后每帧一次 fillRect 平铺，避免逐像素开销
  function makeNoisePattern() {
    if (noisePattern || !themeCtx) return noisePattern;
    try {
      const n = 96;
      const c = document.createElement('canvas');
      c.width = n;
      c.height = n;
      const x = c.getContext('2d');
      const img = x.createImageData(n, n);
      for (let i = 0; i < img.data.length; i += 4) {
        const v = Math.floor(255 * Math.random());
        img.data[i] = v;
        img.data[i + 1] = v;
        img.data[i + 2] = v;
        img.data[i + 3] = 12; // 极低不透明度
      }
      x.putImageData(img, 0, 0);
      noisePattern = themeCtx.createPattern(c, 'repeat');
    } catch (e) {
      noisePattern = null;
    }
    return noisePattern;
  }

  /* ---- 主题粒子构建 ---- */

  /* ============ 昼夜节律 + 天气联动（v0.5） ============ */
  // 节律：主题天空色随真实本地时间在锚点间平滑插值，太阳/月亮高度由真实时间推算。
  // 距主题「签名时刻」3h 内线性渐入偏移：签名时刻 = v0.4 原样；关闭节律 = 永远 v0.4 原样。
  // 天气：仅在开关打开时访问 open-meteo.com（免费无 key），在主题画布上叠加雨/雪/云；
  // 全部网络操作包 try/catch + 超时，失败静默降级，绝不影响页面。
  const CYCLE_ANCHORS = [
    { h: 0.0,  top: [4, 6, 12],   bot: [11, 16, 29],  warm: [11, 13, 22],  wWarm: 0.00, night: 1.00 },
    { h: 4.6,  top: [5, 8, 16],   bot: [14, 20, 36],  warm: [20, 15, 24],  wWarm: 0.05, night: 1.00 },
    { h: 6.3,  top: [11, 14, 24], bot: [26, 22, 34],  warm: [58, 36, 24],  wWarm: 0.30, night: 0.70 },
    { h: 8.0,  top: [13, 20, 34], bot: [27, 36, 52],  warm: [42, 32, 32],  wWarm: 0.10, night: 0.20 },
    { h: 12.5, top: [17, 26, 43], bot: [32, 44, 64],  warm: [35, 38, 48],  wWarm: 0.00, night: 0.00 },
    { h: 16.8, top: [14, 21, 38], bot: [30, 38, 52],  warm: [51, 34, 26],  wWarm: 0.08, night: 0.15 },
    { h: 18.4, top: [19, 15, 30], bot: [48, 29, 26],  warm: [122, 61, 20], wWarm: 0.38, night: 0.45 },
    { h: 19.8, top: [10, 12, 22], bot: [21, 18, 33],  warm: [42, 26, 32],  wWarm: 0.15, night: 0.80 },
    { h: 21.5, top: [5, 7, 13],   bot: [12, 17, 29],  warm: [11, 13, 22],  wWarm: 0.00, night: 1.00 },
    { h: 24.0, top: [4, 6, 12],   bot: [11, 16, 29],  warm: [11, 13, 22],  wWarm: 0.00, night: 1.00 }
  ];
  const DEFAULT_HOUR = { stars: 23, dusk: 18.4, ocean: 22, rain: 21.5, dunes: 12.5, forest: 10 };

  function hexToRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function mixRgb(a, b, k) {
    return [
      Math.round(a[0] + (b[0] - a[0]) * k),
      Math.round(a[1] + (b[1] - a[1]) * k),
      Math.round(a[2] + (b[2] - a[2]) * k)
    ];
  }

  function rgbCss(c) { return 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')'; }

  // 当前小时（浮点）；测试钩子可覆盖
  function themeHour() {
    if (testHour !== null) return testHour;
    const d = new Date();
    return d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
  }

  // 时段锚点插值（h 环绕 0-24）
  function skyAnchor(h) {
    const A = CYCLE_ANCHORS;
    const hh = ((h % 24) + 24) % 24;
    let i = A.length - 2;
    for (let j = 0; j < A.length - 1; j++) {
      if (hh >= A[j].h && hh < A[j + 1].h) { i = j; break; }
    }
    const a = A[i];
    const b = A[i + 1];
    const t = (hh - a.h) / (b.h - a.h);
    return {
      top: mixRgb(a.top, b.top, t),
      bot: mixRgb(a.bot, b.bot, t),
      warm: mixRgb(a.warm, b.warm, t),
      wWarm: a.wWarm + (b.wWarm - a.wWarm) * t,
      night: a.night + (b.night - a.night) * t
    };
  }

  // 太阳/月亮近似高度角：1 最高，0 地平线，负为地平线下；6h 升 18h 落 / 18h 升 6h 落
  function sunAlt(h) { return Math.sin(((h - 6) / 12) * Math.PI); }
  function moonAlt(h) { return Math.sin(((h - 18) / 12) * Math.PI); }

  // 距主题签名时刻越远，向时段锚点偏移越强（3h 内线性渐入）
  function cycleBlend() {
    const sig = DEFAULT_HOUR[currentTheme] || 23;
    const h = themeHour();
    let d = Math.abs(h - sig);
    if (d > 12) d = 24 - d;
    return Math.min(1, d / 3);
  }

  // 主题静态双色向当前时段插值：返回 addColorStop 可用的两色 + night 因子
  function cycleSky(topHex, botHex, w, k) {
    const a = skyAnchor(themeHour());
    return {
      top: rgbCss(mixRgb(hexToRgb(topHex), a.top, w * k)),
      bottom: rgbCss(mixRgb(hexToRgb(botHex), a.bot, w * k)),
      night: a.night
    };
  }

  /* ---- 天气联动（v0.5，Open-Meteo 免费接口，失败静默） ---- */
  const WMO = [
    { codes: [0, 1], kind: 'clear', name: '晴' },
    { codes: [2], kind: 'cloud', name: '多云' },
    { codes: [3], kind: 'cloud', name: '阴' },
    { codes: [45, 48], kind: 'cloud', name: '雾' },
    { codes: [51, 53, 55, 56, 57], kind: 'drizzle', name: '毛毛雨' },
    { codes: [61, 63, 80, 81], kind: 'rain', name: '雨' },
    { codes: [65, 66, 67, 82], kind: 'storm', name: '大雨' },
    { codes: [95, 96, 99], kind: 'storm', name: '雷雨' },
    { codes: [71, 73, 75, 77, 85, 86], kind: 'snow', name: '雪' }
  ];

  function wmoLookup(code) {
    for (let i = 0; i < WMO.length; i++) {
      if (WMO[i].codes.indexOf(code) !== -1) return WMO[i];
    }
    return WMO[0];
  }

  function activeWeatherKind() {
    if (forcedWeather) return forcedWeather;
    if (weatherCfg.on && weatherLive) return weatherLive.kind;
    return null;
  }

  // 天气叠加层粒子：随主题重建，30fps 预算内（≤90 粒子）
  function buildWeatherOverlay() {
    syncGlassRain();
    const kind = activeWeatherKind();
    const w = { kind: kind, drops: [], flakes: [], clouds: [], dim: 0 };
    if (!kind) return w;
    if (kind === 'drizzle' || kind === 'rain' || kind === 'storm') {
      const n = kind === 'drizzle' ? 36 : (kind === 'rain' ? 60 : 90);
      for (let i = 0; i < n; i++) {
        w.drops.push({
          x: Math.random() * themeW,
          y: Math.random() * themeH,
          len: rand(10, 24),
          speed: rand(420, 900),
          alpha: rand(0.05, 0.14)
        });
      }
      w.dim = kind === 'drizzle' ? 0.10 : (kind === 'rain' ? 0.16 : 0.26);
    } else if (kind === 'snow') {
      for (let i = 0; i < 55; i++) {
        w.flakes.push({
          x: Math.random() * themeW,
          y: Math.random() * themeH,
          r: rand(0.8, 2.4),
          vy: rand(16, 42),
          ph: Math.random() * Math.PI * 2,
          amp: rand(8, 22),
          alpha: rand(0.10, 0.32)
        });
      }
      w.dim = 0.05;
    } else if (kind === 'cloud') {
      for (let i = 0; i < 3; i++) {
        w.clouds.push({
          x: Math.random() * themeW,
          y: themeH * (0.18 + i * 0.22),
          w2: themeW * rand(0.45, 0.8),
          h2: themeH * rand(0.05, 0.09),
          speed: themeW / rand(80, 160),
          alpha: rand(0.14, 0.24)
        });
      }
      w.dim = 0.10;
    }
    return w;
  }

  // 叠加层画在主题之后：压暗 + 雨/雪/云（reduce-motion 时 dt=0，天然静态）
  function drawWeatherOverlay(ctx, dt) {
    // 天气叠加只属于赛博朋克/雨夜主题，禁止串到星轨、暮色、墨海
    if (currentTheme !== 'rain' || !weatherState || !weatherState.kind) return;
    const w = weatherState;
    if (w.dim > 0) {
      ctx.fillStyle = 'rgba(0,0,0,' + w.dim + ')';
      ctx.fillRect(0, 0, themeW, themeH);
    }
    let i;
    for (i = 0; i < w.clouds.length; i++) {
      const c = w.clouds[i];
      const span = themeW + c.w2 * 2;
      const cx = ((c.x + c.speed * themeTime) % span + span) % span - c.w2;
      ctx.save();
      ctx.translate(cx, c.y);
      ctx.scale(1, c.h2 / c.w2);
      const cg = ctx.createRadialGradient(0, 0, 0, 0, 0, c.w2 / 2);
      cg.addColorStop(0, 'rgba(10, 10, 16, ' + c.alpha + ')');
      cg.addColorStop(0.62, 'rgba(10, 10, 16, ' + (c.alpha * 0.7) + ')');
      cg.addColorStop(1, 'rgba(10, 10, 16, 0)');
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.arc(0, 0, c.w2 / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    if (w.drops.length) ctx = getCrispRainContext() || ctx;
    ctx.lineWidth = 1;
    for (i = 0; i < w.drops.length; i++) {
      const d = w.drops[i];
      d.y += d.speed * dt;
      if (d.y - d.len > themeH) {
        d.y = -d.len - Math.random() * 40;
        d.x = Math.random() * themeW;
      }
      ctx.strokeStyle = 'rgba(200, 210, 220, ' + d.alpha + ')';
      ctx.beginPath();
      ctx.moveTo(d.x, d.y - d.len);
      ctx.lineTo(d.x, d.y);
      ctx.stroke();
    }
    for (i = 0; i < w.flakes.length; i++) {
      const f = w.flakes[i];
      f.y += f.vy * dt;
      f.x += Math.sin(themeTime * 0.7 + f.ph) * f.amp * dt;
      if (f.y - f.r > themeH) {
        f.y = -f.r;
        f.x = Math.random() * themeW;
      }
      if (f.x < -4) f.x = themeW + 4;
      if (f.x > themeW + 4) f.x = -4;
      ctx.globalAlpha = f.alpha;
      ctx.fillStyle = '#e8edf4';
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function weatherStatus(msg) { weatherStatusEl.textContent = msg; }

  async function fetchJson(url, timeoutMs) {
    const ctrl = new AbortController();
    const tid = setTimeout(function () { try { ctrl.abort(); } catch (e) { /* 静默 */ } }, timeoutMs || 8000);
    try {
      const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
      if (!res.ok) throw new Error('http ' + res.status);
      return await res.json();
    } finally {
      clearTimeout(tid);
    }
  }

  let weatherRequest = 0;
  function weatherIdentity() { return weatherCfg.lat + ',' + weatherCfg.lon; }

  function providerTime(cur, data) {
    const value = cur.time;
    if (typeof value === 'number' && Number.isFinite(value)) return value * 1000;
    if (typeof value !== 'string') return null;
    let ts;
    if (/Z$|[+-]\d{2}:?\d{2}$/.test(value)) ts = Date.parse(value);
    else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(value) && Number.isFinite(data.utc_offset_seconds)) {
      ts = Date.parse(value + 'Z') - data.utc_offset_seconds * 1000;
    }
    return Number.isFinite(ts) ? ts : null;
  }

  function weatherTimeText(ts) {
    if (!Number.isFinite(ts) || ts <= 0) return '数据时间未知';
    const t = new Date(ts);
    return '数据 ' + t.getFullYear() + '-' + pad2(t.getMonth() + 1) + '-' + pad2(t.getDate()) +
      ' ' + pad2(t.getHours()) + ':' + pad2(t.getMinutes()) + '（本地时间）';
  }

  function weatherSummary(cached) {
    return weatherCfg.label + ' · ' + weatherLive.name +
      (weatherLive.temp !== null ? ' ' + weatherLive.temp + '°' : '') + ' · ' +
      (cached ? '缓存 · ' : '') + weatherTimeText(weatherLive.ts);
  }

  async function fetchWeatherNow() {
    const request = ++weatherRequest, identity = weatherIdentity();
    if (!weatherCfg.on || !weatherCfg.lat) { weatherStatus('未选择城市'); return; }
    if (weatherLive && weatherLive.city !== identity) {
      weatherLive = null;
      weatherState = buildWeatherOverlay();
      drawTheme(0);
    }
    weatherStatus(weatherLive ? weatherSummary(true) + ' · 获取中…' : '获取天气中…');
    try {
      const j = await fetchJson(
        'https://api.open-meteo.com/v1/forecast?latitude=' + weatherCfg.lat +
        '&longitude=' + weatherCfg.lon +
        '&current=weather_code,cloud_cover,temperature_2m&timezone=auto'
      );
      if (request !== weatherRequest || !weatherCfg.on || identity !== weatherIdentity()) return;
      const cur = j && j.current;
      if (!cur || typeof cur.weather_code !== 'number') throw new Error('bad data');
      const w = wmoLookup(cur.weather_code);
      weatherLive = {
        kind: w.kind, name: w.name, city: identity,
        cloud: typeof cur.cloud_cover === 'number' ? cur.cloud_cover : 0,
        temp: typeof cur.temperature_2m === 'number' ? Math.round(cur.temperature_2m) : null,
        ts: providerTime(cur, j), retrievedAt: Date.now()
      };
      try { localStorage.setItem(STORE_WCACHE, JSON.stringify({ version: 2, city: identity,
        code: cur.weather_code, dataAt: weatherLive.ts, retrievedAt: weatherLive.retrievedAt })); } catch (e) { /* best effort */ }
      weatherStatus(weatherSummary(false));
      weatherState = buildWeatherOverlay();
      drawTheme(0);
      scheduleWeatherPoll();
    } catch (e) {
      if (request !== weatherRequest || !weatherCfg.on || identity !== weatherIdentity()) return;
      weatherStatus((weatherLive ? weatherSummary(true) + ' · ' : '') + '获取失败，稍后自动重试');
      scheduleWeatherPoll(10 * 60 * 1000);
    }
  }

  function scheduleWeatherPoll(ms) {
    clearTimeout(weatherTimer);
    if (!weatherCfg.on || !weatherCfg.lat) return;
    weatherTimer = setTimeout(fetchWeatherNow, ms || 30 * 60 * 1000);
  }

  async function searchCity() {
    const q = (cityInput.value || '').trim();
    if (!q) return;
    weatherStatus('搜索中…');
    weatherResults.innerHTML = '';
    try {
      const j = await fetchJson('https://geocoding-api.open-meteo.com/v1/search?name=' +
        encodeURIComponent(q) + '&count=4&language=zh&format=json');
      const list = (j && j.results) || [];
      if (!list.length) { weatherStatus('没找到，换个名字试试'); return; }
      list.forEach(function (r) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'weather-result';
        b.dataset.lat = r.latitude;
        b.dataset.lon = r.longitude;
        b.dataset.label = [r.name, r.admin1, r.country].filter(Boolean).join(' · ');
        b.textContent = b.dataset.label; // textContent 防 XSS
        weatherResults.appendChild(b);
      });
      weatherStatus('点击选择城市');
    } catch (e) {
      weatherStatus('搜索失败，检查网络');
    }
  }

  function setWeatherOn(on) {
    ++weatherRequest;
    weatherCfg.on = !!on;
    weatherBox.hidden = !weatherCfg.on;
    try { localStorage.setItem(STORE_WEATHER, JSON.stringify(weatherCfg)); } catch (e) { /* 静默 */ }
    if (weatherCfg.on) {
      if (weatherCfg.lat) fetchWeatherNow();
      else weatherStatus('未选择城市');
    } else {
      clearTimeout(weatherTimer);
      weatherLive = null;
      weatherStatus('');
      weatherState = buildWeatherOverlay();
      drawTheme(0);
    }
  }

  function setCycleOn(on) {
    cycleOn = !!on;
    try {
      if (cycleOn) localStorage.removeItem(STORE_CYCLE); // 默认开：不落盘
      else localStorage.setItem(STORE_CYCLE, '0');
    } catch (e) { /* 静默 */ }
    rebuildTheme();
    drawTheme(0);
  }

  // 节律/天气初始化：恢复配置与缓存，绑定事件
  function initRhythm() {
    try { cycleOn = localStorage.getItem(STORE_CYCLE) !== '0'; } catch (e) { cycleOn = true; }
    cycleToggle.checked = cycleOn;

    try {
      const raw = localStorage.getItem(STORE_WEATHER);
      if (raw) {
        const o = JSON.parse(raw);
        if (o && typeof o === 'object') {
          weatherCfg.on = !!o.on;
          weatherCfg.lat = Number(o.lat) || 0;
          weatherCfg.lon = Number(o.lon) || 0;
          weatherCfg.label = String(o.label || '');
        }
      }
    } catch (e) { /* 静默 */ }
    weatherToggle.checked = weatherCfg.on;
    weatherBox.hidden = !weatherCfg.on;

    if (weatherCfg.on && weatherCfg.lat) {
      // 缓存优先：刷新后即时显示上次天气，不阻塞
      try {
        const raw = localStorage.getItem(STORE_WCACHE);
        if (raw) {
          const o = JSON.parse(raw);
          if (o && o.version === 2 && o.city === weatherIdentity() && typeof o.code === 'number') {
            const w = wmoLookup(o.code);
            weatherLive = { kind: w.kind, name: w.name, cloud: 0, temp: null, city: o.city, ts: Number.isFinite(o.dataAt) ? o.dataAt : null, retrievedAt: o.retrievedAt || 0 };
          }
        }
      } catch (e) { /* 静默 */ }
      if (weatherLive) {
        weatherStatus(weatherSummary(true));
      }
      fetchWeatherNow();
    } else if (weatherCfg.on) {
      weatherStatus('未选择城市');
    }

    cycleToggle.addEventListener('change', function () { setCycleOn(cycleToggle.checked); });
    weatherToggle.addEventListener('change', function () { setWeatherOn(weatherToggle.checked); });
    weatherSearchBtn.addEventListener('click', function () { searchCity(); });
    cityInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') searchCity(); });
    weatherResults.addEventListener('click', function (e) {
      const b = e.target && e.target.closest && e.target.closest('.weather-result');
      if (!b) return;
      weatherCfg.lat = parseFloat(b.dataset.lat) || 0;
      weatherCfg.lon = parseFloat(b.dataset.lon) || 0;
      weatherCfg.label = b.dataset.label || '';
      try { localStorage.setItem(STORE_WEATHER, JSON.stringify(weatherCfg)); } catch (err) { /* 静默 */ }
      weatherResults.innerHTML = '';
      fetchWeatherNow();
    });

    // 回到可见且天气数据过旧时立即刷新
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && weatherCfg.on && weatherCfg.lat &&
          (!weatherLive || Date.now() - weatherLive.retrievedAt > 30 * 60 * 1000)) {
        fetchWeatherNow();
      }
    });
  }

  // 星轨（v0.7.1，stars 槽重写）：长曝光累积 —— 夜空底 + 离屏 trail 画布（persistent 不清屏）。
  // 每帧每星绕北极星锚点画一小段同心弧：统一角速度、星等两档线宽、三档色温、
  // 段 alpha 0.05-0.12、trail 每帧 ×0.9992 极缓衰减防饱和；≤110 段按色档分组合并 stroke。
  const STAR_ANCHOR = { x: 0.68, y: 0.18 };             // 北天极锚点：画布内且避开中央时钟
  const STAR_TRAIL_DECAY = 0.99999;                      // trail 每帧衰减系数
  const STAR_TEMPS = ['#dce6f5', '#9fc2e8', '#f0d8bc']; // 色温三档：白 → 淡蓝 → 淡暖
  const STAR_STATIC_DEG = 8;                            // reduce-motion 静态帧固定弧长（度）
  const STAR_TRAIL_PHOTO_ALPHA = 0.598;                 // 当前照片底图模式亮度 ×1.30（原 0.46）
  // 流星参数：首次快速出现，之后高频生成；单颗仍保持慢滑行和长尾迹
  const METEOR_INITIAL_MIN = 1.5;
  const METEOR_INITIAL_MAX = 2.5;
  const METEOR_INTERVAL_MIN = 2;
  const METEOR_INTERVAL_MAX = 4;
  const METEOR_SPEED_SCALE = 1.25;                       // 比上一版快 25%，仍保留慢滑行感
  const METEOR_BRIGHTNESS_SCALE = 1.3;                   // 流星头部与尾迹亮度 +30%
  const METEOR_VX_MIN = 45;
  const METEOR_VX_MAX = 85;
  const METEOR_VY_MIN = 25;
  const METEOR_VY_MAX = 55;
  const METEOR_DURATION_MIN = 5.0;
  const METEOR_DURATION_MAX = 6.5;
  const METEOR_TRAIL_LENGTH = 260;

  function createStarMeteor() {
    return {
      x: rand(themeW * 0.08, themeW * 0.92),
      y: rand(themeH * 0.03, themeH * 0.46),
      vx: (Math.random() < 0.5 ? -1 : 1) * rand(METEOR_VX_MIN, METEOR_VX_MAX) * METEOR_SPEED_SCALE,
      vy: rand(METEOR_VY_MIN, METEOR_VY_MAX) * METEOR_SPEED_SCALE,
      life: 0,
      dur: rand(METEOR_DURATION_MIN, METEOR_DURATION_MAX)
    };
  }

  function buildStarTrail() {
    const ax = themeW * STAR_ANCHOR.x;
    const ay = themeH * STAR_ANCHOR.y;
    const stars = [];
    const skyStars = [];
    for (let i = 0; i < 240; i++) {
      const sx = Math.random() * themeW;
      const sy = Math.random() * themeH * 0.72;
      // 微弱背景星避开时钟核心区；它们不是轨迹头，只是远处星场
      if (Math.abs(sx - themeW * 0.5) < themeW * 0.18 && Math.abs(sy - themeH * 0.43) < themeH * 0.17) continue;
      skyStars.push({
        x: sx,
        y: sy,
        r: rand(0.35, 0.9),
        alpha: Math.random() < 0.14 ? rand(0.2, 0.3) : rand(0.08, 0.2),
        phase: Math.random() * Math.PI * 2,
        period: rand(3, 8)
      });
    }
    const groups = [];                                  // ≤6 组（3 色温 × 2 线宽档）
    function groupOf(temp, wide, level) {
      const key = temp * 9 + (wide ? 3 : 0) + level;
      if (!groups[key]) {
        const alphaRange = level === 2 ? [0.32, 0.55] : (level === 1 ? [0.15, 0.28] : [0.06, 0.14]);
        const widthRange = level === 2 ? (wide ? [0.8, 1.1] : [0.65, 0.9]) :
          (level === 1 ? (wide ? [0.55, 0.8] : [0.45, 0.65]) : (wide ? [0.35, 0.55] : [0.3, 0.45]));
        groups[key] = {
          color: STAR_TEMPS[temp],
          lw: rand(widthRange[0], widthRange[1]),
          alphaSum: 0,
          members: [],
          alphaRange: alphaRange
        };
      }
      return groups[key];
    }
    // 真实星场：暗星占多数，亮星少数；径向分布覆盖整片天空
    const tiers = [
      { count: 80, r: [0.35, 0.85] },
      { count: 40, r: [0.65, 1.2] },
      { count: 20, r: [1.0, 1.7] }
    ];
    tiers.forEach(function (T) {
      for (let i = 0; i < T.count; i++) {
        const r = rand(T.r[0], T.r[1]);
        const x = Math.random() * themeW;
        const y = Math.random() * themeH * 0.85;
        const radius = Math.sqrt((x - ax) * (x - ax) + (y - ay) * (y - ay));
        const bright = radius > Math.min(themeW, themeH) * 0.25 && Math.random() < 0.12;
        const level = bright ? 2 : (Math.random() < 0.28 ? 1 : 0);
        const alpha = level === 2 ? rand(0.29, 0.54) : (level === 1 ? rand(0.12, 0.26) : rand(0.05, 0.12));
        const st = {
          R: radius,
          angle: Math.atan2(y - ay, x - ax),
          alpha: alpha,
          lwJitter: rand(0.88, 1.12),
          seedArc: (level === 2 ? rand(70, 120) : (level === 1 ? rand(45, 95) : rand(25, 75))) * Math.PI / 180,
          bright: bright,
          level: level
        };
        if (st.R < Math.min(themeW, themeH) * 0.18) continue;
        stars.push(st);
        const grp = groupOf(Math.floor(rand(0, 3)), r >= 1.0 || bright, level);
        grp.members.push(st);
        grp.alphaSum += st.alpha;
      }
    });
    groups.forEach(function (grp) {
      if (!grp) return;
      grp.alpha = grp.alphaSum / grp.members.length;    // 组内均值，仍落 0.05-0.12
      delete grp.alphaSum;
    });
    // 离屏 trail 画布：persistent 不清屏，弧线跨帧累积；尺寸/DPR 变换与主题画布一致
    let trailCanvas = null;
    let trailCtx = null;
    try {
      trailCanvas = document.createElement('canvas');
      trailCanvas.width = themeCanvas.width;
      trailCanvas.height = themeCanvas.height;
      trailCtx = trailCanvas.getContext('2d');
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      trailCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      trailCtx.lineCap = 'butt';
      trailCtx.lineJoin = 'round';
    } catch (e) {
      trailCanvas = null;
      trailCtx = null;
    }
    const s = {
      anchor: { x: ax, y: ay },
      stars: stars,
      skyStars: skyStars,
      groups: groups,
      omega: rand(3, 4.5) * Math.PI / 180 / 60,       // 统一角速度（0.8-1.5°/min → rad/s）
      trailCanvas: trailCanvas,
      trailCtx: trailCtx,
      trailArcTotal: 0,                                 // 累计弧线总度数（测试钩子）
      lastSegAlpha: 0,                                  // 最近一次 stroke 的段 alpha（测试钩子）
      staticFrame: false,
      ridges: [
        { h: 0.18, px: 0.2, amp: 0.035, seed: Math.random() * 10, color: '#183047', edge: 'rgba(100, 135, 165, 0.20)', noise: [], facets: [] },  // 远山
        { h: 0.14, px: 0.5, amp: 0.055, seed: Math.random() * 10, color: '#0a1b2c', edge: 'rgba(55, 90, 116, 0.16)', noise: [], facets: [] },   // 中山
        { h: 0.11, px: 1.0, amp: 0.075, seed: Math.random() * 10, color: '#020409', edge: 'rgba(28, 46, 62, 0.13)', noise: [], facets: [] }     // 近山
      ],
      meteor: null,                                     // 兼容旧测试钩子的当前流星别名
      meteors: [],
      meteorSpawnCount: 0,
      nextMeteor: rand(METEOR_INITIAL_MIN, METEOR_INITIAL_MAX) // 切入主题后 1.5-2.5s 首次出现
    };
    // 预生成多尺度山脊噪声：避免每帧重复的正弦波浪
    for (let r = 0; r < s.ridges.length; r++) {
      const rd = s.ridges[r];
      let v = 0;
      for (let j = 0; j < Math.ceil(themeW / 10) + 4; j++) {
        v = v * 0.72 + (Math.random() * 2 - 1) * 0.28;
        rd.noise.push(v);
      }
      for (let j = 0; j < 6; j++) {
        rd.facets.push({
          x: rand(-0.1, 0.9) * themeW,
          w: rand(0.08, 0.22) * themeW,
          a: rand(0.025, 0.07)
        });
      }
    }
    if (reduceMotion) { makeStaticStarTrail(s); }
    else {
      strokeStarTrail(s, 0, true);
      s.stars.forEach(function (st) { st.drawn = st.seedArc; });
      s.trailArcTotal += s.stars.reduce(function (sum, st) { return sum + st.seedArc * 180 / Math.PI; }, 0);
    }            // reduce-motion：预生成 ~8° 静态单帧
    return s;
  }

  // 分段描边（每帧/静态帧共用）：按色档分组合并 beginPath，每组一次 stroke（≤110 段）
  function strokeStarTrail(s, dth, seedMode) {
    const tc = s.trailCtx;
    if (!tc) return;
    for (let g = 0; g < s.groups.length; g++) {
      const grp = s.groups[g];
      if (!grp || !grp.members.length) continue;
      tc.strokeStyle = grp.color;
      const edgeAlpha = [0.55, 1, 0.7];
      for (let k = 0; k < grp.members.length; k++) {
        const st = grp.members[k];
        const seg = seedMode ? st.seedArc : dth;
        const part = seg / 3;
        for (let p = 0; p < 3; p++) {
          const a0 = st.angle + part * p;
          const a1 = a0 + part;
          tc.lineWidth = grp.lw * st.lwJitter;
          tc.globalAlpha = st.alpha * edgeAlpha[p];
          tc.beginPath();
          tc.moveTo(s.anchor.x + st.R * Math.cos(a0), s.anchor.y + st.R * Math.sin(a0));
          tc.arc(s.anchor.x, s.anchor.y, st.R, a0, a1);
          tc.stroke();
        }
      }
      s.lastSegAlpha = grp.alpha;
    }
    tc.globalAlpha = 1;
  }

  // 推进一帧：极缓衰减防饱和 + 每星一小段弧（统一角速度 → 同心圆弧）
  function advanceStarTrail(dt, s) {
    if (!s.trailCtx || dt <= 0) return;
    s.t = (s.t || 0) + dt;
    const tc = s.trailCtx;
    tc.globalCompositeOperation = 'destination-out';
    tc.fillStyle = 'rgba(0,0,0,' + (1 - STAR_TRAIL_DECAY).toFixed(6) + ')';
    tc.fillRect(0, 0, themeW, themeH);
    tc.globalCompositeOperation = 'source-over';
    const dth = s.omega * dt;
    strokeStarTrail(s, dth);
    for (let i = 0; i < s.stars.length; i++) {
      s.stars[i].angle = (s.stars[i].angle + dth) % (Math.PI * 2);
      s.stars[i].drawn = (s.stars[i].drawn || 0) + dth;
    }
    s.trailArcTotal += dth * 180 / Math.PI * s.stars.length;
  }

  // reduce-motion 静态帧：一次性预生成固定弧长的同心弧（不推进、不衰减）
  function makeStaticStarTrail(s) {
    strokeStarTrail(s, STAR_STATIC_DEG * Math.PI / 180, false);
    for (let i = 0; i < s.stars.length; i++) { s.stars[i].drawn = STAR_STATIC_DEG * Math.PI / 180; }
    s.trailArcTotal = STAR_STATIC_DEG * s.stars.length;
    s.staticFrame = true;
  }

  // 整体显隐（节律 alpha 逻辑保留）：夜锚点全效、日锚点 0.15；关闭节律保持签名时刻全效
  function starTrailVis() {
    if (!cycleOn) return 1;
    return 0.5 + 0.3 * skyAnchor(themeHour()).night;
  }

  // 熔金暮色（v0.4）：真日落天幕 —— 早出星 + 低垂落日 + 云层剪影
  function buildDusk() {
    const stars = [];
    for (let i = 0; i < 25; i++) {
      stars.push({
        x: Math.random() * themeW,
        y: Math.random() * themeH * 0.33,     // 只布在屏顶 1/3 区域
        r: rand(0.4, 1.1),
        alpha: rand(0.14, 0.4),
        phase: Math.random() * Math.PI * 2,
        period: rand(4, 9)                    // 慢闪周期（s）
      });
    }
    const clouds = [];
    for (let i = 0; i < 3; i++) {
      clouds.push({
        x: Math.random() * themeW,
        y: themeH * (0.42 + i * 0.13),        // 三条云带高度错开
        w: themeW * rand(0.5, 0.85),          // 云带长度
        h: themeH * rand(0.045, 0.08),        // 云带厚度
        speed: themeW / rand(60, 120),        // 60-120s 横移一圈
        alpha: rand(0.16, 0.28)
      });
    }
    return {
      stars: stars,
      clouds: clouds,
      sun: { phase: Math.random() * Math.PI * 2 }
    };
  }

  // 幽蓝墨海（v0.4）：真深海月夜 —— 月亮 + 4 层填充式海浪剪影 + 生物荧光粒子
  function buildOcean() {
    const waveColors = ['#0d2433', '#0b2130', '#0a1e2b', '#081825']; // 由远及近
    const waves = [];
    for (let i = 0; i < 4; i++) {
      waves.push({
        base: 0.46 + i * 0.13,                // 每层波峰基准线（屏高比例）
        amp: 9 + i * 2,                       // 波幅
        wave: 0.004 + i * 0.0008,             // 波密
        speed: 5 + i * 4,                     // 各层平移速度不同（px/s）
        phase: Math.random() * Math.PI * 2,
        color: waveColors[i]
      });
    }
    const particles = [];
    for (let i = 0; i < 18; i++) {
      particles.push({
        x: Math.random() * themeW,
        y: Math.random() * themeH,
        r: rand(0.6, 1.6),
        speed: rand(6, 18),                   // 缓慢上浮
        alpha: rand(0.05, 0.2),
        phase: Math.random() * Math.PI * 2,
        period: rand(3, 7)
      });
    }
    return {
      waves: waves,
      particles: particles,
      moon: {
        x: 0.68,                              // 右上偏中
        y: 0.18,
        r: Math.min(themeW, themeH) * 0.04,   // 半径 ≈ 短边 4%
        phase: Math.random() * Math.PI * 2
      }
    };
  }

  // 雨夜壁纸（v0.7）：cover-fit 基底，模块级缓存；加载完成前深色底兜底
  // v0.7.1 全局氛围上限：烘焙时 ctx.filter = saturate(0.8) brightness(0.92)，
  // 一次性预过滤（避免 3840×2160 源图逐帧重复滤波），并给出滤镜生效探针供测试断言
  const RAIN_WALLPAPER_SRC = 'assets/wallpapers/rain-night.jpg';
  const STARS_WALLPAPER_SRC = 'assets/wallpapers/stars-night.jpg';
  const RAIN_FILTER = 'saturate(0.8) brightness(0.92)';
  let rainWallpaper = null;
  let starsWallpaper = null;

  function loadStarsWallpaper() {
    if (starsWallpaper) return;
    starsWallpaper = { img: null, ready: false, w: 0, h: 0 };
    try {
      const img = new Image();
      img.onload = function () {
        starsWallpaper.w = img.naturalWidth || 0;
        starsWallpaper.h = img.naturalHeight || 0;
        starsWallpaper.ready = !!(starsWallpaper.w && starsWallpaper.h);
        drawTheme(0);
      };
      img.onerror = function () { /* 静默：保留程序夜空兜底 */ };
      img.src = STARS_WALLPAPER_SRC;
      starsWallpaper.img = img;
    } catch (e) { /* 静默 */ }
  }

  function loadRainWallpaper() {
    if (rainWallpaper) return;
    rainWallpaper = {
      img: null, ready: false, w: 0, h: 0,
      baked: null, bakeKey: '', filterApplied: false, filterProbe: null
    };
    try {
      const img = new Image();
      img.onload = function () {
        rainWallpaper.w = img.naturalWidth || 0;
        rainWallpaper.h = img.naturalHeight || 0;
        rainWallpaper.ready = !!(rainWallpaper.w && rainWallpaper.h);
        probeRainFilter();
        drawTheme(0);
      };
      img.onerror = function () { /* 静默：保持深色底 */ };
      img.src = RAIN_WALLPAPER_SRC;
      rainWallpaper.img = img;
    } catch (e) { /* 静默 */ }
  }

  // 滤镜探针：同一张图 32×32 缩略图分别无/有滤镜绘制，返回色度与亮度比值（<1 即滤镜生效）
  function probeRainFilter() {
    const wp = rainWallpaper;
    if (!wp || !wp.ready || !wp.img) return;
    try {
      const S = 32;
      const a = document.createElement('canvas'); a.width = S; a.height = S;
      const b = document.createElement('canvas'); b.width = S; b.height = S;
      const ca = a.getContext('2d');
      const cb = b.getContext('2d');
      ca.drawImage(wp.img, 0, 0, S, S);
      cb.filter = RAIN_FILTER;
      cb.drawImage(wp.img, 0, 0, S, S);
      const stats = function (g2) {
        const d = g2.getImageData(0, 0, S, S).data;
        let chroma = 0, luma = 0;
        for (let i = 0; i < d.length; i += 4) {
          const mx = Math.max(d[i], d[i + 1], d[i + 2]);
          const mn = Math.min(d[i], d[i + 1], d[i + 2]);
          chroma += mx - mn;
          luma += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
        }
        return { chroma: chroma, luma: luma };
      };
      const sa = stats(ca);
      const sb = stats(cb);
      wp.filterProbe = {
        satRatio: sa.chroma > 0 ? sb.chroma / sa.chroma : 1,
        lumRatio: sa.luma > 0 ? sb.luma / sa.luma : 1
      };
    } catch (e) { wp.filterProbe = null; }
  }

  // 壁纸烘焙：按视口 cover-fit 并套用氛围滤镜；resize 后 key 变化自动重烘
  function bakeRainWallpaper() {
    const wp = rainWallpaper;
    if (!wp || !wp.ready || !wp.img) return false;
    const key = themeCanvas.width + 'x' + themeCanvas.height;
    if (wp.baked && wp.bakeKey === key) return true;
    try {
      const c = document.createElement('canvas');
      c.width = themeCanvas.width;
      c.height = themeCanvas.height;
      const x = c.getContext('2d');
      const sc = Math.max(c.width / wp.w, c.height / wp.h);
      const dw = wp.w * sc;
      const dh = wp.h * sc;
      const dx = (c.width - dw) / 2;              // 居中裁切，保持原比例
      const dy = (c.height - dh) / 2;
      x.filter = RAIN_FILTER;                     // v0.7.1 全局氛围上限
      x.drawImage(wp.img, dx, dy, dw, dh);
      wp.baked = c;
      wp.bakeKey = key;
      wp.filterApplied = true;
      return true;
    } catch (e) {
      wp.baked = null;
      wp.bakeKey = key;
      wp.filterApplied = false;
      return false;
    }
  }

  // 雨夜壁纸+程序雨（v0.7，rain 槽）：复用 v0.5 雨引擎（密度 60、alpha 0.18-0.42、微风、长度分层）
  // + 挂壁水珠（每 6-12s 一颗、同时最多 2、缓降 2-4s）
  function buildRainNight() {
    const drops = [];
    for (let i = 0; i < 75; i++) {
      drops.push({
        x: Math.random() * themeW,
        y: Math.random() * themeH,
        len: rand(14, 32) * 1.3,                       // 长度分层
        speed: rand(420, 900),
        alpha: rand(0.18, 0.42),                 // 壁纸之上更亮
        wind: rand(18, 40)                       // 微风横向漂移 px/s
      });
    }
    return {
      drops: drops,
      droplets: [],
      nextDrop: rand(6, 12),
      dropFade: 0,
      dim: 0,
      wpRect: null
    };
  }

  function makeRainDroplet() {
    return {
      x0: themeW * rand(0.12, 0.88),
      y0: themeH * rand(0.10, 0.55),
      fall: themeH * rand(0.22, 0.48),
      sway: rand(-7, 7),                         // 近竖直路径
      r: rand(2.5, 5),
      dur: rand(2, 4),                           // 缓降 2-4s
      life: 0,
      phase: Math.random() * Math.PI * 2
    };
  }

  // 海报在模块内缓存，主题切换不会反复加载；迟到回调仅重绘当前相同主题。
  function loadLandscapePoster(name) {
    if (landscapePosters[name]) return;
    const entry = { img: null, ready: false };
    landscapePosters[name] = entry;
    try {
      const img = new Image();
      img.onload = function () {
        entry.ready = !!(img.naturalWidth && img.naturalHeight);
        if (currentTheme === name) drawTheme(0);
      };
      img.onerror = function () { /* 静默保留对应场景的渐变兜底 */ };
      entry.img = img;
      img.src = VIDEO_POSTER[name];
    } catch (e) { /* 静默 */ }
  }

  function drawLandscape(ctx, vmode) {
    const scene = LANDSCAPES[currentTheme];
    if (!vmode) {
      const bg = ctx.createLinearGradient(0, 0, 0, themeH);
      bg.addColorStop(0, scene.top);
      bg.addColorStop(1, scene.bottom);
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, themeW, themeH);
      const poster = landscapePosters[currentTheme];
      if (poster && poster.ready && poster.img) {
        const img = poster.img;
        const scale = Math.max(themeW / img.naturalWidth, themeH / img.naturalHeight);
        const w = img.naturalWidth * scale, h = img.naturalHeight * scale;
        ctx.drawImage(img, (themeW - w) / 2, (themeH - h) / 2, w, h);
      }
    }
    // 只轻微压暗确保白钟可读，不改片源色相、不叠加粒子。
    ctx.fillStyle = 'rgba(0,0,0,' + scene.dim + ')';
    ctx.fillRect(0, 0, themeW, themeH);
  }

  function rebuildTheme() {
    if (!themeCtx) return;
    if (LANDSCAPES[currentTheme]) {
      themeState = { kind: currentTheme };
      loadLandscapePoster(currentTheme);
    }
    else if (currentTheme === 'dusk') themeState = buildDusk();
    else if (currentTheme === 'ocean') themeState = buildOcean();
    else if (currentTheme === 'rain') { themeState = buildRainNight(); loadRainWallpaper(); }
    else { themeState = buildStarTrail(); loadStarsWallpaper(); }
    weatherState = buildWeatherOverlay(); // 天气叠加层随主题重建（v0.5）
  }

  /* ---- 主题绘制 ---- */

  function drawStars(ctx, dt, s, vmode) {
    // v0.7.1 星轨：夜空渐变底（顶部 #04091a → 地平线 #0b1c33）→ 星轨 trail（离屏累积合成）
    // → 山脊剪影（保留）→ 偶发流星（保留）；整体 alpha 随昼夜节律 1 → 0.15
    const vis = starTrailVis();
    const base = ctx.createLinearGradient(0, 0, 0, themeH);
    base.addColorStop(0, '#04091a');
    base.addColorStop(1, '#0b1c33');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, themeW, themeH);

    // 真实夜景底图：山体/湖面负责照片级细节，canvas 只叠加动态星轨
    if (starsWallpaper && starsWallpaper.ready && starsWallpaper.img) {
      const sc = Math.max(themeW / starsWallpaper.w, themeH / starsWallpaper.h);
      const dw = starsWallpaper.w * sc;
      const dh = starsWallpaper.h * sc;
      const dx = (themeW - dw) / 2;
      const dy = (themeH - dh) / 2;
      ctx.save();
      ctx.filter = 'brightness(0.62) saturate(0.72)';
      ctx.drawImage(starsWallpaper.img, dx, dy, dw, dh);
      ctx.restore();
    }

    // 微弱背景星场：独立于星轨，不在轨迹末端画头；不使用显眼银河色带
    for (let i = 0; i < s.skyStars.length && !reduceMotion; i++) {
      const ss = s.skyStars[i];
      const tw = 0.72 + 0.28 * Math.sin(themeTime * Math.PI * 2 / ss.period + ss.phase);
      ctx.globalAlpha = ss.alpha * tw * vis;
      ctx.fillStyle = '#cbd9ea';
      ctx.fillRect(ss.x, ss.y, ss.r, ss.r);
    }
    ctx.globalAlpha = 1;

    // 星轨累积推进（dt=0 的重绘帧只合成不推进，保证静态帧稳定）
    advanceStarTrail(dt, s);
    if (s.trailCanvas) {
      // 真实照片底图模式：星轨只存在于天空，避免穿过湖面/前景；同时压低矢量线存在感
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, themeW, themeH * (starsWallpaper && starsWallpaper.ready ? 0.62 : 1));
      ctx.clip();
      ctx.globalAlpha = vis * (starsWallpaper && starsWallpaper.ready ? STAR_TRAIL_PHOTO_ALPHA : 1);
      ctx.filter = starsWallpaper && starsWallpaper.ready ? 'blur(0.25px)' : 'none';
      ctx.drawImage(s.trailCanvas, 0, 0, themeW, themeH);
      ctx.restore();
      ctx.globalAlpha = 1;
    } else {
      // 兕底：离屏 trail 层不可用时每帧直接重绘各星已累积弧线（静态可看）
      for (let g = 0; g < s.groups.length; g++) {
        const grp = s.groups[g];
        if (!grp || !grp.members.length) continue;
        ctx.strokeStyle = grp.color;
        ctx.lineWidth = grp.lw;
        ctx.globalAlpha = grp.alpha * vis;
        ctx.beginPath();
        for (let k = 0; k < grp.members.length; k++) {
          const st = grp.members[k];
          if (!(st.drawn > 0)) continue;
          ctx.arc(s.anchor.x, s.anchor.y, st.R, st.angle - st.drawn, st.angle);
        }
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    // 星头不单独画点：长曝光里轨迹本身即星痕

    // 无真实底图时才启用程序山；真实照片已经自带山体和湖面，不能再叠一层矢量假山
    if (!(starsWallpaper && starsWallpaper.ready)) {
    // 山脊剪影：3 层，#020409，底部 11-18% 高度，视差 0.2/0.5/1.0（横向漂移速度）
    for (let i = 0; i < s.ridges.length; i++) {
      const rd = s.ridges[i];
      const baseY = themeH * (1 - rd.h);
      const off = themeTime * 6 * rd.px;
      ctx.fillStyle = rd.color || '#020409';
      ctx.beginPath();
      const ridgeY = function (x) {
        const step = 10;
        const pos = (x + off) / step;
        const raw = Math.floor(pos);
        const idx = ((raw % rd.noise.length) + rd.noise.length) % rd.noise.length;
        const next = (idx + 1) % rd.noise.length;
        const frac = pos - raw;
        const terrain = rd.noise[idx] * (1 - frac) + rd.noise[next] * frac;
        const broad = Math.sin((x + off) * 0.0027 + rd.seed) * 0.42 +
          Math.sin((x + off) * 0.0059 + rd.seed * 1.7) * 0.18;
        return baseY - themeH * rd.amp * (0.62 + broad + terrain);
      };
      let px = -2;
      let py = ridgeY(px);
      ctx.moveTo(px, py);
      for (let x = 8; x <= themeW + 2; x += 10) {
        const y = ridgeY(x);
        const mx = (px + x) * 0.5;
        const my = (py + y) * 0.5;
        ctx.quadraticCurveTo(px, py, mx, my);
        px = x;
        py = y;
      }
      ctx.quadraticCurveTo(px, py, themeW + 2, py);
      ctx.lineTo(themeW + 2, themeH + 2);
      ctx.lineTo(-2, themeH + 2);
      ctx.closePath();
      ctx.fill();
      // 山体大尺度坡面切面：低对比度、不规则地打破纯黑整块
      for (let f = 0; f < rd.facets.length; f++) {
        const facet = rd.facets[f];
        const fx = facet.x + off * 0.35;
        const fy = ridgeY(fx);
        const fx2 = fx + facet.w;
        const fy2 = ridgeY(fx2);
        ctx.fillStyle = 'rgba(80, 110, 135, ' + facet.a.toFixed(3) + ')';
        ctx.beginPath();
        ctx.moveTo(fx, fy);
        ctx.lineTo(fx2, fy2);
        ctx.lineTo(fx2 * 0.96, themeH + 2);
        ctx.lineTo(fx * 1.04, themeH + 2);
        ctx.closePath();
        ctx.fill();
      }
      // 很弱的山脊边缘光，只把远近层次分出来，不画人工纹理
      ctx.strokeStyle = rd.edge || 'rgba(20, 34, 48, 0.10)';
      ctx.lineWidth = 1;
      ctx.globalAlpha = 1;
      ctx.stroke();
    }
    }

    // 流星：首次 1.5-2.5s 出现，之后每 2-4s 生成一颗；单颗更慢、更长（5.0-6.5s）
    s.nextMeteor -= dt;
    while (s.nextMeteor <= 0) {
      s.meteors.push(createStarMeteor());
      s.meteorSpawnCount++;
      s.nextMeteor += rand(METEOR_INTERVAL_MIN, METEOR_INTERVAL_MAX);
    }
    for (let i = s.meteors.length - 1; i >= 0; i--) {
      const mt = s.meteors[i];
      mt.life += dt;
      const p = mt.life / mt.dur;
      if (p >= 1) {
        s.meteors.splice(i, 1);
        continue;
      }
      const x = mt.x + mt.vx * mt.life;
      const y = mt.y + mt.vy * mt.life;
      const fade = Math.sin(Math.PI * Math.min(1, p * 1.1)) * vis;
      const meteorFade = fade * METEOR_BRIGHTNESS_SCALE;
      const norm = Math.sqrt(mt.vx * mt.vx + mt.vy * mt.vy);
      const tx = x - (mt.vx / norm) * METEOR_TRAIL_LENGTH;
      const ty = y - (mt.vy / norm) * METEOR_TRAIL_LENGTH;
      const mg = ctx.createLinearGradient(x, y, tx, ty);
      mg.addColorStop(0, 'rgba(220, 230, 245, ' + (0.9 * meteorFade).toFixed(3) + ')');
      mg.addColorStop(0.35, 'rgba(150, 205, 225, ' + (0.28 * meteorFade).toFixed(3) + ')');
      mg.addColorStop(1, 'rgba(150, 205, 225, 0)');
      ctx.strokeStyle = mg;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(tx, ty);
      ctx.stroke();
    }
    s.meteor = s.meteors[0] || null;
  }

  function drawDusk(ctx, dt, s, vmode) {
    // 整幅日落天幕：夜顶靛蓝 → 暗紫 → 暖棕紫 → 熔橙 → 地平线熔金（全部暗色调性）
    // v0.5 昼夜节律：五段天幕向当前时段插值，低层暖色随日出/日落（wWarm）增减
    // v0.6 实拍视频：跳过天幕/落日/云层/地平线，只把早出星粒子画在视频之上
    const hNow = themeHour();
    const cy = (!vmode && cycleOn) ? skyAnchor(hNow) : null;
    const k = cy ? cycleBlend() : 0;
    if (!vmode) {
      const sky = ctx.createLinearGradient(0, 0, 0, themeH);
      if (cy) {
        sky.addColorStop(0, rgbCss(mixRgb(hexToRgb('#0a0c1c'), cy.top, 0.55 * k)));
        sky.addColorStop(0.40, rgbCss(mixRgb(hexToRgb('#1c1430'), mixRgb(cy.top, cy.bot, 0.5), 0.45 * k)));
        sky.addColorStop(0.68, rgbCss(mixRgb(hexToRgb('#402318'), cy.bot, 0.45 * k)));
        sky.addColorStop(0.82, rgbCss(mixRgb(mixRgb(hexToRgb('#7a3d14'), cy.bot, 0.5 * k), cy.warm, cy.wWarm * k)));
        sky.addColorStop(1, rgbCss(mixRgb(mixRgb(hexToRgb('#8f4a10'), cy.bot, 0.55 * k), cy.warm, cy.wWarm * k)));
      } else {
        sky.addColorStop(0, '#0a0c1c');
        sky.addColorStop(0.40, '#1c1430');
        sky.addColorStop(0.68, '#402318');
        sky.addColorStop(0.82, '#7a3d14');
        sky.addColorStop(1, '#8f4a10');
      }
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, themeW, themeH);
    }

    // 早出的星：屏顶 1/3 约 25 颗，慢闪（视频激活时同样绘制在视频之上）
    const duskStarVis = (vmode && cycleOn) ? (0.2 + 0.8 * skyAnchor(themeHour()).night) : (cy ? 1 + ((0.5 + 0.9 * cy.night) - 1) * k : 1); // 夜里更亮（v0.5）
    for (let i = 0; i < s.stars.length; i++) {
      const st = s.stars[i];
      const a = Math.min(0.66, st.alpha * (0.6 + 0.4 * Math.sin(themeTime * (Math.PI * 2 / st.period) + st.phase)) * duskStarVis);
      ctx.globalAlpha = a;
      ctx.fillStyle = '#dce6f5';
      ctx.beginPath();
      ctx.arc(st.x, st.y, st.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    if (!vmode) {
      // 低垂落日：屏高 74% 一团暖橙光晕，120s 级极缓呼吸（中心 alpha 0.35 → 0）；
      // 横向拉宽成椭圆，让熔金色沿地平线铺开
      const breath = 0.85 + 0.15 * Math.sin(themeTime * (Math.PI * 2 / 120) + s.sun.phase);
      const alt = cy ? sunAlt(hNow) : 0.3; // v0.5：真实太阳高度角（关闭节律时不影响位置）
      const sx = themeW * 0.5;
      const sy = themeH * (0.74 + ((0.78 - 0.46 * Math.max(alt, 0)) - 0.74) * k);
      const sr = Math.min(themeW, themeH) * 0.42;
      if (!cy || alt > -0.06) { // 夜里太阳沉入地平线（v0.5）
        ctx.save();
        ctx.translate(sx, sy);
        ctx.scale(2.4, 1);
        const sunG = ctx.createRadialGradient(0, 0, 0, 0, 0, sr);
        sunG.addColorStop(0, 'rgba(255, 179, 92, ' + (0.35 * breath) + ')');
        sunG.addColorStop(0.45, 'rgba(255, 179, 92, ' + (0.14 * breath) + ')');
        sunG.addColorStop(1, 'rgba(255, 179, 92, 0)');
        ctx.fillStyle = sunG;
        ctx.fillRect(-sr, -sr, sr * 2, sr * 2);
        ctx.restore();
      }

      // 云层剪影：半透明深色柔边长椭圆，三条速度不同，从落日前横移掠过
      for (let i = 0; i < s.clouds.length; i++) {
        const c = s.clouds[i];
        const span = themeW + c.w * 2;
        const cx = ((c.x + c.speed * themeTime) % span + span) % span - c.w;
        ctx.save();
        ctx.translate(cx, c.y);
        ctx.scale(1, c.h / c.w);                // 圆压扁成横长云带
        const cg = ctx.createRadialGradient(0, 0, 0, 0, 0, c.w / 2);
        cg.addColorStop(0, 'rgba(8, 7, 16, ' + c.alpha + ')');
        cg.addColorStop(0.62, 'rgba(8, 7, 16, ' + (c.alpha * 0.7) + ')');
        cg.addColorStop(1, 'rgba(8, 7, 16, 0)');
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.arc(0, 0, c.w / 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // 地平线基准线（约屏高 78%）：一条极淡暖色光带，托住落日
      const hz = themeH * 0.78;
      const hg = ctx.createLinearGradient(0, hz - themeH * 0.06, 0, hz + themeH * 0.06);
      hg.addColorStop(0, 'rgba(255, 179, 92, 0)');
      hg.addColorStop(0.5, 'rgba(255, 179, 92, 0.07)');
      hg.addColorStop(1, 'rgba(255, 179, 92, 0)');
      ctx.fillStyle = hg;
      ctx.fillRect(0, hz - themeH * 0.06, themeW, themeH * 0.12);

      const np = makeNoisePattern();
      if (np) {
        ctx.fillStyle = np;
        ctx.fillRect(0, 0, themeW, themeH);
      }
    }
  }

  function drawOcean(ctx, dt, s, vmode) {
    // 深海渐变：顶 #081420 → 中 #0a1c2a → 底 #04121c
    // v0.5 昼夜节律：天空插值，月亮按真实时间（moonAlt）升起落下
    // v0.6 实拍视频：跳过海面底色/月亮/海浪/月光柱，只把荧光粒子画在视频之上
    const hNow = themeHour();
    const cy = (!vmode && cycleOn) ? skyAnchor(hNow) : null;
    const k = cy ? cycleBlend() : 0;
    if (!vmode) {
      const sea = ctx.createLinearGradient(0, 0, 0, themeH);
      if (cy) {
        sea.addColorStop(0, rgbCss(mixRgb(hexToRgb('#081420'), cy.top, 0.6 * k)));
        sea.addColorStop(0.5, rgbCss(mixRgb(hexToRgb('#0a1c2a'), mixRgb(cy.top, cy.bot, 0.5), 0.55 * k)));
        sea.addColorStop(1, rgbCss(mixRgb(hexToRgb('#04121c'), cy.bot, 0.6 * k)));
      } else {
        sea.addColorStop(0, '#081420');
        sea.addColorStop(0.5, '#0a1c2a');
        sea.addColorStop(1, '#04121c');
      }
      ctx.fillStyle = sea;
      ctx.fillRect(0, 0, themeW, themeH);
    }

    // 月亮：柔光圆盘（中心 #dce8f0 alpha≈0.8，半径≈短边 4%）+ 外圈淡淡月晕
    const m = s.moon;
    const alt = cy ? moonAlt(hNow) : 1;
    const mx = themeW * m.x;
    const my = themeH * (m.y + ((0.52 - 0.36 * Math.max(alt, 0)) - m.y) * k);
    const mv = cy ? Math.max(0, Math.min(1, (alt + 0.08) * 5)) : 1; // 落下后渐隐（v0.5）
    if (!vmode) {
      const halo = ctx.createRadialGradient(mx, my, 0, mx, my, m.r * 3.2);
      halo.addColorStop(0, 'rgba(220, 232, 240, ' + (0.14 * mv) + ')');
      halo.addColorStop(1, 'rgba(220, 232, 240, 0)');
      ctx.fillStyle = halo;
      ctx.fillRect(0, 0, themeW, themeH);
      const disk = ctx.createRadialGradient(mx, my, 0, mx, my, m.r);
      disk.addColorStop(0, 'rgba(220, 232, 240, ' + (0.8 * mv) + ')');
      disk.addColorStop(0.7, 'rgba(220, 232, 240, ' + (0.6 * mv) + ')');
      disk.addColorStop(1, 'rgba(220, 232, 240, 0)');
      ctx.fillStyle = disk;
      ctx.beginPath();
      ctx.arc(mx, my, m.r, 0, Math.PI * 2);
      ctx.fill();

      // 4 层填充式海浪剪影：顶部正弦波、向下填充，由远及近叠出深度
      for (let i = 0; i < s.waves.length; i++) {
        const L = s.waves[i];
        const baseY = themeH * L.base;
        const drift = L.speed * themeTime;       // 各层不同速度缓慢平移
        ctx.fillStyle = L.color;
        ctx.beginPath();
        ctx.moveTo(-2, themeH);
        for (let x = -2; x <= themeW + 2; x += 8) {
          const y = baseY +
            Math.sin((x - drift) * L.wave + L.phase) * L.amp +
            Math.sin((x - drift * 1.6) * L.wave * 2.4 + L.phase * 1.7) * L.amp * 0.35;
          ctx.lineTo(x, y);
        }
        ctx.lineTo(themeW + 2, themeH);
        ctx.closePath();
        ctx.fill();
      }

      // 海面垂直月光光柱：宽渐变带，缓慢轻微波动
      const bw = themeW * 0.16;
      const bx = mx + Math.sin(themeTime * 0.12 + m.phase) * themeW * 0.01;
      const beamTop = themeH * 0.44;
      const beam = ctx.createLinearGradient(bx - bw / 2, 0, bx + bw / 2, 0);
      beam.addColorStop(0, 'rgba(220, 232, 240, 0)');
      beam.addColorStop(0.5, 'rgba(220, 232, 240, ' + (0.07 * mv) + ')');
      beam.addColorStop(1, 'rgba(220, 232, 240, 0)');
      ctx.fillStyle = beam;
      ctx.fillRect(bx - bw / 2, beamTop, bw, themeH - beamTop);
    }

    // 生物荧光粒子：约 18 个冷青小亮点，缓慢上浮 + 闪烁
    for (let i = 0; i < s.particles.length; i++) {
      const p = s.particles[i];
      p.y -= p.speed * dt;
      if (p.y < -4) { p.y = themeH + 4; p.x = Math.random() * themeW; }
      const pf = cy ? 1 + ((0.55 + 0.45 * cy.night) - 1) * k : 1; // 荧光随昼夜（v0.5）
      const a = p.alpha * (0.55 + 0.45 * Math.sin(themeTime * (Math.PI * 2 / p.period) + p.phase)) * pf;
      ctx.globalAlpha = a;
      ctx.fillStyle = '#9fd8e8';
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawRainNight(ctx, dt, s, vmode) {
    // v0.7 雨夜：壁纸 cover-fit（不变形）→ 顶部 0-35% 压暗 → 雨丝 1.2s 淡入 → 挂壁水珠
    // v0.7.1：壁纸套用 saturate(0.8) brightness(0.92) 氛围上限（烘焙一次后逐帧直绘）
    const wp = rainWallpaper;
    let drew = false;
    let rect = null;
    if (wp && wp.ready && wp.w && wp.h) {
      const sc = Math.max(themeW / wp.w, themeH / wp.h);
      const dw = wp.w * sc;
      const dh = wp.h * sc;
      rect = { dx: (themeW - dw) / 2, dy: (themeH - dh) / 2, dw: dw, dh: dh }; // 居中裁切，保持原比例
    }
    if (rect && bakeRainWallpaper() && wp.baked) {
      try {
        ctx.drawImage(wp.baked, 0, 0, themeW, themeH);
        drew = true;
        s.wpRect = rect;
      } catch (e) {
        s.wpRect = null;
      }
    } else if (rect && wp.img) {
      // 烘焙失败兜底：直绘原图（略过滤镜，保证不崩）
      try {
        ctx.drawImage(wp.img, rect.dx, rect.dy, rect.dw, rect.dh);
        drew = true;
        s.wpRect = rect;
      } catch (e) {
        s.wpRect = null;
      }
    }
    if (!drew) {
      ctx.fillStyle = '#0b0b0e';
      ctx.fillRect(0, 0, themeW, themeH);
    } else {
      // 顶部 0-35% 垂直渐变压暗：夜锚点 0.15 / 日锚点 0.35；关闭节律保持 0.25
      const night = cycleOn ? skyAnchor(themeHour()).night : null;
      const dim = cycleOn ? (0.35 - 0.20 * night) : 0.25;
      s.dim = dim;
      const g = ctx.createLinearGradient(0, 0, 0, themeH * 0.35);
      g.addColorStop(0, 'rgba(0,0,0,' + dim.toFixed(3) + ')');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, themeW, themeH * 0.35);
    }

    if (reduceMotion) return; // 减弱动态：静态壁纸无雨

    ctx = getCrispRainContext() || ctx;
    // 雨丝 1.2s 淡入；60 条快速斜落（微风），长度分层
    s.dropFade = Math.min(1, s.dropFade + dt / 1.2);
    const fade = s.dropFade;
    ctx.lineWidth = 1.1;
    for (let i = 0; i < s.drops.length; i++) {
      const d = s.drops[i];
      d.y += d.speed * dt;
      d.x += d.wind * dt;
      if (d.y - d.len > themeH) {
        d.y = -d.len - Math.random() * 40;
        d.x = Math.random() * themeW;
      }
      if (d.x > themeW + 20) d.x = -20;
      const slant = d.len * (d.wind / d.speed);  // 微风斜线
      ctx.globalAlpha = d.alpha * fade;
      ctx.strokeStyle = 'rgb(200, 210, 220)';
      ctx.beginPath();
      ctx.moveTo(d.x - slant, d.y - d.len);
      ctx.lineTo(d.x, d.y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    if (backgroundEffect === 'glass') {
      s.droplets.length = 0;
      s.nextDrop = Math.max(6, s.nextDrop);
      return;
    }
    // 挂壁水珠：每 6-12s 一颗（同时最多 2），沿近竖直路径缓降 2-4s，带细微反光尾迹
    s.nextDrop -= dt;
    if (s.nextDrop <= 0) {
      s.nextDrop = rand(6, 12);
      if (s.droplets.length < 2) s.droplets.push(makeRainDroplet());
    }
    for (let i = s.droplets.length - 1; i >= 0; i--) {
      const dr = s.droplets[i];
      dr.life += dt;
      if (dr.life >= dr.dur) { s.droplets.splice(i, 1); continue; }
      const p = dr.life / dr.dur;
      const y = dr.y0 + dr.fall * p;
      const x = dr.x0 + dr.sway * Math.sin(p * Math.PI * 1.5 + dr.phase);
      const trail = 14 + dr.r * 5;
      ctx.strokeStyle = 'rgba(200, 220, 235, ' + (0.10 * fade).toFixed(3) + ')';
      ctx.lineWidth = Math.max(1, dr.r * 0.6);
      ctx.beginPath();
      ctx.moveTo(x, y - dr.r - trail);
      ctx.lineTo(x, y - dr.r * 0.5);
      ctx.stroke();
      const dg = ctx.createRadialGradient(x - dr.r * 0.35, y - dr.r * 0.35, 0, x, y, dr.r);
      dg.addColorStop(0, 'rgba(235, 245, 255, ' + (0.55 * fade).toFixed(3) + ')');
      dg.addColorStop(0.55, 'rgba(165, 195, 220, ' + (0.28 * fade).toFixed(3) + ')');
      dg.addColorStop(1, 'rgba(120, 150, 180, 0)');
      ctx.fillStyle = dg;
      ctx.beginPath();
      ctx.arc(x, y, dr.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // v0.6.1：视频模式的真实时间环境光——黄金时刻暖晕 + 深夜冷纱，随真实小时呼吸；
  // 节律开关关闭时保持原味签名时刻（与 canvas 模式同一开关语义）
  function videoTimeVeil(ctx) {
    if (!cycleOn) return;
    const a = skyAnchor(themeHour());
    if (a.wWarm > 0.02) {
      ctx.fillStyle = 'rgba(' + a.warm[0] + ',' + a.warm[1] + ',' + a.warm[2] + ',' + (0.30 * a.wWarm).toFixed(3) + ')';
      ctx.fillRect(0, 0, themeW, themeH);
    }
    if (a.night > 0.02) {
      ctx.fillStyle = 'rgba(4, 8, 18, ' + (0.32 * a.night).toFixed(3) + ')';
      ctx.fillRect(0, 0, themeW, themeH);
    }
  }

  let sceneRainCtx = null, sceneRainFailed = false;
  function releaseCrispRainLayer() {
    if (!sceneRainCanvas) return;
    sceneRainCanvas.hidden = true;
    if (sceneRainCanvas.width !== 1 || sceneRainCanvas.height !== 1) {
      sceneRainCanvas.width = 1; sceneRainCanvas.height = 1;
    }
  }
  function getCrispRainContext() {
    return sceneRainCanvas && !sceneRainCanvas.hidden && sceneRainCtx &&
      backgroundEffect === 'glass' && currentTheme === 'rain' && themeVisible &&
      !reduceMotion && !document.hidden && !glassPageAway ? sceneRainCtx : null;
  }
  function prepareCrispRainLayer() {
    if (!sceneRainCanvas || sceneRainFailed || backgroundEffect !== 'glass' || currentTheme !== 'rain' ||
        !themeVisible || reduceMotion || document.hidden || glassPageAway || themeW * themeH > 9000000) {
      releaseCrispRainLayer(); return;
    }
    try {
      if (!sceneRainCtx) sceneRainCtx = sceneRainCanvas.getContext('2d');
      if (!sceneRainCtx) { sceneRainFailed = true; releaseCrispRainLayer(); return; }
      // Never downsample below one backing pixel/CSSpx while promising crispness.
      const ratio = Math.min(Math.max(1, window.devicePixelRatio || 1), 1.5, Math.sqrt(9000000 / (themeW * themeH)));
      const width = Math.max(1, Math.floor(themeW * ratio)), height = Math.max(1, Math.floor(themeH * ratio));
      if (sceneRainCanvas.width !== width || sceneRainCanvas.height !== height) {
        sceneRainCanvas.width = width; sceneRainCanvas.height = height;
      }
      sceneRainCtx.setTransform(width / themeW, 0, 0, height / themeH, 0, 0);
      sceneRainCtx.globalAlpha = 1; sceneRainCtx.globalCompositeOperation = 'source-over';
      sceneRainCtx.filter = 'none'; sceneRainCtx.shadowBlur = 0; sceneRainCtx.lineCap = 'butt';
      sceneRainCtx.clearRect(0, 0, themeW, themeH);
      sceneRainCanvas.hidden = false;
    } catch (e) { sceneRainCtx = null; sceneRainFailed = true; releaseCrispRainLayer(); }
  }

  function drawTheme(dt) {
    if (!themeCtx || !themeState) return;
    const ctx = themeCtx;
    prepareCrispRainLayer();
    // v0.6：视频层激活时跳过天空底色填充（保持透明），只画粒子/天气叠加在视频之上
    const vmode = videoLayerActive;
    ctx.clearRect(0, 0, themeW, themeH);
    if (vmode) videoTimeVeil(ctx); // v0.6.1：时间环境光画在粒子之下、视频之上
    if (LANDSCAPES[currentTheme]) drawLandscape(ctx, vmode);
    else if (currentTheme === 'dusk') drawDusk(ctx, dt, themeState, vmode);
    else if (currentTheme === 'ocean') drawOcean(ctx, dt, themeState, vmode);
    else if (currentTheme === 'rain') drawRainNight(ctx, dt, themeState, vmode);
    else drawStars(ctx, dt, themeState, vmode);
    drawWeatherOverlay(ctx, dt); // 天气叠加层（v0.5，无天气时空操作）
    // Glass-only hook: invalidate samples after explicit scene/static repaints.
    // Reduced motion has no theme RAF to repair a pre-resize cache, so capture
    // the completed scene now; animated mode uses its existing next paint.
    if (dt === 0 && glassSurfaceActive && !document.hidden && !glassPageAway) {
      glassSourceTs = -Infinity;
      if (reduceMotion) drawGlassRain(0);
    }
  }

  /* ---- 尺寸 / 循环 / 可见性 ---- */

  // DPR 适配（上限 2）+ 重建粒子；debounce 由 resize 监听控制
  function resizeThemeCanvas() {
    if (!themeCtx) return;
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    themeW = w;
    themeH = h;
    themeCanvas.width = Math.round(w * dpr);
    themeCanvas.height = Math.round(h * dpr);
    themeCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    rebuildTheme();
    resizeGlassRain();
    drawTheme(0); // 立即出一帧，切换/缩放无残影
  }

  function startThemeLoop() {
    if (!themeCtx || themeRunning || !themeVisible || document.hidden) return;
    if (reduceMotion) { drawTheme(0); return; } // 减弱动态：只画静态一帧
    themeRunning = true;
    themeLastTs = -1;
    themeRaf = requestAnimationFrame(themeLoop);
  }

  function stopThemeLoop() {
    themeRunning = false;
    if (themeRaf) {
      cancelAnimationFrame(themeRaf);
      themeRaf = 0;
    }
  }

  function themeLoop(ts) {
    if (!themeRunning) return;
    themeRaf = requestAnimationFrame(themeLoop);
    if (themeLastTs < 0) { themeLastTs = ts; return; }      // 首帧只对时
    if (ts - themeLastTs < THEME_FPS_MS) return;            // 节流 ~30fps
    const dt = Math.min((ts - themeLastTs) / 1000, 0.1);    // 上限 0.1s，恢复后不跳变
    themeLastTs = ts;
    themeTime += dt;
    drawTheme(dt);
    drawGlassRain(dt);
  }

  // 用户自定义背景优先：画布隐藏并停画；恢复默认后重新开始；
  // 视频层同规则（v0.6）：自定义背景激活时整层隐藏
  function syncThemeVisibility() {
    const custom = bgCustom.classList.contains('active');
    themeVisible = !custom;
    themeCanvas.classList.toggle('off', custom);
    if (!themeVisible) { stopThemeLoop(); releaseCrispRainLayer(); }
    else startThemeLoop();
    syncVideoLayer();
    syncGlassRain();
  }

  function setTheme(name) {
    if (THEMES.indexOf(name) === -1) name = 'stars';
    recordsContextBoundary();
    currentTheme = name;
    recordsContextBoundary();
    document.documentElement.dataset.theme = name;
    try { localStorage.setItem(STORE_THEME, name); } catch (e) { /* 静默 */ }
    themePills.forEach(function (p) {
      p.setAttribute('aria-pressed', p.dataset.theme === name ? 'true' : 'false');
    });
    themeTime = 0;
    videoFailed = false; // 换主题重置降级标记（v0.6）
    rebuildTheme();      // 先重建粒子，syncVideoLayer 内部重绘时 themeState 已匹配新主题
    syncVideoLayer();    // 切主题即换 src：销毁旧 video，重建当前主题的 A/B
    drawTheme(0);        // 即时重绘：切换 <300ms、无残影
    syncGlassRain();
  }

  function initTheme() {
    if (!themeCtx) return; // canvas 2d 不可用则静默跳过
    let saved = 'stars';
    try {
      const raw = localStorage.getItem(STORE_THEME);
      if (raw && THEMES.indexOf(raw) !== -1) saved = raw;
    } catch (e) { /* 静默 */ }
    recordsContextBoundary();
    currentTheme = saved;
    recordsContextBoundary();
    document.documentElement.dataset.theme = saved;
    themePills.forEach(function (p) {
      p.setAttribute('aria-pressed', p.dataset.theme === saved ? 'true' : 'false');
      p.addEventListener('click', function () {
        if (window.LockInLibrary) window.LockInLibrary.selectBuiltin(p.dataset.theme);
        else setTheme(p.dataset.theme);
      });
    });
    syncVideoLayer(); // v0.6：先建视频层，首帧画布即按视频模式绘制（跳过天空底色）
    window.addEventListener('resize', function () {
      clearTimeout(themeResizeTimer);
      themeResizeTimer = setTimeout(resizeThemeCanvas, THEME_RESIZE_MS);
    });
    resizeThemeCanvas();
    syncThemeVisibility();
  }

  /* ============ 实拍视频背景（v0.6） ============ */
  // 视频主题先显同名 jpg 海报，canplay 后淡入视频；
  // 双 video A/B 交叉淡化循环（A 剩 0.8s 时 B 从 0 起播淡入，A 淡出后复位待命，不用 loop 属性）；
  // 视频激活时主题画布跳过天空底色（保持透明），只把粒子/天气叠加画在视频之上；
  // error 或 5s 未可播 → 静默回落 canvas；document.hidden 暂停全部视频；自定义背景激活整层隐藏。

  function destroyVideoEl(v) {
    try { v.pause(); } catch (e) { /* 静默 */ }
    try { v.removeAttribute('src'); v.load(); } catch (e) { /* 静默 */ }
    try { v.remove(); } catch (e) { /* 静默 */ }
  }

  // 销毁当前主题的 video 元素与海报，整层停用（切主题/关开关/降级/自定义背景时调用）
  function teardownVideoLayer() {
    clearTimeout(videoReadyTimer);
    videoReadyTimer = 0;
    clearTimeout(videoFadeTimer);
    videoFadeTimer = 0;
    videoFading = false;
    videoCanPlay = false;
    videoEls.forEach(destroyVideoEl);
    videoEls = [];
    videoActiveIdx = 0;
    videoLayerActive = false;
    themeVideoLayer.classList.remove('active');
    posterEl.removeAttribute('src');
  }

  function makeVideoEl() {
    const v = document.createElement('video');
    v.muted = true;                 // 必须静音才允许无手势自动播放
    v.defaultMuted = true;
    v.autoplay = true;
    v.playsInline = true;
    v.setAttribute('muted', '');
    v.setAttribute('playsinline', '');
    v.setAttribute('preload', 'auto');
    v.setAttribute('disablepictureinpicture', '');
    v.setAttribute('aria-hidden', 'true');
    v.src = VIDEO_SRC[currentTheme];
    v.defaultPlaybackRate = VIDEO_RATE;
    v.playbackRate = VIDEO_RATE;    // v0.6.1 慢放：必须在 src 之后设（load 会重置回 default）
    v.addEventListener('error', onVideoError);
    v.addEventListener('timeupdate', onVideoTimeUpdate);
    v.addEventListener('ended', onVideoEnded);
    return v;
  }

  // 静默降级：隐藏视频层，画布恢复 v0.5 完整渲染（不产生任何 console 报错）
  function fallbackVideoBg() {
    if (!videoLayerActive) return;
    videoFailed = true;
    teardownVideoLayer();
    videoLayerKey = 'none';
    drawTheme(0);
  }

  function onVideoError(e) {
    if (videoEls.indexOf(e.target) === -1) return; // 忽略已销毁元素的迟到事件
    fallbackVideoBg();
  }

  // 视频可播：淡入盖住海报（首帧淡入 0.8s）
  function onVideoCanPlay(e) {
    if (e && e.target && e.target !== videoEls[videoActiveIdx]) return;
    clearTimeout(videoReadyTimer);
    videoReadyTimer = 0;
    if (!videoLayerActive || videoCanPlay) return;
    videoCanPlay = true;
    const v = videoEls[videoActiveIdx];
    if (!v) return;
    v.style.opacity = '1';
    const p = v.play();
    if (p && typeof p.catch === 'function') p.catch(function () { /* 自动播放被拒时静默 */ });
  }

  // A 剩 ≤0.8s：触发交叉淡化
  function onVideoTimeUpdate(e) {
    if (videoFading || e.target !== videoEls[videoActiveIdx]) return;
    const dur = e.target.duration;
    if (!isFinite(dur) || dur <= 0) return;
    const remain = dur - e.target.currentTime;
    if (remain <= VIDEO_FADE_S) startCrossfade(remain);
  }

  function onVideoEnded(e) {
    if (e.target !== videoEls[videoActiveIdx] || videoFading) return;
    startCrossfade(0.15); // 兜底：timeupdate 稀疏漏触发时也不停在最后一帧
  }

  function startCrossfade(remain) {
    if (!videoLayerActive || videoEls.length !== 2) return;
    const from = videoEls[videoActiveIdx];
    const to = videoEls[1 - videoActiveIdx];
    if (!from || !to) return;
    videoFading = true;
    videoActiveIdx = 1 - videoActiveIdx;
    const fade = Math.max(0.15, Math.min(VIDEO_FADE_S, remain || VIDEO_FADE_S));
    // 过渡时长按实际剩余收缩，保证淡化恰好结束在 A 的最后一帧、无闪切
    from.style.transitionDuration = fade + 's';
    to.style.transitionDuration = fade + 's';
    try { to.currentTime = 0; } catch (e) { /* 静默 */ }
    to.style.opacity = '1';
    from.style.opacity = '0';
    const p = to.play();
    if (p && typeof p.catch === 'function') p.catch(function () { /* 静默 */ });
    clearTimeout(videoFadeTimer);
    videoFadeTimer = setTimeout(function () {
      videoFading = false;
      try { from.pause(); from.currentTime = 0; } catch (e) { /* 静默 */ }
    }, fade * 1000 + 60);
  }

  // 唯一入口：按开关/主题/自定义背景/reduce-motion 重建视频层
  function syncVideoLayer() {
    const custom = bgCustom.classList.contains('active');
    const want = videoBgOn && !custom && !videoFailed && !!VIDEO_SRC[currentTheme];
    const key = want ? ((reduceMotion ? 'poster:' : 'video:') + currentTheme) : 'none';
    if (key === videoLayerKey) return; // 配置未变：不重复销毁/重建
    videoLayerKey = key;
    teardownVideoLayer();
    if (!want) { drawTheme(0); return; }
    if (reduceMotion) {
      // prefers-reduced-motion：只显海报，不播放
      posterEl.src = VIDEO_POSTER[currentTheme];
      themeVideoLayer.classList.add('active');
      videoLayerActive = true;
      drawTheme(0);
      return;
    }
    posterEl.src = VIDEO_POSTER[currentTheme];
    themeVideoLayer.classList.add('active');
    videoLayerActive = true;
    const a = makeVideoEl();
    const b = makeVideoEl();
    videoEls = [a, b];
    videoActiveIdx = 0;
    themeVideoLayer.appendChild(a);
    themeVideoLayer.appendChild(b);
    a.addEventListener('canplay', onVideoCanPlay);
    b.pause(); // B 待命：交叉淡化触发时才从 0 起播
    // 5s 仍未可播：静默回落 canvas
    videoReadyTimer = setTimeout(function () {
      if (!videoCanPlay) fallbackVideoBg();
    }, VIDEO_READY_MS);
    drawTheme(0);
  }

  // document.hidden 暂停全部视频，回可见恢复（交叉淡化中两个都恢复）
  function onVideoVisibility() {
    if (document.hidden) {
      videoEls.forEach(function (v) { try { v.pause(); } catch (e) { /* 静默 */ } });
      return;
    }
    if (!videoLayerActive || reduceMotion) return;
    const list = videoFading ? videoEls.slice() : [videoEls[videoActiveIdx]];
    list.forEach(function (v) {
      if (!v) return;
      const p = v.play();
      if (p && typeof p.catch === 'function') p.catch(function () { /* 静默 */ });
    });
  }

  function setVideoBg(on) {
    videoBgOn = !!on;
    videoToggle.checked = videoBgOn;
    // 不持久化临时关闭；刷新 / 下次打开必须重新从实拍开启开始。
    try { localStorage.removeItem(STORE_VIDEOBG); } catch (e) { /* 静默 */ }
    videoFailed = false;
    syncVideoLayer();
    drawTheme(0);
  }

  function initVideoBg() {
    videoBgOn = true;
    try { localStorage.removeItem(STORE_VIDEOBG); } catch (e) { /* 旧关闭记录不再决定当前状态 */ }
    videoToggle.checked = videoBgOn;
    videoToggle.addEventListener('change', function () { setVideoBg(videoToggle.checked); });
    document.addEventListener('visibilitychange', onVideoVisibility);
  }

  /* ============ 时钟布局 DIY（v0.2） ============ */
  // 位置/缩放只用 transform: translate(...) scale(...)，透明度只动 opacity；
  // 拖动用 Pointer Events + setPointerCapture，拖动中只改 transform，pointerup 才落盘。
  const STORE_LAYOUT_V2 = 'lockin.layout.v2'; // Explicit preference, isolated from stale pre-v37 page writes.


  // 读取 :root 上的 safe-area 变量（无刘海环境为 0）
  function readInset(name) {
    try {
      const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
      return isNaN(v) ? 0 : v;
    } catch (e) {
      return 0;
    }
  }

  // 未变换时的布局矩形：临时置空 transform 测量后立即还原（transform 不影响布局，不会闪动）
  function layoutBaseRect() {
    const prev = clockGroup.style.transform;
    clockGroup.style.transform = 'none';
    const r = clockGroup.getBoundingClientRect();
    clockGroup.style.transform = prev;
    return r;
  }

  // 实时 clamp：变换后的时钟组任何部分都不得超出视口（含 safe-area）；
  // 若元素比可视区还大（如 130% 缩放的小屏），则该轴居中。
  function clampLayout() {
    const r = layoutBaseRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = r.width * layout.scale;
    const h = r.height * layout.scale;
    const sl = readInset('--safe-left');
    const sr = readInset('--safe-right');
    const st = readInset('--safe-top');
    const sb = readInset('--safe-bottom');
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const minX = sl + w / 2 - cx;
    const maxX = vw - sr - w / 2 - cx;
    const minY = st + h / 2 - cy;
    const maxY = vh - sb - h / 2 - cy;
    layout.x = minX > maxX ? (minX + maxX) / 2 : Math.min(maxX, Math.max(minX, layout.x));
    layout.y = minY > maxY ? (minY + maxY) / 2 : Math.min(maxY, Math.max(minY, layout.y));
  }

  function applyLayout() {
    clockGroup.style.transform =
      'translate(' + layout.x + 'px, ' + layout.y + 'px) scale(' + layout.scale + ')';
    // 拖动中临时降透明度作视觉反馈
    clockGroup.style.opacity = String(layoutDragging ? layout.opacity * 0.65 : layout.opacity);
    scaleValue.textContent = Math.round(layout.scale * 100) + '%';
    opacityValue.textContent = Math.round(layout.opacity * 100) + '%';
    scaleRange.value = String(Math.round(layout.scale * 100));
    opacityRange.value = String(Math.round(layout.opacity * 100));
  }

  function saveLayout(changedFields) {
    if (changedFields) {
      const pending = Object.assign({}, layout);
      readSavedLayout(false);
      changedFields.forEach(function (key) { layout[key] = pending[key]; });
      clampLayout();
      applyLayout();
    }
    try {
      // Keep an explicit 100% record too. Removing it lets legacy 130% resurrect.
      localStorage.setItem(STORE_LAYOUT_V2, JSON.stringify({ version: 2,
        x: layout.x, y: layout.y, scale: layout.scale, opacity: layout.opacity }));
    } catch (e) { /* Session layout remains usable when storage is denied. */ }
  }

  function readSavedLayout(allowLegacy) {
    let raw;
    try {
      raw = localStorage.getItem(STORE_LAYOUT_V2);
      if (raw === null && allowLegacy) raw = localStorage.getItem(STORE_LAYOUT);
    } catch (e) { return false; } // Do not replace live choices when reads fail.
    if (raw === null && !allowLegacy) return false;
    const next = { x: 0, y: 0, scale: 1, opacity: 1 };
    try {
      const obj = JSON.parse(raw);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        if (typeof obj.x === 'number' && isFinite(obj.x)) next.x = obj.x;
        if (typeof obj.y === 'number' && isFinite(obj.y)) next.y = obj.y;
        if (typeof obj.scale === 'number' && isFinite(obj.scale)) next.scale = Math.min(1.3, Math.max(.5, obj.scale));
        if (typeof obj.opacity === 'number' && isFinite(obj.opacity)) next.opacity = Math.min(1, Math.max(.2, obj.opacity));
      }
    } catch (e) { /* Malformed v2 must not revive the stale legacy record. */ }
    layout = next;
    return true;
  }

  function reconcileLayout() {
    readSavedLayout(false);
    clampLayout();
    applyLayout(); // Browser-restored range values are not authoritative preferences.
  }

  function suspendLayoutInteraction() {
    if (layoutDragging) onLayoutPointerUp();
    const focused = document.activeElement;
    if (focused === scaleRange || focused === opacityRange) focused.blur();
  }

  function setEditing(on) {
    layoutEditing = !!on;
    layoutToggle.checked = layoutEditing;
    clockGroup.classList.toggle('editing', layoutEditing);
    layoutTools.hidden = !layoutEditing;
    if (layoutEditing) customGoalOpen = false;
    else suppressLayoutClickUntil = Date.now() + 400;
    syncFocusUI();
    revealFocusControls(layoutEditing);
    if (!layoutEditing && layoutDragging) {
      layoutDragging = false;
      layoutDragStart = null;
      clockGroup.classList.remove('dragging');
      applyLayout();
      saveLayout(['x', 'y']);
    }
  }

  function resetLayout() {
    layout = { x: 0, y: 0, scale: 1, opacity: 1 };
    setEditing(false);
    clampLayout();
    applyLayout();
    saveLayout();
  }

  function onLayoutPointerDown(e) {
    if (!layoutEditing) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    layoutDragging = true;
    layoutDragStart = { px: e.clientX, py: e.clientY, x: layout.x, y: layout.y };
    clockGroup.classList.add('dragging');
    try { clockGroup.setPointerCapture(e.pointerId); } catch (err) { /* 合成事件可能不支持捕获 */ }
    applyLayout();
  }

  function onLayoutPointerMove(e) {
    if (!layoutDragging || !layoutDragStart) return;
    layout.x = layoutDragStart.x + (e.clientX - layoutDragStart.px);
    layout.y = layoutDragStart.y + (e.clientY - layoutDragStart.py);
    clampLayout();
    applyLayout();
  }

  function onLayoutPointerUp() {
    if (!layoutDragging) return;
    layoutDragging = false;
    layoutDragStart = null;
    suppressLayoutClickUntil = Date.now() + 400;
    clockGroup.classList.remove('dragging');
    applyLayout();
    saveLayout(['x', 'y']); // Only user-dragged position, never stale scale/opacity.
  }

  function initLayout() {
    readSavedLayout(true);
    saveLayout(); // One-time legacy import, including an explicit default tombstone.

    function commitScale() {
      if (document.hidden) { applyLayout(); return; }
      layout.scale = Math.min(1.3, Math.max(.5, (parseInt(scaleRange.value, 10) || 100) / 100));
      clampLayout();
      applyLayout();
      saveLayout(['scale']);
    }
    scaleRange.addEventListener('input', commitScale);
    scaleRange.addEventListener('change', commitScale);

    opacityRange.addEventListener('input', function () {
      layout.opacity = Math.min(1, Math.max(0.2, (parseInt(opacityRange.value, 10) || 100) / 100));
      applyLayout();
      saveLayout(['opacity']);
    });

    layoutToggle.addEventListener('change', function () { setEditing(layoutToggle.checked); });
    layoutDone.addEventListener('click', function () {
      setEditing(false);
      layoutToggle.focus({ preventScroll: true });
    });
    resetLayoutBtn.addEventListener('click', resetLayout);

    clockGroup.addEventListener('pointerdown', onLayoutPointerDown);
    window.addEventListener('pointermove', onLayoutPointerMove);
    window.addEventListener('pointerup', onLayoutPointerUp);
    window.addEventListener('pointercancel', onLayoutPointerUp);

    // 窗口尺寸变化后重新 clamp
    window.addEventListener('resize', function () {
      clampLayout();
      applyLayout();
      // Viewport clamping is transient; never overwrite a newer explicit preference.
    });

    window.addEventListener('storage', function (event) {
      if (event.key === STORE_LAYOUT_V2 || event.key === null) reconcileLayout();
    });
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) suspendLayoutInteraction();
      else reconcileLayout();
    });
    window.addEventListener('pagehide', suspendLayoutInteraction);
    window.addEventListener('pageshow', reconcileLayout);

    clampLayout(); // 载入后按当前视口重新 clamp
    applyLayout();
  }

  /* ============ 设置面板 ============ */
  function openSettings() {
    settingsOpen = true;
    settingsPanel.classList.add('open');
    settingsPanel.setAttribute('aria-hidden', 'false');
    settingsBtn.classList.add('open');
    settingsBtn.setAttribute('aria-expanded', 'true');
    revealFocusControls();
  }

  function closeSettings() {
    settingsOpen = false;
    if (layoutEditing) setEditing(false);
    settingsPanel.classList.remove('open');
    settingsPanel.setAttribute('aria-hidden', 'true');
    settingsBtn.classList.remove('open');
    settingsBtn.setAttribute('aria-expanded', 'false');
    scheduleControlsHide();
  }

  // 遮罩语义修正（v0.3）：滑杆值照常显示/持久化，但只有自定义背景激活时才落到 #bg-mask
  function setMask(v) {
    maskLevel = v;
    maskValue.textContent = v + '%';
    syncMask();
  }

  function syncMask() {
    const custom = bgCustom.classList.contains('active');
    document.documentElement.style.setProperty('--mask-opacity', custom ? String(maskLevel / 100) : '0');
    maskRange.disabled = !custom;
    maskRow.classList.toggle('disabled', !custom);
    maskHint.hidden = custom;
  }

  /* ============ 字体 / 时间样式（v0.3） ============ */
  // 只改根节点 data-* 属性 + localStorage，视觉全部交给 CSS 变量与变体。
  function setFont(name) {
    if (FONTS.indexOf(name) === -1) name = 'default';
    document.documentElement.setAttribute('data-font', name);
    try { localStorage.setItem(STORE_FONT, name); } catch (e) { /* 静默 */ }
    fontPills.forEach(function (p) {
      p.setAttribute('aria-pressed', p.dataset.font === name ? 'true' : 'false');
    });
  }

  function setStyle(name) {
    if (STYLES.indexOf(name) === -1) name = 'flip';
    document.documentElement.setAttribute('data-style', name);
    try { localStorage.setItem(STORE_STYLE, name); } catch (e) { /* 静默 */ }
    stylePills.forEach(function (p) {
      p.setAttribute('aria-pressed', p.dataset.style === name ? 'true' : 'false');
    });
  }

  // v25: arbitrary native sRGB color, with explicit migration from v24 names.
  const LEGACY_FONT_COLORS = { default: '#ffffff', warm: '#fff4df', amber: '#efb96d', ice: '#b9dfff', mint: '#bcebd5' };
  function validFontColor(value) {
    return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
  }
  function setFontColor(value) {
    const color = validFontColor(value) ? value.toLowerCase() : '#ffffff';
    document.documentElement.style.setProperty('--clock-ink', color);
    // Tint and opacity are separate: a custom solid color must not become an opaque glow.
    const rgb = [1, 3, 5].map(function (offset) { return parseInt(color.slice(offset, offset + 2), 16); }).join(', ');
    document.documentElement.style.setProperty('--clock-glow-near', 'rgba(' + rgb + ', 0.38)');
    document.documentElement.style.setProperty('--clock-glow-far', 'rgba(' + rgb + ', 0.12)');
    document.documentElement.dataset.fontColor = color;
    document.getElementById('font-color').value = color;
    document.getElementById('font-color-value').value = color;
    try { localStorage.setItem('lockin.fontColor', color); } catch (e) { /* usable this page */ }
  }

  // Wet glass: bounded scene-sampled lens approximation, NOT physical refraction.
  // Only clipped water lenses reach the visible canvas; the source cache is never
  // copied over the viewport. CSS diffusion remains usable without Canvas2D.
  const EFFECTS = ['none', 'glass', 'dim', 'soft'];
  let backgroundEffect = 'none';
  const treatment = document.getElementById('bg-treatment');
  const glassCanvas = document.getElementById('glass-rain');
  const glassMaterial = document.getElementById('glass-material');
  const effectPills = document.querySelectorAll('[data-effect]');
  let glassCtx = null, glassActive = false, glassSurfaceActive = false, glassW = 0, glassH = 0, glassDpr = 1;
  let glassDrops = [], glassClockTs = -1, glassPageAway = false;
  let glassMaskTs = -Infinity, glassMaskUpdates = 0, glassWashChannels = 0;
  let glassCleanStreaks = [], glassPatternEpoch = 0, glassCondensation = [];
  let glassSource = null, glassSourceCtx = null, glassSourceTs = -Infinity, glassSourceReady = false;
  let glassSourceUpdates = 0, glassLensDraws = 0, glassPaints = 0, glassSampleErrors = 0;
  let glassSourceRoute = 'none', glassSourceIdentity = '', glassResizePending = false, glassLensSupported = false;
  let glassSourceAllocations = 0;
  // v34: one adhered bead population on EVERY glass backdrop. Rain is only the
  // stronger-flow gate; never infer weather from a stored/inactive scene id.
  let glassWaterAge = 0, glassPhysicsAge = 0, glassNextDepin = 0, glassTrailId = 0;
  let glassTrails = [], glassMergeCount = 0, glassGrowthArea = 0, glassDepins = 0;
  let glassMergeChecks = 0, glassLastMerge = null;
  const GLASS_MAX_RADIUS = 6.6, GLASS_PHYSICS_STEP = .5;
  function glassRunnerLimit() { return glassActive ? 4 : 2; }
  function pinGlassDrop(drop) {
    drop.speed = 0; drop.velocity = 0; drop.hold = glassWaterAge + 12;
    drop.trailId = 0; drop.runAge = 0;
  }
  function newGlassBead(index, replenishing) {
    // Independent scatter with a soft, low-frequency density bias. No anchor,
    // satellites, index groups or hard exclusion lattice; chance neighbors remain.
    let x, y;
    for (let attempt = 0; attempt < 5; attempt++) {
      x = rand(.025, .975) * glassW; y = rand(.025, .975) * glassH;
      const density = .68 + .16 * Math.sin(x / glassW * 8.3 + glassPatternEpoch * 1.7) *
        Math.cos(y / glassH * 6.1 - glassPatternEpoch * .9);
      if (Math.random() < density) break;
    }
    const size = Math.random();
    const radius = replenishing ? rand(.85, 1.25) :
      (size < .79 ? rand(.85, 2.15) : size < .96 ? rand(2.3, 3.7) : rand(4.25, 5.15));
    const edgeX = Math.min(8, glassW / 2), edgeY = Math.min(8, glassH / 2);
    return { x: Math.max(edgeX, Math.min(glassW - edgeX, x)), y: Math.max(edgeY, Math.min(glassH - edgeY, y)),
      r: radius,
      alive: true, opacity: replenishing ? 0 : 1, speed: 0, velocity: 0, runAge: 0,
      hold: glassWaterAge + rand(6, 22),
      phase: rand(0, Math.PI * 2), stretch: rand(1.35, 1.65), trailId: 0,
      aspect: rand(.94, 1.12), tilt: rand(-.38, .38), skew: rand(-.16, .16), rim: Math.random(),
      lens: rand(1.18, 1.5), offset: rand(-.8, .8), respawnAt: 0 };
  }
  function stepGlassWater(dt) {
    if (!dt) return;
    glassWaterAge += dt; glassPhysicsAge += dt;
    glassTrails.forEach(function (trail) { trail.life = Math.max(0, trail.life - dt); });
    glassTrails = glassTrails.filter(function (trail) { return trail.life > 0; });
    for (const drop of glassDrops) {
      if (!drop.alive) continue;
      drop.opacity = Math.min(1, drop.opacity + dt * .5);
      if (!drop.speed) continue;
      drop.runAge += dt;
      const drive = .72 + .28 * Math.sin(drop.phase + drop.runAge * 1.2);
      const target = (glassActive ? 32 : 19) * (drop.r / 5) * drive;
      drop.velocity += (target - drop.velocity) * Math.min(1, dt * 2.1);
      const previousY = drop.y;
      drop.y += drop.velocity * dt; // attached gravity runoff, no lateral scratches/wrap
      let trail = glassTrails.find(function (t) { return t.id === drop.trailId; });
      if (!trail && glassTrails.length < 8) {
        trail = { id: ++glassTrailId, x: drop.x, top: previousY, end: previousY,
          width: Math.min(3.2, drop.r * .43), life: 6 };
        drop.trailId = trail.id; glassTrails.push(trail);
      }
      if (trail) { trail.end = drop.y; trail.top = Math.max(trail.top, drop.y - 180); trail.life = 6; }
      if (drop.y > glassH + drop.r * 2) {
        drop.alive = false; drop.speed = 0; drop.respawnAt = glassWaterAge + rand(4, 8);
      } else if (drop.runAge >= (glassActive ? 9 : 7)) pinGlassDrop(drop);
    }
    if (glassPhysicsAge < GLASS_PHYSICS_STEP) return;
    const elapsed = glassPhysicsAge; glassPhysicsAge = 0;
    // Half-second spatial bins, a hard check budget and at most ONE merge/tick;
    // no O(n²) frame scan or instant chain merging into a monster drop.
    const bins = new Map(), cell = 16;
    glassDrops.forEach(function (drop, index) {
      if (!drop.alive) {
        if (glassWaterAge >= drop.respawnAt) glassDrops[index] = newGlassBead(index, true);
        return;
      }
      if (drop.speed) return;
      const before = drop.r * drop.r;
      drop.r = Math.sqrt(Math.min(GLASS_MAX_RADIUS * GLASS_MAX_RADIUS, before + elapsed * (glassActive ? .28 : .11) * (.5 + drop.r * .15)));
      glassGrowthArea += drop.r * drop.r - before; // area units omit the common pi
      const key = Math.floor(drop.x / cell) + ',' + Math.floor(drop.y / cell);
      if (!bins.has(key)) bins.set(key, []);
      bins.get(key).push(drop);
    });
    let checks = 0, merged = false;
    for (const drop of glassDrops) {
      if (!drop.alive || drop.speed || merged || checks >= 1024) continue;
      const cx = Math.floor(drop.x / cell), cy = Math.floor(drop.y / cell);
      for (let dx = -1; dx <= 1 && !merged && checks < 1024; dx++) for (let dy = -1; dy <= 1 && !merged && checks < 1024; dy++) {
        const nearby = bins.get((cx + dx) + ',' + (cy + dy)) || [];
        for (const other of nearby) {
          if (other === drop || !other.alive || other.speed || other.opacity < .9 || drop.opacity < .9) continue;
          if (++checks > 1024) break;
          const a = drop.r * drop.r, b = other.r * other.r, total = a + b;
          if (total > GLASS_MAX_RADIUS * GLASS_MAX_RADIUS || Math.hypot(drop.x - other.x, drop.y - other.y) > (drop.r + other.r) * .90) continue;
          drop.x = (drop.x * a + other.x * b) / total; drop.y = (drop.y * a + other.y * b) / total;
          drop.r = Math.sqrt(total); drop.hold = Math.max(drop.hold, glassWaterAge + 2);
          other.alive = false; other.respawnAt = glassWaterAge + rand(5, 9);
          glassLastMerge = { before: total, after: drop.r * drop.r }; glassMergeCount++; merged = true; break;
        }
      }
    }
    glassMergeChecks += Math.min(checks, 1024);
    const runners = glassDrops.filter(function (drop) { return drop.alive && drop.speed; }).length;
    if (glassWaterAge >= glassNextDepin && runners < glassRunnerLimit()) {
      const ripe = glassDrops.filter(function (drop) { return drop.alive && !drop.speed && drop.r >= 4.85 && drop.hold <= glassWaterAge && drop.opacity >= .9; }).sort(function (a, b) { return b.r - a.r; })[0];
      if (ripe) {
        ripe.speed = glassActive ? 32 : 19; ripe.velocity = .8; ripe.runAge = 0; ripe.trailId = 0; glassDepins++;
        glassNextDepin = glassWaterAge + (glassActive ? 4.5 : 13);
      }
    }
  }
  const glassRejectedSources = new WeakMap();
  const GLASS_SAMPLE_MS = 50; // <=20Hz, below the existing theme's 30Hz cadence.
  function effectiveGlassStreakWidth(width, viewportWidth) {
    return Math.min(width, viewportWidth * (width > 7 ? .024 * 1.15 : .016));
  }
  function randomizeGlassStreaks() {
    const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
    const count = Math.min(30, Math.max(12, Math.round(w * h / 45000)));
    const broadBudget = Math.min(3, Math.max(1, Math.round(count * rand(.05, .10))));
    const broadStart = Math.floor(Math.random() * count);
    const broadSlots = new Set(Array.from({ length: broadBudget }, function (_, i) { return (broadStart + i * Math.floor(count / broadBudget)) % count; }));
    glassCleanStreaks = [];
    // Mostly short/medium fine tracks, only a few long or broader ones. Bounded
    // rejection avoids merging near-parallel overlapping tracks into thick columns.
    for (let attempt = 0; attempt < count * 32 && glassCleanStreaks.length < count; attempt++) {
      const band = Math.random();
      const broader = broadSlots.has(glassCleanStreaks.length);
      const baseLength = band < .25 ? rand(.06, .17) : band < .85 ? rand(.18, .43) : rand(.44, .68);
      const length = broader ? Math.max(.14, baseLength) : baseLength;
      const width = broader ? rand(12.0, 16.0) * 1.15 : (band >= .85 ? rand(3.4, 6.8) : (Math.random() < .70 ? rand(1.5, 3.2) : rand(3.2, 5.4)));
      const candidate = { x: rand(.04, .96), y: rand(-.02, Math.max(.05, 1 - length)), length: length, width: width };
      const top = Math.max(0, candidate.y), end = Math.min(1, top + length);
      const close = glassCleanStreaks.some(function (track) {
        const otherTop = Math.max(0, track.y), otherEnd = Math.min(1, otherTop + track.length);
        const gap = (effectiveGlassStreakWidth(width, w) + effectiveGlassStreakWidth(track.width, w)) / 2 + Math.min(3, w * .004);
        return top < otherEnd && otherTop < end && Math.abs(candidate.x - track.x) * w < gap;
      });
      if (!close) glassCleanStreaks.push(candidate);
    }
    // Cached normalized micro/meso density variations, not opaque dots or grain.
    // Even the centers retain >=80% material coverage: these cannot become holes.
    glassCondensation = Array.from({ length: 72 }, function (_, i) {
      return { x: Math.random(), y: Math.random(), r: i < 56 ? rand(1.5, 5) : rand(12, 32), aspect: rand(.7, 1.5) };
    });
    glassPatternEpoch++;
  }
  // Narrow vertical wet tracks remove material coverage; condensation only modulates it.
  // No large closed clear holes or fixed texture.
  function updateGlassMaterialMask(force) {
    if (backgroundEffect !== 'glass') {
      glassMaterial.style.removeProperty('mask-image');
      glassMaterial.style.removeProperty('-webkit-mask-image');
      glassMaskTs = -Infinity;
      glassWashChannels = 0;
      return;
    }
    if (document.hidden || glassPageAway) return;
    const now = performance.now();
    if (!force && (reduceMotion || now - glassMaskTs < 250)) return;
    glassMaskTs = now;
    const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
    const n = function (value) { return Number(value).toFixed(1); };
    const line = function (x, top, end, width, opacity) {
      return '<path d="M' + n(x) + ',' + n(top) + ' L' + n(x) + ',' + n(end) + '" stroke="#000" stroke-width="' + n(width) + '" stroke-opacity="' + (opacity === undefined ? 1 : opacity.toFixed(3)) + '" fill="none" stroke-linecap="round"/>';
    };
    const resting = glassCleanStreaks.map(function (track) {
      const top = Math.max(0, track.y * h);
      return line(track.x * w, top, Math.min(h, top + track.length * h), effectiveGlassStreakWidth(track.width, w));
    }).join('');
    // Only actual traversed history can wash the fog, never an invented long
    // line ahead/behind a stationary bead. Even a fresh trail retains 72% fog.
    const trails = glassSurfaceActive ? glassTrails.filter(function (trail) { return trail.end - trail.top > .8 && trail.end > 0 && trail.top < h; }) : [];
    glassWashChannels = trails.length;
    const washed = trails.map(function (trail) {
      return line(trail.x, Math.max(0, trail.top), Math.min(h, trail.end), trail.width, .28 * trail.life / 6);
    }).join('');
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + n(w) + '" height="' + n(h) + '" viewBox="0 0 ' + n(w) + ' ' + n(h) + '"><defs>' +
      // Explicit viewport filter bounds: a single vertical trail has a zero-width
      // object bounding box, which would otherwise discard its softened mask.
      '<filter id="water" filterUnits="userSpaceOnUse" x="-2" y="-2" width="' + n(w + 4) + '" height="' + n(h + 4) + '"><feGaussianBlur stdDeviation=".65"/></filter>' +
      '<radialGradient id="density"><stop stop-color="#000" stop-opacity=".20"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>' +
      '<mask id="coverage" maskUnits="userSpaceOnUse" x="0" y="0" width="' + n(w) + '" height="' + n(h) + '" style="mask-type:luminance"><rect width="100%" height="100%" fill="#fff"/>' +
      '<g id="condensation-density">' + glassCondensation.map(function (spot) {
        return '<ellipse cx="' + n(spot.x * w) + '" cy="' + n(spot.y * h) + '" rx="' + n(spot.r) + '" ry="' + n(spot.r * spot.aspect) + '" fill="url(#density)"/>';
      }).join('') + '</g>' +
      '<g id="resting-tracks" filter="url(#water)">' + resting + '</g><g id="wash-tracks" filter="url(#water)">' + washed + '</g>' +
      '</mask></defs><rect width="100%" height="100%" fill="#fff" mask="url(#coverage)"/></svg>';
    const mask = 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")';
    glassMaterial.style.setProperty('mask-image', mask);
    glassMaterial.style.setProperty('-webkit-mask-image', mask);
    glassMaskUpdates++;
  }
  function releaseGlassSource() {
    if (glassSource) glassSource.width = glassSource.height = 1;
    glassSource = glassSourceCtx = null;
    glassSourceReady = false; glassSourceTs = -Infinity; glassSourceRoute = 'none'; glassSourceIdentity = '';
  }
  function glassMediaSize(media) {
    if (!media) return null;
    const video = media.tagName === 'VIDEO', canvas = media.tagName === 'CANVAS';
    const w = video ? media.videoWidth : (canvas ? media.width : media.naturalWidth);
    const h = video ? media.videoHeight : (canvas ? media.height : media.naturalHeight);
    if (!w || !h || (video && media.readyState < 2) || (!video && !canvas && !media.complete)) return null;
    return { w: w, h: h };
  }
  function glassMediaKey(media) { return media.src || media.currentSrc || ''; }
  function glassCoverSource(media, alpha, followTransform) {
    const size = glassMediaSize(media);
    if (!size || alpha <= 0 || glassRejectedSources.get(media) === glassMediaKey(media)) return false;
    const ctx = glassSourceCtx;
    // Match CSS object-fit:cover, object-position:center. Ken Burns scales the
    // whole centered media box, not its intrinsic crop; mirror that transform.
    const scale = Math.max(glassW / size.w, glassH / size.h);
    let zoomX = 1, zoomY = 1, tx = 0, ty = 0;
    if (followTransform) {
      const transform = getComputedStyle(media).transform || '';
      const values = transform.match(/^matrix\(([^)]+)\)$/);
      if (values) {
        const m = values[1].split(',').map(Number);
        if (m.length === 6 && m.every(Number.isFinite) && Math.abs(m[1]) < .001 && Math.abs(m[2]) < .001) {
          zoomX = m[0]; zoomY = m[3]; tx = m[4]; ty = m[5];
        }
      } else {
        const matrix3d = transform.match(/^matrix3d\(([^)]+)\)$/);
        const m = matrix3d ? matrix3d[1].split(',').map(Number) : [];
        if (m.length === 16 && m.every(Number.isFinite)) { zoomX = m[0]; zoomY = m[5]; tx = m[12]; ty = m[13]; }
      }
    }
    const dw = size.w * scale * zoomX, dh = size.h * scale * zoomY;
    try {
      ctx.globalAlpha = alpha;
      ctx.drawImage(media, (glassW - dw) / 2 + tx, (glassH - dh) / 2 + ty, dw, dh);
      return true;
    } catch (e) {
      // Failed sources are quarantined until their URL/load changes, not retried
      // every frame. No readback/toDataURL: no tainted getImageData exceptions.
      glassRejectedSources.set(media, glassMediaKey(media)); glassSampleErrors++;
      return false;
    } finally { ctx.globalAlpha = 1; }
  }
  function refreshGlassSource() {
    if (!glassLensSupported || !glassSurfaceActive || document.hidden || glassPageAway) return false;
    const identity = themeVisible ? currentTheme + ':' + videoLayerKey : glassMediaKey(hasImage ? imgEl : videoEl);
    if (identity !== glassSourceIdentity) { glassSourceIdentity = identity; glassSourceReady = false; glassSourceTs = -Infinity; }
    const now = performance.now();
    if (now - glassSourceTs < GLASS_SAMPLE_MS) return glassSourceReady;
    glassSourceTs = now;
    try {
      if (!glassSource) {
        glassSource = document.createElement('canvas'); glassSourceAllocations++;
        const ratio = Math.min(1, Math.sqrt(1000000 / (glassW * glassH)));
        glassSource.width = Math.max(1, Math.floor(glassW * ratio));
        glassSource.height = Math.max(1, Math.floor(glassH * ratio));
        glassSourceCtx = glassSource.getContext('2d');
        if (!glassSourceCtx || typeof glassSourceCtx.drawImage !== 'function') throw new Error('No sampling context');
      }
      const ctx = glassSourceCtx;
      ctx.setTransform(glassSource.width / glassW, 0, 0, glassSource.height / glassH, 0, 0);
      ctx.clearRect(0, 0, glassW, glassH);
      let ready = false;
      if (!themeVisible) {
        const media = hasImage ? imgEl : videoEl;
        ready = glassCoverSource(media, 1, hasImage);
        glassSourceRoute = hasImage ? 'custom-image' : 'custom-video';
        // #bg-mask is BELOW the water plane: preserve the custom tint rather
        // than punching brighter, unmasked pixels through each droplet.
        if (ready) {
          const opacity = Math.max(0, Math.min(1, parseFloat(getComputedStyle(document.getElementById('bg-mask')).opacity) || 0));
          if (opacity) { ctx.fillStyle = 'rgba(0,0,0,' + opacity + ')'; ctx.fillRect(0, 0, glassW, glassH); }
        }
      } else {
        glassSourceRoute = videoLayerActive ? 'scene-video+canvas' : 'theme-canvas';
        if (videoLayerActive) {
          ready = glassCoverSource(posterEl, 1, false);
          // DOM order and computed transition opacity match the initial poster
          // fade and A/B crossfade, including the fading-out old player.
          videoEls.forEach(function (video) {
            const opacity = parseFloat(getComputedStyle(video).opacity);
            if (glassCoverSource(video, Number.isFinite(opacity) ? opacity : 0, false)) ready = true;
          });
        }
        // In video mode the canvas is a transparent theme/weather overlay;
        // in procedural mode it is the full scene. Never cover-crop a canvas.
        if (themeCanvas.width > 1 && themeCanvas.height > 1) {
          ctx.drawImage(themeCanvas, 0, 0, glassW, glassH);
          if (!videoLayerActive) ready = true; // an overlay alone isn't a ready video backdrop
        }
      }
      // Sample the separate rain once; never sample glass-rain/self into its cache.
      if (themeVisible && getCrispRainContext()) ctx.drawImage(sceneRainCanvas, 0, 0, glassW, glassH);
      glassSourceReady = ready;
      glassSourceUpdates++;
      return ready;
    } catch (e) {
      // Disable unsupported compositing for this surface lifetime, not a hot
      // exception loop. Plain CSS + very thin menisci remain available.
      glassSampleErrors++; glassLensSupported = false; releaseGlassSource();
      return false;
    }
  }
  // The existing current path clips the lens. A magnified center and displaced
  // lower strip provide local distortion, not a painted core. Clamp all source
  // rectangles so edge droplets never request out-of-bounds drawImage crops.
  function paintGlassLens(x, y, width, height, magnify, offset, channel) {
    if (!glassSourceReady || !glassSource || !glassLensSupported) return;
    const ctx = glassCtx, sx = glassSource.width / glassW, sy = glassSource.height / glassH;
    function patch(dx, dy, dw, dh, zoom, shift) {
      const sw = Math.min(glassW, dw / zoom), sh = Math.min(glassH, dh / (channel ? 1 : zoom));
      const left = Math.max(0, Math.min(glassW - sw, dx + dw / 2 - sw / 2 + shift));
      const top = Math.max(0, Math.min(glassH - sh, dy + dh / 2 - sh / 2 - (channel ? 0 : offset * .55)));
      ctx.drawImage(glassSource, left * sx, top * sy, sw * sx, sh * sy, dx, dy, dw, dh);
      glassLensDraws++;
    }
    ctx.save();
    try {
      ctx.clip();
      patch(x, y, width, height, magnify, offset);
      if (!channel && width > 4) {
        // Change local magnification under the meniscus; no per-drop buffer.
        patch(x, y + height * .62, width, height * .38, magnify * .87, -offset * .7);
      }
    } catch (e) {
      glassSampleErrors++; glassLensSupported = false; glassSourceReady = false;
    } finally { ctx.restore(); }
  }
  try {
    glassCtx = glassCanvas.getContext('2d');
    if (glassCtx && !['beginPath', 'ellipse', 'bezierCurveTo', 'rect', 'stroke', 'createLinearGradient', 'setTransform', 'clearRect'].every(function (name) { return typeof glassCtx[name] === 'function'; })) glassCtx = null;
    glassLensSupported = !!glassCtx && ['drawImage', 'clip', 'save', 'restore', 'ellipse', 'setTransform'].every(function (name) { return typeof glassCtx[name] === 'function'; });
  } catch (e) { /* CSS glass still works */ }
  function resizeGlassRain() {
    if (document.hidden || glassPageAway) { glassResizePending = true; return; }
    glassResizePending = false;
    releaseGlassSource();
    if (!glassSurfaceActive || !glassCtx) { updateGlassMaterialMask(true); return; }
    glassW = Math.max(1, window.innerWidth); glassH = Math.max(1, window.innerHeight);
    // Visible backing <=2MP/DPR<=1.5; separate source cache <=1MP.
    glassDpr = Math.min(window.devicePixelRatio || 1, 1.5, Math.sqrt(2000000 / (glassW * glassH)));
    glassCanvas.width = Math.max(1, Math.floor(glassW * glassDpr));
    glassCanvas.height = Math.max(1, Math.floor(glassH * glassDpr));
    glassCtx.setTransform(glassDpr, 0, 0, glassDpr, 0, 0);
    const count = Math.min(96, Math.max(64, Math.round(glassW * glassH / 14000)));
    glassDrops = []; glassTrails = []; glassWaterAge = 0; glassPhysicsAge = 0;
    glassNextDepin = glassActive ? .5 : 2.5;
    glassMergeCount = 0; glassGrowthArea = 0; glassDepins = 0; glassMergeChecks = 0; glassLastMerge = null;
    for (let i = 0; i < count; i++) glassDrops.push(newGlassBead(i, false));
    drawGlassRain(0);
    updateGlassMaterialMask(true);
  }
  function syncGlassRain() {
    const kind = activeWeatherKind();
    // An inactive built-in rain id MUST NOT leak into custom images/videos.
    const rainyScene = themeVisible && currentTheme === 'rain';
    const rainyWeather = weatherCfg.on && ['drizzle', 'rain', 'storm'].indexOf(kind) !== -1;
    const active = backgroundEffect === 'glass';
    const changed = active !== glassSurfaceActive, wasRainy = glassActive;
    glassSurfaceActive = active;
    glassActive = active && (rainyScene || rainyWeather);
    if (!wasRainy && glassActive) glassNextDepin = Math.min(glassNextDepin, glassWaterAge + .5);
    // Disabling rain immediately removes intensified concurrency, but does not
    // erase the adhered glass material or inherit the inactive rainy scene.
    if (wasRainy && !glassActive) {
      glassDrops.filter(function (drop) { return drop.alive && drop.speed; }).slice(glassRunnerLimit()).forEach(pinGlassDrop);
      glassNextDepin = Math.max(glassNextDepin, glassWaterAge + 13);
    }
    glassCanvas.hidden = !active;
    glassClockTs = -1;
    if (active) {
      if (changed || !glassDrops.length || glassResizePending) resizeGlassRain();
      else if (!document.hidden && !glassPageAway) drawGlassRain(0);
    } else {
      // Resizing releases the visible store without an off/hidden paint.
      glassDrops = []; glassTrails = []; glassWaterAge = 0; glassPhysicsAge = 0;
      glassMergeCount = 0; glassGrowthArea = 0; glassDepins = 0; glassMergeChecks = 0; glassLastMerge = null;
      glassCanvas.width = glassCanvas.height = 1;
      releaseGlassSource();
    }
    updateGlassMaterialMask(true);
  }
  function drawGlassRain(dt) {
    if (!glassSurfaceActive || !glassCtx || document.hidden || glassPageAway) return;
    const ctx = glassCtx;
    dt = reduceMotion ? 0 : Math.min(Math.max(dt, 0), .1);
    stepGlassWater(dt);
    refreshGlassSource();
    ctx.clearRect(0, 0, glassW, glassH);
    ctx.shadowBlur = 0;
    glassPaints++;
    // Predominantly fine open straight tracks, only the selected 1-3 broader
    // channels. Local anisotropic lensing, not a bright continuous painted line.
    if (glassLensSupported && glassSourceReady) glassCleanStreaks.forEach(function (track) {
      const width = effectiveGlassStreakWidth(track.width, glassW), x = track.x * glassW;
      const top = Math.max(0, track.y * glassH), height = Math.min(glassH - top, track.length * glassH);
      // Three tapered local strips preserve straight gravity tracks, while
      // reducing the dark ruler-like full-width edge/end of the old rectangle.
      for (let part = 0; part < 3; part++) {
        const inset = part === 1 ? 0 : width * .17;
        const stripTop = top + height * part / 3, stripHeight = height / 3;
        ctx.beginPath(); ctx.rect(x - width / 2 + inset, stripTop, width - inset * 2, stripHeight);
        ctx.globalAlpha = part === 1 ? .15 : .065;
        paintGlassLens(x - width / 2 + inset, stripTop, width - inset * 2, stripHeight, 1.06, width * .09, true);
      }
      ctx.globalAlpha = 1;
    });
    // Faint connected, decaying wet history shares the fog; no luminous line.
    glassTrails.forEach(function (trail) {
      const top = Math.max(0, trail.top), end = Math.min(glassH, trail.end);
      if (end - top <= .8) return;
      ctx.beginPath(); ctx.rect(trail.x - trail.width / 2, top, trail.width, end - top);
      ctx.globalAlpha = .16 * trail.life / 6;
      paintGlassLens(trail.x - trail.width / 2, top, trail.width, end - top, 1.04, .12, true);
      ctx.globalAlpha = 1;
    });
    for (const drop of glassDrops) {
      if (!drop.alive) continue;
      const x = drop.x, y = drop.y, r = drop.r * (drop.speed ? 1 : 1.15);
      if (y + r * 1.5 < 0 || y - r * drop.stretch > glassH) continue;
      ctx.globalAlpha = drop.opacity;
      const elongation = drop.speed ? drop.stretch : (drop.r < 2.3 ? drop.aspect : 1.08 + (drop.r - 2.3) * .11);
      const top = y - r * elongation, bottom = y + r * (drop.speed ? 1.4 : elongation);
      ctx.beginPath();
      if (!drop.speed && drop.r < 2.3) ctx.ellipse(x, y, r, r * elongation, drop.tilt, 0, Math.PI * 2);
      else {
        const lean = drop.speed ? 0 : r * drop.skew;
        ctx.moveTo(x + lean, top);
        ctx.bezierCurveTo(x - r * .32 + lean, top + r * .12, x - r * (1 + drop.skew), y - r * .24, x - r, y + r * .3);
        ctx.bezierCurveTo(x - r * .65, bottom + r * .04, x + r * .7, bottom, x + r, y + r * .3);
        ctx.bezierCurveTo(x + r * (1 - drop.skew), y - r * .22, x + r * .3 + lean, top + r * .18, x + lean, top);
        ctx.closePath();
      }
      const lensTop = top - r * .05;
      // Partial scene sampling leaves mist perceptible INSIDE each bead,
      // rather than punching crisp transparent bubble holes through the fog.
      ctx.globalAlpha = .42 * drop.opacity;
      paintGlassLens(x - r * 1.15, lensTop, r * 2.3, bottom - lensTop, drop.lens, drop.offset, false);
      ctx.globalAlpha = drop.opacity;
      // No filled white center, glow, or repeated bright trail dots. Opposite
      // meniscus sides have different faint values, a thin water boundary.
      const rim = ctx.createLinearGradient(x - r, y, x + r, y);
      rim.addColorStop(0, 'rgba(20,38,45,.11)');
      rim.addColorStop(.48, 'rgba(215,235,244,.012)');
      rim.addColorStop(1, 'rgba(236,248,252,.15)');
      // Most beads expose only a broken meniscus, not the same closed oval
      // outline. Tiny beads stay quiet; the minority full rim is also fainter.
      ctx.strokeStyle = rim; ctx.lineWidth = drop.r < 2 ? .3 : .45;
      if (drop.rim > .82) { ctx.globalAlpha = .55 * drop.opacity; ctx.stroke(); }
      if (drop.r > 1.2 && drop.rim < .90) {
        const side = drop.skew < 0 ? -1 : 1;
        ctx.globalAlpha = drop.opacity * (drop.r < 2.3 ? .55 : .8);
        ctx.beginPath(); ctx.moveTo(x + side * r * .55, y - r * elongation * .55);
        ctx.bezierCurveTo(x + side * r * .94, y - r * .12, x + side * r * .83, y + r * .35, x + side * r * .35, y + r * elongation * .68);
        ctx.strokeStyle = 'rgba(230,247,252,.10)'; ctx.lineWidth = drop.r < 2.3 ? .3 : .4; ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    if (dt > 0) updateGlassMaterialMask(false);
  }
  function tickCustomGlass(ts) {
    // Theme loop drives built-ins; use existing clock RAF only when custom bg stopped it.
    if (themeVisible || !glassSurfaceActive || reduceMotion || document.hidden || glassPageAway) { glassClockTs = -1; return; }
    if (glassClockTs < 0) { glassClockTs = ts; return; }
    if (ts - glassClockTs < THEME_FPS_MS) return;
    drawGlassRain((ts - glassClockTs) / 1000); glassClockTs = ts;
  }
  function setBackgroundEffect(value) {
    backgroundEffect = EFFECTS.indexOf(value) !== -1 ? value : 'none';
    if (backgroundEffect === 'glass') { randomizeGlassStreaks(); glassDrops = []; }
    document.documentElement.dataset.bgEffect = backgroundEffect;
    treatment.hidden = backgroundEffect === 'none';
    effectPills.forEach(function (p) { p.setAttribute('aria-pressed', String(p.dataset.effect === backgroundEffect)); });
    try { localStorage.setItem('lockin.backgroundEffect', backgroundEffect); } catch (e) { /* preference only */ }
    syncGlassRain();
    if (backgroundEffect !== 'glass') releaseCrispRainLayer();
    if (themeVisible && !document.hidden && !glassPageAway) drawTheme(0);
  }
  function initAppearance() {
    let color = '#ffffff', effect = 'none';
    try {
      const raw = localStorage.getItem('lockin.fontColor');
      color = validFontColor(raw) ? raw : (Object.prototype.hasOwnProperty.call(LEGACY_FONT_COLORS, raw) ? LEGACY_FONT_COLORS[raw] : '#ffffff');
      effect = localStorage.getItem('lockin.backgroundEffect');
    } catch (e) { /* defaults */ }
    setFontColor(color); setBackgroundEffect(effect);
    const picker = document.getElementById('font-color');
    picker.addEventListener('input', function () { setFontColor(picker.value); });
    picker.addEventListener('change', function () { setFontColor(picker.value); });
    document.getElementById('font-color-reset').addEventListener('click', function () { setFontColor('#ffffff'); });
    effectPills.forEach(function (p) { p.addEventListener('click', function () { setBackgroundEffect(p.dataset.effect); }); });
    window.addEventListener('pagehide', function () { glassPageAway = true; glassClockTs = -1; stopThemeLoop(); releaseCrispRainLayer(); releaseGlassSource(); });
    window.addEventListener('pageshow', function () { glassPageAway = false; if (themeVisible && !document.hidden) { drawTheme(0); startThemeLoop(); } syncGlassRain(); });
    // Media readiness also matters when reduced motion has no rendering loop.
    // Capture only existing scene elements; no media/import-core changes.
    const onGlassMediaReady = function (event) {
      const media = event.target;
      if (media !== imgEl && media !== videoEl && media !== posterEl && videoEls.indexOf(media) === -1) return;
      glassRejectedSources.delete(media); glassSourceTs = -Infinity;
      if (glassSurfaceActive && (reduceMotion || !themeVisible)) drawGlassRain(0);
    };
    document.addEventListener('load', onGlassMediaReady, true);
    document.addEventListener('loadeddata', onGlassMediaReady, true);
    let font = 'default';
    try {
      const raw = localStorage.getItem(STORE_FONT);
      if (raw && FONTS.indexOf(raw) !== -1) font = raw;
    } catch (e) { /* 静默 */ }
    setFont(font);

    let style = 'flip';
    try {
      const raw = localStorage.getItem(STORE_STYLE);
      if (raw && STYLES.indexOf(raw) !== -1) style = raw;
    } catch (e) { /* 静默 */ }
    setStyle(style);

    fontPills.forEach(function (p) {
      p.addEventListener('click', function () { setFont(p.dataset.font); });
    });
    stylePills.forEach(function (p) {
      p.addEventListener('click', function () { setStyle(p.dataset.style); });
    });
  }

  function initSettings() {
    let mask = 45;
    try {
      const raw = parseInt(localStorage.getItem(STORE_MASK), 10);
      if (!isNaN(raw)) mask = Math.min(75, Math.max(20, raw));
    } catch (e) { /* 静默 */ }
    maskRange.value = String(mask);
    setMask(mask);

    let ken = true;
    try {
      const raw = localStorage.getItem(STORE_KEN);
      if (raw === '0') ken = false;
    } catch (e) { /* 静默 */ }
    kenToggle.checked = ken;
  }

  /* ============ 事件绑定 ============ */
  function bindEvents() {
    // 空白/时钟点击仅揭示控制，绝不改变计时。真实按钮的首个触摸 click 原样通过。
    document.addEventListener('click', function (e) {
      const t = e.target;
      if (t && t.closest && t.closest('#settings-btn, #settings-panel, #layout-tools')) return;
      // 布局拖拽产生的合成 click 不关闭设置；真正的面板外点击先关设置再处理编辑态。
      if (Date.now() < suppressLayoutClickUntil && clockGroup.contains(t)) return;
      if (settingsOpen) { closeSettings(); return; }
      if (layoutEditing) {
        if (lastPointerType === 'touch' || focusKeyboard) revealFocusControls(true);
        return;
      }
      if (t && t.closest && t.closest('#controls')) return;
      // 鼠标 / 手写笔只按靠近显示；远处空白点击不唤出。触屏仍用轻点揭示。
      if ((lastPointerType === 'mouse' || lastPointerType === 'pen') && !pointerNear) return;
      revealFocusControls(true);
    });

    bindFocusControls();

    // 设置面板
    settingsBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (settingsOpen) closeSettings();
      else openSettings();
    });
    settingsPanel.addEventListener('click', function (e) { e.stopPropagation(); });

    fileInput.addEventListener('change', function () {
      const files = Array.from(fileInput.files || []);
      if (files.length && window.LockInLibrary) window.LockInLibrary.importFiles(files, 'background');
      try { fileInput.value = ''; } catch (e) { /* 静默 */ }
    });

    kenToggle.addEventListener('change', function () {
      const on = kenToggle.checked;
      if (hasImage) imgEl.classList.toggle('kenburns', on && !reduceMotion);
      try { localStorage.setItem(STORE_KEN, on ? '1' : '0'); } catch (e) { /* 静默 */ }
    });

    maskRange.addEventListener('input', function () {
      const v = Math.min(75, Math.max(20, parseInt(maskRange.value, 10) || 45));
      setMask(v);
      try { localStorage.setItem(STORE_MASK, String(v)); } catch (e) { /* 静默 */ }
    });

    resetBtn.addEventListener('click', function () {
      if (window.LockInLibrary) window.LockInLibrary.resetBackground();
      else resetBackground();
    });

    function leavePage() {
      const now = Date.now();
      // 若离开事件本身在设备长睡眠后才补送，也先保留旧检查点而非覆盖它。
      if (!backgroundAt) {
        if (state === 'focus' && checkpointAt && now - checkpointAt >= RECOVERY_GAP_MS) beginRecovery(checkpointAt, now);
        else persistSession(now);
        backgroundAt = now;
        recordsContext = recordsUnknownContext();
      }
      pointerNear = false;
      releaseWakeLock();
    }
    function returnToPage() {
      const now = Date.now();
      const from = backgroundAt || checkpointAt;
      backgroundAt = 0;
      if (state === 'focus' && from && now - from >= RECOVERY_GAP_MS) beginRecovery(from, now);
      else if (state !== 'clock') persistSession(now);
      recordsContextBoundary();
      if (state === 'focus') requestWakeLock();
      render(now);
    }
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) leavePage();
      else returnToPage();
    });
    window.addEventListener('pagehide', leavePage);
    window.addEventListener('pageshow', function (event) { if (event.persisted || backgroundAt) { returnToPage(); kickClock(); } });
    setInterval(checkpointFocus, CHECKPOINT_MS);

    // 主题画布：document.hidden 停画，可见恢复（重启循环并重新对时，避免堆积/加速）
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { stopThemeLoop(); releaseCrispRainLayer(); }
      else if (themeVisible) { drawTheme(0); startThemeLoop(); }
      syncGlassRain();
    });

    // 主时钟循环：可见时补渲染一帧（后台冻结恢复后时间立即准确）
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) kickClock();
    });

    // 系统减弱动态偏好变化时同步
    const onMotionChange = function () {
      reduceMotion = mq.matches;
      if (hasImage) imgEl.classList.toggle('kenburns', kenToggle.checked && !reduceMotion);
      // v0.7.1：进入 reduce-motion 时星轨补一帧静态弧，保证「静态单帧」构图完整
      if (reduceMotion && themeState && themeState.trailCanvas && !themeState.staticFrame) {
        makeStaticStarTrail(themeState);
      }
      if (reduceMotion) { stopThemeLoop(); drawTheme(0); }
      else startThemeLoop();
      syncVideoLayer(); // v0.6：减弱动态只显海报不播放，偏好变化时重建视频层
      drawTheme(0);
      syncGlassRain();
    };
    if (mq.addEventListener) mq.addEventListener('change', onMotionChange);
    else if (mq.addListener) mq.addListener(onMotionChange);
  }

  /* ============ PWA ============ */
  // file:// 下静态 manifest 会被 CORS 拦截并报错，因此只在 http(s) 环境注入 manifest 引用。
  function injectManifest() {
    try {
      if (location.protocol !== 'http:' && location.protocol !== 'https:') return;
      const tpl = document.getElementById('manifest-template');
      if (tpl && tpl.content) document.head.appendChild(tpl.content.cloneNode(true));
    } catch (e) { /* 静默 */ }
  }

  /* ============ Service Worker 注册 ============ */
  // 仅在 https 或 localhost 下注册；file:// 下跳过，避免无谓报错。
  function registerServiceWorker() {
    try {
      const host = location.hostname;
      const okProtocol = location.protocol === 'https:' || host === 'localhost' || host === '127.0.0.1';
      if (!okProtocol || !('serviceWorker' in navigator)) return;
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('./sw.js').catch(function () { /* 静默 */ });
      });
    } catch (e) { /* 静默 */ }
  }

  // 生产集成 API：仅背景与空闲目标，不暴露计时操作，不唤出专注控制。
  window.LockInApp = Object.freeze({
    getBackground: function () { return backgroundRef ? { kind: 'asset', id: backgroundRef } : { kind: 'builtin', theme: currentTheme }; },
    setBackground: function (asset) {
      if (!asset || !asset.blob || ['image', 'video'].indexOf(asset.kind) === -1) return false;
      if (!applyBackground(asset.blob, asset.kind)) return false;
      backgroundRef = asset.id;
      recordsContextBoundary();
      return true;
    },
    setBuiltin: function (name) {
      if (THEMES.indexOf(name) === -1) return false;
      resetBackground();
      setTheme(name);
      return true;
    },
    clearBackground: resetBackground,
    getFocus: function () { return { state: state, goal: goalMinutes, recovery: !!recovery, editing: layoutEditing }; },
    setIdleGoal: function (minutes) {
      if (state !== 'clock' || recovery || layoutEditing || !validGoal(minutes)) return false;
      goalMinutes = minutes;
      customGoalOpen = false;
      customError.textContent = '';
      customMinutes.removeAttribute('aria-invalid');
      try { localStorage.setItem(STORE_GOAL, String(minutes)); } catch (e) { /* 本页可用 */ }
      syncFocusUI(); // 不调用 revealFocusControls，不扩展热区或重置倒计时
      return true;
    },
    readLegacyBackground: async function () {
      let record, readError = null;
      try { record = await idbGet(); } catch (e) { readError = e; /* 有安全 fallback 时仍可恢复 */ }
      if (record && record.blob && ['image', 'video'].indexOf(record.type) !== -1) return { blob: record.blob, kind: record.type };
      if (record) readError = new Error('旧背景记录格式损坏');
      try {
        const saved = JSON.parse(localStorage.getItem(STORE_BG) || 'null');
        if (saved) {
          if (typeof saved.dataUrl !== 'string' || saved.dataUrl.length >= 5 * 1024 * 1024) throw new Error('旧图片兜底格式或大小无效');
          const match = /^data:(image\/(?:png|jpeg|gif|webp|avif|bmp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(saved.dataUrl);
          if (!match) throw new Error('旧图片兜底格式不受支持');
          const binary = atob(match[2]);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
          return { blob: new Blob([bytes], { type: match[1] }), kind: 'image' };
        }
      } catch (e) { readError = readError || e; /* 损坏的旧数据不执行、不删除 */ }
      if (readError) throw readError; // 不能把读取失败误记为「没有旧数据 / 已完成迁移」
      return null;
    }
  });

  window.addEventListener('pagehide', function (event) {
    if (event.persisted || !bgUrl) return; // bfcache 返回仍使用当前 source
    imgEl.removeAttribute('src');
    try { videoEl.pause(); videoEl.removeAttribute('src'); videoEl.load(); } catch (e) { /* 离页尽力释放 */ }
    URL.revokeObjectURL(bgUrl); bgUrl = null;
  });

  /* ============ 测试钩子（仅供自动化测试，不属于功能） ============ */
  window.__lockinTest = {
    getFocusState: function () {
      return {
        state: state, elapsedMs: elapsedFocus(Date.now()), goalMinutes: goalMinutes,
        goalReached: goalReached, controlsVisible: controlsVisible,
        layoutEditing: layoutEditing, recoveryPending: !!recovery
      };
    },
    revealFocusControls: function () { revealFocusControls(true); },
    tickFocusForTest: function () { render(Date.now()); },
    getAppearanceState: function () { return { effect: backgroundEffect, color: document.documentElement.dataset.fontColor, rain: glassActive, surfaceActive: glassSurfaceActive, runnerLimit: glassRunnerLimit(), adhered: glassDrops.filter(function (d) { return d.alive && !d.speed; }).length, drops: glassDrops.length, width: glassW, height: glassH, dpr: glassDpr, paused: document.hidden || glassPageAway || reduceMotion, clearPatches: 0, staticStreaks: backgroundEffect === 'glass' ? glassCleanStreaks.length : 0, patternEpoch: glassPatternEpoch, washChannels: glassWashChannels, maskUpdates: glassMaskUpdates, movingY: glassDrops.filter(function (d) { return d.alive && d.speed; }).map(function (d) { return d.y; }) }; },
    getGlassWaterState: function () { return { age: glassWaterAge, merges: glassMergeCount, growthArea: glassGrowthArea, depins: glassDepins, mergeChecks: glassMergeChecks, lastMerge: glassLastMerge && Object.assign({}, glassLastMerge), maxRadius: GLASS_MAX_RADIUS, runnerLimit: glassRunnerLimit(), nextDepin: glassNextDepin, beads: glassDrops.map(function (d) { return { x: d.x, y: d.y, r: d.r, alive: d.alive, adhered: !d.speed, opacity: d.opacity, velocity: d.velocity, trailId: d.trailId }; }), trails: glassTrails.map(function (t) { return Object.assign({}, t); }) }; },
    getGlassSamplingState: function () { return { supported: glassLensSupported, ready: glassSourceReady, route: glassSourceRoute, sourceWidth: glassSource ? glassSource.width : 0, sourceHeight: glassSource ? glassSource.height : 0, sourceUpdates: glassSourceUpdates, lensDraws: glassLensDraws, paints: glassPaints, errors: glassSampleErrors, allocations: glassSourceAllocations, condensationSpots: glassCondensation.length }; },
    setHour: function (h) { testHour = (typeof h === 'number' ? h : null); drawTheme(0); },
    setCycle: function (on) { cycleOn = !!on; rebuildTheme(); drawTheme(0); },
    setWeatherKind: function (kind) { forcedWeather = kind || null; rebuildTheme(); drawTheme(0); },
    getWeatherKind: function () { return activeWeatherKind(); },
    getWeatherState: function () {
      return weatherState ? {
        kind: weatherState.kind,
        drops: weatherState.drops.length,
        flakes: weatherState.flakes.length,
        clouds: weatherState.clouds.length,
        visible: currentTheme === 'rain'
      } : null;
    },
    getNight: function () { return skyAnchor(themeHour()).night; },
    setVideoBg: function (on) { setVideoBg(!!on); },
    getVideoBgState: function () {
      const v = videoEls[videoActiveIdx];
      return {
        on: videoBgOn,
        theme: currentTheme,
        videoReady: !!(videoLayerActive && videoCanPlay && v && v.readyState >= 3),
        videoActive: videoLayerActive,
        videoFailed: videoFailed,
        posterReady: !!(landscapePosters[currentTheme] && landscapePosters[currentTheme].ready),
        renderer: LANDSCAPES[currentTheme] ? 'landscape' : currentTheme,
        videoSrc: VIDEO_SRC[currentTheme] || null,
        posterSrc: VIDEO_POSTER[currentTheme] || null
      };
    },
    // v0.7.1 星轨 / 壁纸雨夜测试钩子
    getStarTrailState: function () {
      if (currentTheme !== 'stars' || !themeState || !themeState.trailCanvas) return null;
      const s = themeState;
      const ax = s.anchor.x;
      const ay = s.anchor.y;
      return {
        stars: s.stars.length,
        brightStars: s.stars.filter(function (st) { return st.bright; }).length,
        starLevels: s.stars.reduce(function (out, st) { out[st.level]++; return out; }, [0, 0, 0]),
        seedArcMinDeg: Math.min.apply(null, s.stars.map(function (st) { return st.seedArc * 180 / Math.PI; })),
        seedArcMaxDeg: Math.max.apply(null, s.stars.map(function (st) { return st.seedArc * 180 / Math.PI; })),
        trailArcTotal: s.trailArcTotal,               // 累计弧线总度数
        lastSegmentAlpha: s.lastSegAlpha,             // 最近一段弧的 alpha
        anchor: { x: ax, y: ay },
        viewW: themeW,
        viewH: themeH,
        omegaDegPerMin: s.omega * 180 / Math.PI * 60, // 统一角速度（度/分）
        staticFrame: s.staticFrame,
        radii: s.stars.map(function (st) { return st.R; }),
        positions: s.stars.map(function (st) {
          return [ax + st.R * Math.cos(st.angle), ay + st.R * Math.sin(st.angle)];
        }),
        meteorActive: s.meteors ? s.meteors.length > 0 : !!s.meteor,
        meteorCount: s.meteors ? s.meteors.length : (s.meteor ? 1 : 0),
        meteorInitialDelay: [METEOR_INITIAL_MIN, METEOR_INITIAL_MAX],
        meteorInterval: [METEOR_INTERVAL_MIN, METEOR_INTERVAL_MAX],
        meteorSpeedScale: METEOR_SPEED_SCALE,
        meteorBrightnessScale: METEOR_BRIGHTNESS_SCALE,
        meteorSpawnCount: s.meteorSpawnCount,
        meteorDuration: [METEOR_DURATION_MIN, METEOR_DURATION_MAX],
        meteorTrailLength: METEOR_TRAIL_LENGTH,
        nextMeteor: s.nextMeteor,
        vis: starTrailVis()
      };
    },
    triggerStarMeteor: function () {
      if (currentTheme !== 'stars' || !themeState || !themeState.trailCanvas) return false;
      themeState.meteors = [createStarMeteor()];
      themeState.meteors[0].dur = 5.5;
      themeState.meteor = themeState.meteors[0];
      themeState.nextMeteor = 60;
      return true;
    },
    getRainState: function () {
      if (currentTheme !== 'rain' || !themeState || !themeState.drops) return null;
      const s = themeState;
      let amin = 1, amax = 0, wmin = Infinity, wmax = 0, lmin = Infinity, lmax = 0;
      for (let i = 0; i < s.drops.length; i++) {
        const d = s.drops[i];
        if (d.alpha < amin) amin = d.alpha;
        if (d.alpha > amax) amax = d.alpha;
        if (d.wind < wmin) wmin = d.wind;
        if (d.wind > wmax) wmax = d.wind;
        if (d.len < lmin) lmin = d.len;
        if (d.len > lmax) lmax = d.len;
      }
      const wp = rainWallpaper || { ready: false, w: 0, h: 0 };
      const rect = s.wpRect || { dx: 0, dy: 0, dw: 0, dh: 0 };
      const d0 = s.drops[0] || { x: 0, y: 0 };
      return {
        drops: s.drops.length,
        alphaMin: amin,
        alphaMax: amax,
        windMin: wmin,
        windMax: wmax,
        lenMin: lmin,
        lenMax: lmax,
        droplets: s.droplets.length,
        dropletAges: s.droplets.map(function (d) { return d.life; }),
        nextDrop: s.nextDrop,
        dim: s.dim || 0,
        fade: s.dropFade,
        drop0x: d0.x,
        drop0y: d0.y,
        wallpaperReady: !!wp.ready,
        imgW: wp.w,
        imgH: wp.h,
        drawX: rect.dx,
        drawY: rect.dy,
        drawW: rect.dw,
        drawH: rect.dh,
        viewW: themeW,
        viewH: themeH,
        // v0.7.1 氛围上限（filter 生效断言用）
        filterApplied: !!wp.filterApplied,
        filterCss: RAIN_FILTER,
        satRatio: wp.filterProbe ? wp.filterProbe.satRatio : 1,
        lumRatio: wp.filterProbe ? wp.filterProbe.lumRatio : 1
      };
    },
    spawnRainDroplet: function () {
      if (backgroundEffect === 'glass' || currentTheme !== 'rain' || !themeState || !themeState.droplets) return false;
      if (themeState.droplets.length >= 2) return false;
      themeState.droplets.push(makeRainDroplet());
      return true;
    }
  };

  /* ============ 初始化 ============ */
  function init() {
    buildClock();
    initSettings();
    initAppearance();
    initLayout();
    initRhythm();
    initVideoBg();
    bindEvents();
    restoreSession();
    lastDayKey = todayKey();
    render(Date.now());
    loopRaf = requestAnimationFrame(loop);
    // 旧背景读取与迁移统一由 library.js 管理，避免迟到恢复覆盖用户新选择。
    initTheme();
    const stored = loadTodayMs();
    if (stored > 0 && state === 'clock') showTodayTotal(stored);
    injectManifest();
    registerServiceWorker();
  }

  init();
})();
