/* LockIn v60: read-only achievement facts and scene access; transactional designs.
 * One reusable scratch canvas <=2400x1500; native encoders retain ownership until callback. */
(function () {
  'use strict';
  const root = document.getElementById('achievement-root'), engine = window.LockInAchievements, app = window.LockInApp, fonts = window.LockInStudioFonts;
  if (!root || !engine || !app) return;
  const W = 2400, H = 1500, MAX_BG = 2 * 1024 * 1024, MAX_DB = 50 * 1024 * 1024;
  const PRESETS = [
    ['slate', '石墨', '#121e2b', '#334759'], ['moss', '苔青', '#152725', '#405c50'],
    ['clay', '暮陶', '#30232b', '#79574c'], ['ink', '墨蓝', '#101d36', '#3a527b'],
    ['mist', '雾紫', '#25243b', '#645f7c'], ['sand', '沙影', '#302e29', '#726a50']
  ];
  const SERIES = { daily: '日常', milestones: '里程碑', totals: '累计时光', days: '专注日', light: '时光', scenes: '场景', calendar: '日历', holidays: '节日', seasons: '四季', surprises: '小发现' };
  const clone = v => JSON.parse(JSON.stringify(v)), designs = new Map(), warnings = new Map(), pendingAwards = new Map(), urls = new Set(), corruptIds = new Set();
  const unpersisted = new Set(), decodes = new Set(), warehouseCards = new Map();
  let awards = [], catalog = [], dbPromise, storageQueue = Promise.resolve(), renderQueue = Promise.resolve(), eventQueue = Promise.resolve();
  let opened = false, mode = 'gallery', selectedId = null, previousFocus = null, inertState = [], away = false, epoch = 0, sourceEpoch = 0;
  let editTimer = 0, editPatch = {}, editId = null, writing = 0, exporting = false, exportEpoch = 0, nativeOwner = null, dbError = null;
  // A single ephemeral settlement snapshot, shared by all awards from that settlement.
  let receipt = null, galleryPage = 0, gallerySeries = '', galleryEpoch = 0;
  // Presentation policy is ephemeral UI state, never a grant/severity/seen database.
  const MAJOR = ['anniversary', 'light-all', 'total-200h', 'total-100h', 'total-50h', 'total-25h', 'days-100', 'days-60', 'days-30'];
  const notifiedLevels = new Map(), batches = new Map(), domPaints = new WeakMap();
  let batchSequence = 0, cornerEpoch = 0, momentRequest = 0, interactionEpoch = 0, autoBusy = false, autoRetry = false, autoHold = false;
  let cornerState = null, cornerJob = Promise.resolve(), presentationJob = Promise.resolve(), activationHeld = false;
  const home = root.parentNode, homeNext = root.nextSibling;
  let componentMode = 'standalone', warehouseHost = null, mountEpoch = 0, galleryLimit = 12, galleryPosition = 0, galleryAnchorOffset = null, aboutOnly = false;
  const embedded = () => componentMode === 'embedded';
  const warehouseLive = host => !!host && window.LockInStudio?.isCollectionHost(host);
  const scrollHost = () => embedded() ? warehouseHost?.closest('[data-view="collection"]') : root;
  const scratch = document.createElement('canvas'); scratch.dataset.achievementBuffer = 'scratch'; scratch.width = W; scratch.height = H;
  let ctx; try { ctx = scratch.getContext('2d'); } catch (_) { ctx = null; }
  const filterAvailable = !!ctx && 'filter' in ctx;
  // Only developer-owned static markup uses innerHTML. Engine/user strings use textContent/value.
  root.innerHTML = `<div class="achievement-shell">
    <header class="achievement-header"><button type="button" data-ac="close" aria-label="关闭成就收藏">×</button><h2 id="achievement-heading">成就收藏</h2><span id="achievement-status" role="status" aria-live="polite"></span></header>
    <p id="achievement-warning" role="status" aria-live="polite" hidden></p>
    <section id="achievement-gallery"><p class="achievement-note achievement-gallery-rules">卡片保留专注时长或达成事实；每日卡在当天累计 120 分钟时原位升级，不重复发卡。</p><label class="achievement-series-filter">系列<select id="achievement-series-filter" aria-label="筛选已获得系列"></select></label><div id="achievement-groups"></div><p id="achievement-empty" hidden>还没有卡片。</p><div class="achievement-actions"><button type="button" data-ac="gallery-prev">上一页</button><span id="achievement-page-count" role="status"></span><button type="button" data-ac="gallery-next">下一页</button><button type="button" data-ac="gallery-more" hidden>加载更多成就卡</button></div><details class="achievement-gallery-progress"><summary>系列进度</summary><div id="achievement-progress-list"></div></details><button type="button" class="achievement-discovery" data-ac="discovery-collection" aria-label="看看收藏页角落的小窗"><svg viewBox="0 0 32 32" aria-hidden="true"><path d="M7 25V8h18v17M7 18h18M16 8v17M5 25h22M11 13l2-2m6 3 2-2"/></svg><span class="achievement-discovery-label">角落的小窗</span></button></section>
    <section id="achievement-editor" hidden aria-label="定制已获得的卡片"><div class="achievement-actions"><button type="button" data-ac="back">返回收藏</button><button type="button" data-ac="download">下载 PNG</button><button type="button" data-ac="cancel-export" hidden>取消本次导出</button></div>
    <div class="achievement-editor-grid"><figure><div id="achievement-preview" class="achievement-card" role="img" aria-label="已获得卡片的设计预览"></div><figcaption id="achievement-background-note" class="achievement-note"></figcaption></figure>
    <form id="achievement-form"><fieldset><legend>卡片设计 · 修改后自动本地保存</legend><label>底图<select id="achievement-background"><option value="preset">固定预设</option><option value="focus">已冻结的专注背景</option><option value="transparent">透明</option></select></label><label>预设<select id="achievement-preset"></select></label><div class="achievement-actions"><button type="button" data-ac="next-preset">下一张预设</button><button type="button" data-ac="random-preset">重新随机一次</button></div><button type="button" data-ac="capture">明确使用此刻背景快照</button><p id="achievement-capture-note" class="achievement-note"></p><label>字体<select id="achievement-font"></select></label><label>文字颜色<input id="achievement-color" type="color" value="#f3f1eb"></label><label>排版<select id="achievement-layout"><option value="left">左侧留白</option><option value="center">居中</option><option value="low">下方落款</option></select></label><label>句子来源<select id="achievement-quotes"><option value="own">自己写（可留空）</option><option value="serious" disabled>认真句子 · 等待你的内容</option><option value="funny" disabled>整活句子 · 等待你的内容</option></select></label><label>自己的文字<textarea id="achievement-phrase" rows="3" maxlength="240"></textarea></label><p class="achievement-note">句子池暂时为空，不代填引文。标题、条件与日期不可编辑；空文字不印进 PNG。字体的罕见字可能使用系统后备字形。</p></fieldset></form></div></section>
    <section id="achievement-moment" hidden aria-label="这一刻获得的卡片"><div id="achievement-moment-card" class="achievement-card" role="img"></div></section>
    <section id="achievement-egg" hidden aria-label="发现的小插画"><button type="button" data-ac="egg-back">返回</button><div id="achievement-egg-art"></div><h3 id="achievement-egg-title"></h3><p id="achievement-egg-state" role="status"></p></section></div>`;
  root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-labelledby', 'achievement-heading'); root.tabIndex = -1;
  const $ = s => root.querySelector(s), faceHas = id => !!fonts && fonts.has(id), family = id => fonts ? fonts.family(id) : 'sans-serif';
  const ensureFont = id => fonts ? Promise.resolve(fonts.ensure([id])).then(ok => { if (!ok) throw Error('所选字体未就绪；原设计保留，请重试或选择其他字体'); }) : Promise.reject(Error('字体模块不可用，不能用替代字体导出'));
  const toast = document.createElement('aside'); toast.id = 'achievement-toast'; toast.hidden = true; toast.setAttribute('aria-label', '新获得的成就');
  toast.innerHTML = '<button type="button" class="achievement-card achievement-corner-card" data-toast="view"></button><button type="button" data-toast="later">稍后</button>'; toast.setAttribute('aria-live', 'polite'); document.body.appendChild(toast);
  const notice = document.createElement('p'); notice.id = 'achievement-notice'; notice.hidden = true; notice.setAttribute('role', 'status'); notice.setAttribute('aria-live', 'polite'); document.body.appendChild(notice);
  PRESETS.forEach(p => { const o = document.createElement('option'); o.value = p[0]; o.textContent = p[1]; $('#achievement-preset').appendChild(o); });
  if (fonts) fonts.list.forEach(f => { const o = document.createElement('option'); o.value = f.id; o.textContent = f.label; $('#achievement-font').appendChild(o); });
  function status(s) { $('#achievement-status').textContent = s; }
  function warn(key, text) { if (text) warnings.set(key, text); else warnings.delete(key); const s = [...warnings.values()].join(' '); $('#achievement-warning').textContent = s; $('#achievement-warning').hidden = !s; notice.textContent = s; notice.hidden = opened || !s; }
  function storageFailure(e) { return /quota|cap|limit/i.test(String(e && (e.name + ' ' + e.message))) ? '卡片设计本地配额不足（50MiB）；原设计未覆盖，本次修改未保存。' : '卡片设计保存失败；原设计未覆盖，本次修改未保存。重新打开收藏可重试。'; }
  function database() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      let r, done = false; const timer = setTimeout(() => fail(Error('设计库打开超时')), 5000);
      function fail(e) { if (done) return; done = true; clearTimeout(timer); reject(e); }
      try { r = indexedDB.open('lockin-achievement-designs', 1); } catch (e) { fail(e); return; }
      r.onupgradeneeded = () => { if (done) { r.transaction.abort(); return; } r.result.createObjectStore('designs', { keyPath: 'id' }); };
      r.onerror = () => fail(r.error || Error('设计库不可用')); r.onblocked = () => fail(Error('设计库被其他标签页占用'));
      r.onsuccess = () => { const db = r.result; if (done) { db.close(); return; } done = true; clearTimeout(timer); db.onversionchange = () => { db.close(); dbPromise = null; warn('storage', '设计库版本变化；请关闭其他标签页后重新打开。'); }; resolve(db); };
    }).catch(e => { dbPromise = null; throw e; }); return dbPromise;
  }
  async function transaction(mode, work) {
    const db = await database();
    return new Promise((resolve, reject) => {
      let tx, result, done = false, cause; const timer = setTimeout(() => { cause = Error('设计事务超时'); try { tx.abort(); } catch (_) {} fail(cause); }, 8000);
      function fail(e) { if (done) return; done = true; clearTimeout(timer); reject(e || cause || Error('设计事务失败')); }
      try { tx = db.transaction('designs', mode); tx.oncomplete = () => { if (!done) { done = true; clearTimeout(timer); resolve(result); } }; tx.onabort = () => fail(cause || tx.error); tx.onerror = () => {}; work(tx.objectStore('designs'), v => { result = v; }, e => { cause = e; tx.abort(); }); }
      catch (e) { if (tx) try { tx.abort(); } catch (_) {} fail(e); }
    });
  }
  function serial(work) { const p = storageQueue.then(work); storageQueue = p.catch(() => {}); return p; }
  function validBackdrop(b) {
    if (!b || b.width !== W || b.height !== H || typeof b.identity !== 'string' || b.identity.length > 12000 || !['builtin', 'custom-image', 'custom-video'].includes(b.kind) || !['earned', 'explicit'].includes(b.origin) || !Number.isFinite(b.capturedAt)) return false;
    if (typeof b.dataURL !== 'string' || b.dataURL.length > MAX_BG || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(b.dataURL)) return false;
    try { return atob(b.dataURL.split(',')[1]).startsWith('\xff\xd8\xff'); } catch (_) { return false; }
  }
  function validDesign(d) { return d && d.version === 1 && typeof d.id === 'string' && d.id && d.id.length <= 240 && PRESETS.some(p => p[0] === d.preset) && ['preset', 'focus', 'transparent'].includes(d.background) && faceHas(d.font) && /^#[0-9a-f]{6}$/i.test(d.color) && ['left', 'center', 'low'].includes(d.layout) && typeof d.phrase === 'string' && d.phrase.length <= 240 && typeof d.captureNotice === 'string' && d.captureNotice.length <= 500 && (!d.focusBackdrop || validBackdrop(d.focusBackdrop)) && (d.background !== 'focus' || validBackdrop(d.focusBackdrop)); }
  function validAward(a) { return a && typeof a.id === 'string' && a.id.length <= 240 && typeof a.definitionId === 'string' && typeof a.title === 'string' && a.title.length <= 400 && typeof a.description === 'string' && a.description.length <= 1500 && Number.isFinite(a.earnedAt) && Number.isFinite(new Date(a.earnedAt).getTime()); }
  function snapshotEngine() { const s = engine.snapshot(); awards = (Array.isArray(s.awards) ? s.awards : []).filter(validAward).map(clone); catalog = (Array.isArray(s.catalog) ? s.catalog : []).filter(d => d && typeof d.id === 'string' && typeof d.series === 'string'); warn('engine', s.error ? '成就尚未能提交：' + String(s.error) + '。只显示已确认获得的卡片。' : ''); }
  function randomPreset() { return PRESETS[Math.min(5, Math.floor(Math.max(0, Math.random()) * 6))][0]; }
  function blankDesign(a) { const r = receipt && a.sourceSessionId === receipt.id ? receipt : null; return { version: 1, id: a.id, preset: randomPreset(), background: 'preset', font: 'sans', color: '#f3f1eb', layout: 'left', phrase: '', focusBackdrop: r && r.backdrop || null, captureNotice: r ? r.notice : '获奖时的背景快照不可用；当前是固定预设，不冒充当时画面。' }; }
  async function storeDesign(candidate) {
    if (corruptIds.has(candidate.id)) throw Error('该卡原设计数据损坏，已保留原值；不能自动覆盖。可导出本页的默认预览。');
    if (!validDesign(candidate)) throw Error('无效设计；旧值保留');
    await transaction('readwrite', (store, set, abort) => { const r = store.getAll(); r.onsuccess = () => { try { const all = r.result.filter(d => !d || d.id !== candidate.id); all.push(candidate); if (new TextEncoder().encode(JSON.stringify(all)).byteLength > MAX_DB) throw Error('cap limit'); store.put(clone(candidate)); set(true); } catch (e) { abort(e); } }; });
    designs.set(candidate.id, clone(candidate)); unpersisted.delete(candidate.id); if (!unpersisted.size) { dbError = null; warn('storage', ''); } return designs.get(candidate.id);
  }
  async function ensureDesigns() { for (const a of awards) if (!designs.has(a.id)) { const d = blankDesign(a); designs.set(a.id, d); unpersisted.add(a.id); try { await storeDesign(d); } catch (e) { dbError = e; warn('storage', storageFailure(e) + ' 默认预设暂存本页，刷新可能改变。' + e.message); } } }
  function node(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function seriesOf(a) { const s = catalog.find(d => d.id === a.definitionId)?.series || '已获得'; return SERIES[s] || s; }
  function conditionText(a) { return a.description + (a.definitionId === 'daily-focus' ? '\n' + (a.level >= 2 ? '已达成 · 当日累计 120 分钟，原卡升级' : '已达成 · 当日有效专注 20 分钟') : ''); }
  function dateText(a) { const sourceDate = a.facts && [a.facts.date, a.facts.day].find(s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)); return sourceDate ? '达成日期 ' + sourceDate : (typeof a.period === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a.period) ? a.period + ' · ' : '') + '获得于 ' + new Date(a.earnedAt).toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }); }
  function releaseDOMMedia(target) {
    domPaints.set(target, null);
    target.querySelectorAll('.achievement-backdrop').forEach(img => { img.onload = img.onerror = null; img.removeAttribute('src'); img.remove(); });
  }
  function paintDOM(target, a, d, full, media = true) {
    releaseDOMMedia(target); const paint = {}; domPaints.set(target, paint);
    const p = PRESETS.find(p => p[0] === d.preset); target.replaceChildren(); target.style.background = d.background === 'transparent' ? 'transparent' : d.background === 'focus' ? '#151b26' : 'linear-gradient(135deg,' + p[2] + ',' + p[3] + ')'; target.style.color = d.color; target.style.fontFamily = full ? family(d.font) : 'sans-serif'; target.dataset.layout = d.layout;
    if (media && d.background === 'focus' && validBackdrop(d.focusBackdrop)) { const img = node('img', 'achievement-backdrop'); img.alt = ''; img.loading = 'lazy'; img.decoding = 'async'; img.onerror = () => { if (domPaints.get(target) !== paint || !target.isConnected || !img.isConnected) return; img.onload = img.onerror = null; img.removeAttribute('src'); img.remove(); target.appendChild(node('span', 'achievement-media-error', '冻结背景无法显示 · 未改用其他底图')); }; img.src = d.focusBackdrop.dataURL; target.appendChild(img); }
    const text = node('div', 'achievement-card-content'); text.appendChild(node('h3', '', a.title)); text.appendChild(node('p', 'achievement-condition', conditionText(a))); text.appendChild(node('p', 'achievement-date', dateText(a))); if (d.phrase) text.appendChild(node('p', 'achievement-own-phrase', d.phrase)); target.appendChild(text);
  }
  // UI-only bridge. Studio owns mixed ordering/cursors; Cards retains its existing
  // fact/design renderer, transactional editor and native scratch ownership.
  function warehouseEvent(type, detail = {}) { if (embedded() && warehouseHost) warehouseHost.dispatchEvent(new CustomEvent(type, { bubbles: true, detail })); }
  function warehouseFacts() { return awards.map(a => ({ id: 'award:' + a.id, awardId: a.id, kind: 'award', earnedAt: a.earnedAt })); }
  function releaseWarehouseCards() { warehouseCards.forEach(releaseDOMMedia); warehouseCards.clear(); }
  function createWarehouseCard(id) {
    const a = awards.find(a => a.id === id), d = designs.get(id);
    if (!a || !d) return null;
    const b = node('button', 'achievement-card'); b.type = 'button'; b.dataset.awardId = id; b.setAttribute('aria-label', '查看与定制：' + a.title); b.textContent = a.title + ' · 正在读取设计'; b.setAttribute('aria-busy', 'true');
    warehouseCards.set(id, b);
    // The node lives in Studio's grid, outside Cards' root delegation boundary.
    b.addEventListener('click', e => { e.stopPropagation(); if (warehouseCards.get(id) === b && warehouseLive(warehouseHost)) inspect(id); });
    ensureFont(d.font).then(() => {
      if (warehouseCards.get(id) !== b || !b.isConnected || designs.get(id) !== d || !opened || away || mode !== 'gallery') return;
      paintDOM(b, a, d, true, false); b.removeAttribute('aria-busy'); warehouseEvent('lockin-warehouse-cards-media');
    }, () => { if (warehouseCards.get(id) === b && b.isConnected) { b.textContent = a.title + ' · 设计预览不可用（字体未就绪）'; b.removeAttribute('aria-busy'); } });
    return b;
  }
  function refreshWarehouseMedia(ids) {
    if (!embedded() || !opened || away || mode !== 'gallery' || !warehouseLive(warehouseHost)) return;
    const wanted = new Set(ids);
    warehouseCards.forEach((card, id) => {
      const d = designs.get(id), img = card.querySelector('.achievement-backdrop');
      if (!wanted.has(id) || !d || d.background !== 'focus' || !validBackdrop(d.focusBackdrop)) { if (img) { img.onload = img.onerror = null; img.removeAttribute('src'); img.remove(); } return; }
      if (img || card.hasAttribute('aria-busy') || card.querySelector('.achievement-media-error')) return;
      const image = node('img', 'achievement-backdrop'); image.alt = ''; image.loading = 'lazy'; image.decoding = 'async';
      image.onerror = () => { if (!image.isConnected) return; image.remove(); card.appendChild(node('span', 'achievement-media-error', '冻结背景无法显示 · 未改用其他底图')); };
      image.src = d.focusBackdrop.dataURL; card.prepend(image);
    });
  }
  function renderGallery() {
    if (embedded()) {
      $('#achievement-groups').replaceChildren(); $('#achievement-empty').hidden = true;
      warehouseEvent('lockin-warehouse-cards-change'); return;
    }
    const gen = ++galleryEpoch, groups = $('#achievement-groups'); releaseDOMMedia(groups); groups.replaceChildren(); const grouped = new Map(), ordered = awards.slice().sort((a, b) => b.earnedAt - a.earnedAt || a.id.localeCompare(b.id));
    const filter = $('#achievement-series-filter'); filter.replaceChildren(); const all = node('option', '', '全部已获得系列'); all.value = ''; filter.appendChild(all);
    [...new Set(ordered.map(seriesOf))].forEach(s => { const o = node('option', '', s); o.value = s; filter.appendChild(o); }); if (![...filter.options].some(o => o.value === gallerySeries)) gallerySeries = ''; filter.value = gallerySeries;
    const matches = ordered.filter(a => !gallerySeries || seriesOf(a) === gallerySeries), pages = Math.max(1, Math.ceil(matches.length / 12)); galleryPage = Math.max(0, Math.min(pages - 1, galleryPage));
    const shown = Math.min(matches.length, galleryLimit);
    $('#achievement-page-count').textContent = embedded() ? '已显示 ' + shown + ' / ' + matches.length + ' 张' : (galleryPage + 1) + ' / ' + pages + ' 页 · ' + matches.length + ' 张';
    $('[data-ac="gallery-prev"]').hidden = embedded(); $('[data-ac="gallery-next"]').hidden = embedded();
    $('[data-ac="gallery-prev"]').disabled = galleryPage === 0; $('[data-ac="gallery-next"]').disabled = galleryPage >= pages - 1;
    $('[data-ac="gallery-more"]').hidden = !embedded() || shown >= matches.length;
    matches.slice(embedded() ? 0 : galleryPage * 12, embedded() ? shown : galleryPage * 12 + 12).forEach(a => { const s = seriesOf(a); if (!grouped.has(s)) grouped.set(s, []); grouped.get(s).push(a); });
    for (const [series, list] of grouped) { const section = node('details', 'achievement-series'); section.open = true; section.appendChild(node('summary', '', series + ' · ' + ordered.filter(a => seriesOf(a) === series).length)); const grid = node('div', 'achievement-grid'); list.forEach(a => { const d = designs.get(a.id); if (!d) return; const b = node('button', 'achievement-card'); b.type = 'button'; b.dataset.awardId = a.id; b.setAttribute('aria-label', '查看与定制：' + a.title); b.textContent = a.title + ' · 正在读取设计'; b.setAttribute('aria-busy', 'true'); grid.appendChild(b); if (!opened || mode !== 'gallery' || away) return; ensureFont(d.font).then(() => { if (gen !== galleryEpoch || !b.isConnected || designs.get(a.id) !== d) return; paintDOM(b, a, d, true, false); b.removeAttribute('aria-busy'); refreshGalleryMedia(); }, () => { if (gen !== galleryEpoch || !b.isConnected) return; b.textContent = a.title + ' · 设计预览不可用（字体未就绪）'; b.removeAttribute('aria-busy'); }); }); section.appendChild(grid); groups.appendChild(section); }
    $('#achievement-empty').hidden = awards.length > 0 || embedded() && !!window.LockInStudio?.getItems().some(item => item.kind === 'focus'); const progress = $('#achievement-progress-list'); progress.replaceChildren(); const normal = catalog.filter(d => !d.hidden); [...new Set(normal.map(d => d.series))].forEach(s => { const defs = normal.filter(d => d.series === s); progress.appendChild(node('p', '', (SERIES[s] || s) + ' · ' + defs.filter(d => awards.some(a => a.definitionId === d.id)).length + ' / ' + defs.length)); });
  }
  function refreshGalleryMedia() {
    if (embedded()) { warehouseEvent('lockin-warehouse-cards-media'); return; }
    if (!opened || away || mode !== 'gallery' || embedded() && !warehouseLive(warehouseHost)) return;
    const host = scrollHost(), box = host?.getBoundingClientRect(), cards = [...$('#achievement-groups').querySelectorAll('[data-award-id]')];
    const near = cards.filter(card => { if (card.closest('details:not([open])')) return false; const r = card.getBoundingClientRect(); return !box?.height || !r.height || r.bottom >= box.top - 240 && r.top <= box.bottom + 240; }).slice(0, 18);
    cards.forEach(card => {
      const d = designs.get(card.dataset.awardId), img = card.querySelector('.achievement-backdrop');
      if (!near.includes(card) || !d || d.background !== 'focus' || !validBackdrop(d.focusBackdrop)) { if (img) { img.onload = img.onerror = null; img.removeAttribute('src'); img.remove(); } return; }
      if (img || card.hasAttribute('aria-busy') || card.querySelector('.achievement-media-error')) return;
      const image = node('img', 'achievement-backdrop'); image.alt = ''; image.loading = 'lazy'; image.decoding = 'async';
      image.onerror = () => { if (!image.isConnected) return; image.remove(); card.appendChild(node('span', 'achievement-media-error', '冻结背景无法显示 · 未改用其他底图')); };
      image.src = d.focusBackdrop.dataURL; card.prepend(image);
    });
  }
  function selected() { return awards.find(a => a.id === selectedId); }
  function busy() { $('#achievement-form fieldset').disabled = writing > 0 || exporting; $('[data-ac="download"]').disabled = exporting || writing > 0; $('[data-ac="cancel-export"]').hidden = !exporting; }
  function syncEditor() { const a = selected(), d = designs.get(selectedId); if (!a || !d) return; for (const key of ['background', 'preset', 'font', 'color', 'layout', 'phrase']) $('#achievement-' + key).value = d[key]; $('#achievement-background option[value="focus"]').disabled = !validBackdrop(d.focusBackdrop); $('#achievement-capture-note').textContent = validBackdrop(d.focusBackdrop) ? d.focusBackdrop.origin === 'earned' ? '已冻结获奖来源会话的背景；后续换景不会改变。' : '已冻结你明确选择的此刻背景，不声称是获奖时画面。' : d.captureNotice; $('#achievement-background-note').textContent = d.background === 'focus' ? '静态背景快照 · 非整页截图；CSS 玻璃 / 光晕不保证逐像素一致。' : d.background === 'transparent' ? '透明底图 · PNG 保留透明区域' : '固定预设 · ' + PRESETS.find(p => p[0] === d.preset)[1] + '（不是获奖场景截图）'; busy(); }
  async function preview() { const a = selected(), d = designs.get(selectedId), gen = epoch; if (!a || !d || !opened || mode !== 'editor') return; $('#achievement-preview').hidden = true; try { await ensureFont(d.font); if (!opened || away || gen !== epoch || mode !== 'editor' || designs.get(a.id) !== d) return; paintDOM($('#achievement-preview'), a, d, true); $('#achievement-preview').hidden = false; warn('font', ''); } catch (e) { if (gen === epoch && opened) warn('font', e.message); } }
  function cancelDecodes() { [...decodes].forEach(cancel => cancel()); }
  function releaseMedia() { releaseWarehouseCards(); cancelDecodes(); ++galleryEpoch; releaseDOMMedia(root); root.querySelectorAll('.achievement-card').forEach(releaseDOMMedia); }
  function switchMode(next) { releaseMedia(); mode = next; ++epoch; ++sourceEpoch; cancelExport(false); for (const n of ['gallery', 'editor', 'egg', 'moment']) $('#achievement-' + n).hidden = next !== n; root.dataset.page = next; if (embedded() && warehouseHost) warehouseHost.dispatchEvent(new CustomEvent('lockin-warehouse-cards-view', { bubbles: true, detail: { page: next, awardId: selectedId } })); }
  async function inspect(id) { if (!opened || !awards.some(a => a.id === id)) return false; const gen = epoch; galleryPosition = scrollHost()?.scrollTop || 0; const card = embedded() ? warehouseCards.get(id) : [...root.querySelectorAll('[data-award-id]')].find(b => b.dataset.awardId === id), box = scrollHost()?.getBoundingClientRect(); galleryAnchorOffset = card?.getBoundingClientRect().height > 0 && box ? card.getBoundingClientRect().top - box.top : null; await flushEdits(); if (!opened || gen !== epoch || embedded() && !warehouseLive(warehouseHost)) return false; selectedId = id; switchMode('editor'); syncEditor(); if (embedded()) { const scroller = scrollHost(); if (scroller) scroller.scrollTop = 0; $('[data-ac="back"]').focus({ preventScroll: true }); } await preview(); return true; }
  async function backToGallery() { const gen = epoch; await flushEdits(); if (!opened || gen !== epoch) return false; switchMode('gallery'); renderGallery(); if (embedded()) return true; const scroller = scrollHost(); if (scroller) scroller.scrollTop = galleryPosition; const target = [...root.querySelectorAll('[data-award-id]')].find(b => b.dataset.awardId === selectedId) || $('#achievement-series-filter'); if (scroller && galleryAnchorOffset !== null && target.dataset.awardId && target.getBoundingClientRect().height > 0) scroller.scrollTop += target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - galleryAnchorOffset; target.focus({ preventScroll: true }); refreshGalleryMedia(); return true; }
  function otherModal() { return ['studio-root', 'records-root'].some(id => { const e = document.getElementById(id); return e && !e.hidden && !(embedded() && id === 'studio-root' && e.contains(root)); }) || [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].some(e => e !== root && !(embedded() && e.id === 'studio-root' && e.contains(root)) && !e.hidden && getComputedStyle(e).display !== 'none'); }
  function guard(about) { const f = app.getFocus(), settings = document.getElementById('settings-panel'); return !(f.state === 'focus' || f.recovery || f.editing || otherModal() || !about && settings?.classList.contains('open')); }
  function setInert() { if (inertState.length) return; for (const id of ['app', 'studio-nav', 'today-total']) { const e = document.getElementById(id); if (e) { inertState.push([e, e.hasAttribute('inert')]); e.setAttribute('inert', ''); } } }
  function restoreInert() { inertState.forEach(([e, had]) => { if (!had) e.removeAttribute('inert'); }); inertState = []; }
  function restorable(e) { if (!e || !e.isConnected || e.disabled || e.closest('[hidden],[inert]')) return false; for (let p = e.parentElement; p; p = p.parentElement) if (p.tagName === 'DETAILS' && !p.open && !p.querySelector('summary')?.contains(e)) return false; const s = getComputedStyle(e); return s.display !== 'none' && s.visibility !== 'hidden'; }
  async function openStandalone(options = {}) { if (!guard(options.about)) { notice.textContent = '请先暂停专注、处理恢复 / 布局调整，并关闭其他面板，再打开成就收藏。'; notice.hidden = false; return false; } await ready; if (!guard(options.about) || away) return false; if (opened) return true; await serial(async () => { if (dbError && unpersisted.size) { for (const id of [...unpersisted]) try { await storeDesign(designs.get(id)); } catch (e) { dbError = e; warn('storage', storageFailure(e) + ' ' + e.message); } } }); if (!guard(options.about) || away) return false; previousFocus = document.activeElement; componentMode = 'standalone'; aboutOnly = !!options.about; root.dataset.presentation = aboutOnly ? 'illustration' : 'standalone'; $('#achievement-heading').textContent = '成就收藏'; $('[data-ac="close"]').setAttribute('aria-label', '关闭成就收藏'); root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); $('[data-ac="close"]').hidden = false; $('#achievement-heading').hidden = false; opened = true; root.hidden = false; document.body.classList.add('achievement-open'); setInert(); if (options.about) hideCorner(); else dismissSeenPending(); notice.hidden = true; switchMode(options.about ? 'egg' : 'gallery'); if (!options.about) renderGallery(); root.focus({ preventScroll: true }); return true; }
  function closeStandalone() { if (!opened) { ++momentRequest; return false; } const wasMoment = mode === 'moment'; if (wasMoment) autoHold = true; ++momentRequest; flushEdits(); opened = false; ++epoch; ++sourceEpoch; cancelExport(false); root.hidden = true; releaseMedia(); document.body.classList.remove('achievement-open'); restoreInert(); releaseURLs(); notice.hidden = !warnings.size; const e = restorable(previousFocus) ? previousFocus : document.getElementById('achievements-open') || document.querySelector('#studio-nav [data-studio-open="collection"]'); if (restorable(e)) e.focus({ preventScroll: true }); if (wasMoment) maybeToast(); return true; }
  async function open() {
    const studio = window.LockInStudio;
    if (!studio) return openStandalone();
    if (!await studio.open('collection')) return false;
    return studio.selectCollectionFilter('achievements');
  }
  async function mountWarehouse(host) {
    if (!warehouseLive(host)) return false;
    if (embedded() && opened && warehouseHost === host && root.parentNode === host) return true;
    const token = ++mountEpoch;
    await ready;
    if (token !== mountEpoch || away || !warehouseLive(host)) return false;
    await serial(async () => { if (dbError && unpersisted.size) for (const id of [...unpersisted]) try { await storeDesign(designs.get(id)); } catch (e) { dbError = e; warn('storage', storageFailure(e)); } });
    if (token !== mountEpoch || away || !warehouseLive(host)) return false;
    if (opened && !embedded()) closeStandalone();
    componentMode = 'embedded'; warehouseHost = host; aboutOnly = false;
    root.dataset.presentation = 'embedded'; $('#achievement-heading').textContent = '成就收藏'; $('[data-ac="close"]').setAttribute('aria-label', '关闭成就收藏'); root.setAttribute('role', 'region'); root.removeAttribute('aria-modal');
    $('[data-ac="close"]').hidden = true; $('#achievement-heading').hidden = true;
    host.appendChild(root); opened = true; root.hidden = false;
    dismissSeenPending(); notice.hidden = true;
    switchMode('gallery'); renderGallery();
    scrollHost()?.addEventListener('scroll', refreshGalleryMedia, { passive: true }); window.addEventListener('resize', refreshGalleryMedia);
    return true;
  }
  function unmountWarehouse() {
    ++mountEpoch;
    if (!embedded()) return false;
    flushEdits(); opened = false; ++epoch; ++sourceEpoch; cancelExport(false); releaseMedia(); releaseURLs(); root.hidden = true;
    scrollHost()?.removeEventListener('scroll', refreshGalleryMedia); window.removeEventListener('resize', refreshGalleryMedia);
    if (homeNext?.parentNode === home) home.insertBefore(root, homeNext); else home.appendChild(root);
    warehouseHost = null; componentMode = 'standalone'; notice.hidden = !warnings.size;
    return true;
  }
  function close() { return embedded() ? window.LockInStudio.close() : closeStandalone(); }
  function queuePatch(patch, id = selectedId) { if (!id || !designs.has(id)) return Promise.resolve(false); if (Object.prototype.hasOwnProperty.call(patch, 'background') || Object.prototype.hasOwnProperty.call(patch, 'preset')) ++sourceEpoch; ++writing; busy(); return serial(async () => { const candidate = Object.assign(clone(designs.get(id)), patch); try { await ensureFont(candidate.font); await storeDesign(candidate); status('设计已自动保存'); if (opened && id === selectedId && mode === 'editor') { syncEditor(); await preview(); } return true; } catch (e) { dbError = e; warn('storage', storageFailure(e) + ' ' + e.message); if (opened && id === selectedId) { syncEditor(); await preview(); } return false; } finally { --writing; busy(); } }); }
  function flushEdits() { clearTimeout(editTimer); editTimer = 0; if (!editId || !Object.keys(editPatch).length) return storageQueue; const patch = editPatch, id = editId; editPatch = {}; editId = null; return queuePatch(patch, id); }
  function edit(key, value) { if (!opened || mode !== 'editor' || writing || exporting) return; editId = selectedId; editPatch[key] = value; clearTimeout(editTimer); status('修改待自动保存…'); editTimer = setTimeout(flushEdits, 350); }
  function renderSerial(work) { const p = renderQueue.then(() => { if (nativeOwner) throw Error('原生 PNG 编码尚未结束；画布仍受保护，请稍后重试'); return work(); }); renderQueue = p.catch(() => {}); return p; }
  function resetScratch() { if (!ctx) throw Error('Canvas 不可用'); scratch.width = W; scratch.height = H; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.filter = 'none'; ctx.globalCompositeOperation = 'source-over'; }
  function alpha(e, fallback = 1) { if (!e) return 0; const v = getComputedStyle(e).opacity; return v === '' || !Number.isFinite(+v) ? fallback : Math.max(0, Math.min(1, +v)); }
  function visible(e) { if (!e || e.closest('[hidden]')) return false; for (let p = e; p; p = p.parentElement) { const s = getComputedStyle(p); if (s.display === 'none' || s.visibility === 'hidden' || s.opacity !== '' && Number(s.opacity) === 0) return false; } return true; }
  function sourceReady(e) { return e && (e.tagName === 'VIDEO' ? e.readyState >= 2 && e.videoWidth > 0 && e.videoHeight > 0 : e.tagName === 'IMG' ? e.complete && e.naturalWidth > 0 && e.naturalHeight > 0 : e.tagName === 'CANVAS' && e.width > 1 && e.height > 1); }
  function identity() { const custom = document.getElementById('bg-custom'), layer = document.getElementById('bg-theme-video'); return JSON.stringify([app.getBackground(), custom?.classList.contains('active'), layer?.classList.contains('active'), ...['bg-image', 'bg-video', 'bg-theme', 'bg-theme-poster', 'bg-mask'].map(id => { const e = document.getElementById(id); if (!e) return null; return [id, e.currentSrc || e.src || '', e.hidden, typeof e.className === 'string' ? e.className : '']; }), layer ? [...layer.querySelectorAll('video')].map(e => e.currentSrc || e.src || '') : []]); }
  function sceneSources() {
    const custom = document.getElementById('bg-custom'), layer = document.getElementById('bg-theme-video'), theme = document.getElementById('bg-theme'), sources = [], ref = app.getBackground();
    if (custom?.classList.contains('active')) { if (ref.kind !== 'asset') throw Error('自选背景身份尚未同步'); const video = document.getElementById('bg-video'), img = document.getElementById('bg-image'), e = visible(video) && video.getAttribute('src') ? video : visible(img) && img.getAttribute('src') ? img : null; if (!sourceReady(e)) throw Error('当前自选图片 / 视频尚未就绪'); sources.push({ element: e, opacity: 1, custom: true }); return { kind: e.tagName === 'VIDEO' ? 'custom-video' : 'custom-image', sources, custom: true }; }
    if (ref.kind !== 'builtin') throw Error('当前自选背景尚未显示，未改用内置海报');
    if (layer?.classList.contains('active')) { const videos = [...layer.querySelectorAll('video')].filter(e => visible(e) && alpha(e, 0) > 0), poster = document.getElementById('bg-theme-poster'); if (videos.some(e => !sourceReady(e))) throw Error('当前视频帧尚未就绪，未改用静态海报'); if (sourceReady(poster) && visible(poster)) sources.push({ element: poster, opacity: 1 }); else if (!videos.some(e => alpha(e, 0) >= .999)) throw Error('当前背景过渡未就绪'); videos.forEach(e => sources.push({ element: e, opacity: alpha(e, 0) })); if (visible(theme) && !theme.classList.contains('off') && sourceReady(theme)) sources.push({ element: theme, opacity: alpha(theme) }); }
    else { if (!visible(theme) || theme.classList.contains('off') || !sourceReady(theme)) throw Error('当前场景画布尚未就绪'); sources.push({ element: theme, opacity: alpha(theme) }); }
    for (const id of ['scene-rain', 'glass-rain']) { const e = document.getElementById(id); if (visible(e) && sourceReady(e)) sources.push({ element: e, opacity: alpha(e) }); } return { kind: 'builtin', sources, custom: false };
  }
  function transform(style) { if (!style.transform || style.transform === 'none') return [1, 0, 0, 1, 0, 0]; const m = /^matrix\(([^)]+)\)$/.exec(style.transform), values = m && m[1].split(',').map(Number); if (!values || values.length !== 6 || !values.every(Number.isFinite)) throw Error('无法可靠读取当前背景变换；原底图保留'); return values; }
  function drawScene(source) {
    const e = source.element, sw = e.videoWidth || e.naturalWidth || e.width, sh = e.videoHeight || e.naturalHeight || e.height, vw = Math.max(1, innerWidth), vh = Math.max(1, innerHeight), out = Math.max(W / vw, H / vh), cover = Math.max(vw / sw, vh / sh), style = getComputedStyle(e);
    ctx.save(); ctx.globalAlpha = source.opacity; ctx.filter = 'none';
    if (source.custom) { if (style.filter && style.filter !== 'none' && !filterAvailable) throw Error('浏览器 Canvas 不支持当前亮度，未假装读取成功'); if (style.filter && style.filter !== 'none' && !/^brightness\([\d.%]+\)$/.test(style.filter)) throw Error('当前背景滤镜无法可靠读取'); ctx.filter = style.filter || 'none'; const m = transform(style); ctx.translate(W / 2, H / 2); ctx.transform(m[0], m[1], m[2], m[3], m[4] * out, m[5] * out); ctx.drawImage(e, -sw * cover * out / 2, -sh * cover * out / 2, sw * cover * out, sh * cover * out); }
    else { const w = sw * cover * out, h = sh * cover * out; ctx.drawImage(e, (W - w) / 2, (H - h) / 2, w, h); } ctx.restore();
  }
  function captureNow(key, origin) {
    if (nativeOwner) throw Error('PNG 编码占用画布，当前背景未采样'); if (key !== identity()) throw Error('背景已切换，旧请求未应用');
    const source = sceneSources(); resetScratch(); source.sources.forEach(drawScene); if (source.custom) { const amount = alpha(document.getElementById('bg-mask'), 0); if (amount > 0) { ctx.fillStyle = 'rgba(0,0,0,' + amount + ')'; ctx.fillRect(0, 0, W, H); } }
    for (const quality of [.94, .90, .86, .82]) { const b = { width: W, height: H, identity: JSON.stringify({ selection: key, layers: source.sources.map(s => { const style = getComputedStyle(s.element); return { id: s.element.id, opacity: s.opacity, transform: style.transform, filter: style.filter }; }) }), kind: source.kind, origin, capturedAt: Date.now(), dataURL: scratch.toDataURL('image/jpeg', quality) }; if (validBackdrop(b)) return b; } throw Error('背景 JPEG 编码无效或超过 2MiB；原底图保留');
  }
  // Synchronous ready-source-only capture before ledger/engine awaits. Never sample a later
  // session to reconstruct historical awards. No source wait and at most one pending snapshot.
  window.addEventListener('lockin:session-settled', event => { const r = event.detail; if (!r || typeof r.id !== 'string') return; let backdrop = null, message = ''; try { const last = Array.isArray(r.segments) && r.segments[r.segments.length - 1], ref = app.getBackground(); if (!last || !Number.isFinite(r.endedAt) || !Number.isFinite(last.to) || last.to !== r.endedAt || Math.abs(Date.now() - r.endedAt) > 10000 || !(ref.kind === 'builtin' && last.backgroundKind === 'builtin' && last.theme === ref.theme || ref.kind === 'asset' && last.backgroundKind === 'asset' && last.assetId === ref.id)) throw Error('没有可核对的获奖来源会话画面'); backdrop = captureNow(identity(), 'earned'); } catch (e) { message = '获奖时的背景快照不可用：' + e.message + '。固定预设不是当时画面。'; } receipt = { id: r.id, backdrop, notice: message.slice(0, 500) }; });
  function decodeImage(url) { return new Promise((resolve, reject) => { const image = new Image(); let done = false; const timer = setTimeout(() => finish(Error('背景图片解码超时')), 5000), cancel = () => finish(Error('背景图片读取已取消')); decodes.add(cancel); function finish(e) { if (done) return; done = true; clearTimeout(timer); decodes.delete(cancel); image.onload = image.onerror = null; if (e) { image.src = ''; reject(e); } else resolve(image); } image.onload = () => finish(image.naturalWidth > 0 && image.naturalHeight > 0 ? null : Error('背景图片尺寸无效')); image.onerror = () => finish(Error('背景图片无法解码')); try { image.src = url; } catch (e) { finish(e); } }); }
  async function explicitCapture() { if (!opened || mode !== 'editor' || writing || exporting || !guard(true)) return false; if (nativeOwner) { warn('capture', '背景未应用：原生 PNG 编码仍占用画布。原设计与底图保留，未改用其他画面。'); return false; } cancelDecodes(); const id = selectedId, token = ++sourceEpoch, key = identity(), gen = epoch; status('读取此刻背景…'); try { const b = await renderSerial(() => { if (!opened || away || gen !== epoch || token !== sourceEpoch || id !== selectedId) throw Error('旧背景读取已取消'); return captureNow(key, 'explicit'); }); await decodeImage(b.dataURL); if (!opened || away || gen !== epoch || token !== sourceEpoch || id !== selectedId || key !== identity()) throw Error('背景 / 卡片已切换，迟到快照未应用'); warn('capture', ''); return await queuePatch({ focusBackdrop: b, background: 'focus', captureNotice: '' }, id); } catch (e) { if (opened && gen === epoch) { warn('capture', '背景未应用：' + e.message + '。原设计与底图保留，未替换为海报。'); status('背景读取失败'); } return false; } }
  function lines(text, size, width) { ctx.font = size + 'px ' + ctx._family; const rows = []; String(text).split(/\r?\n/).forEach(part => { let line = ''; for (const char of part) { if (line && ctx.measureText(line + char).width > width) { rows.push(line); line = char; } else line += char; } rows.push(line); }); return rows; }
  function drawText(text, size, y, align, maxLines) { let rows; do { rows = lines(text, size, 2020); if (rows.length <= maxLines || size <= 16) break; size -= 2; } while (true); if (rows.length > maxLines) throw Error('文字过长，无法完整排版；请减少自写文字'); ctx.font = size + 'px ' + ctx._family; ctx.textAlign = align; ctx.textBaseline = 'top'; rows.forEach((line, i) => ctx.fillText(line, align === 'center' ? W / 2 : 190, y + i * size * 1.35)); return y + rows.length * size * 1.35; }
  function drawCard(a, d, image) { resetScratch(); if (d.background === 'preset') { const p = PRESETS.find(p => p[0] === d.preset), g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, p[2]); g.addColorStop(1, p[3]); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); } else if (d.background === 'focus') { if (!image) throw Error('冻结背景不可用，不能改用其他底图'); ctx.drawImage(image, 0, 0, W, H); } ctx.fillStyle = d.color; ctx._family = family(d.font); const align = d.layout === 'center' ? 'center' : 'left', y = d.layout === 'low' ? 650 : d.layout === 'center' ? 360 : 240; const after = drawText(a.title, 106, y, align, 2); drawText(conditionText(a), 43, after + 40, align, 4); drawText(dateText(a), 30, 1300, align, 2); if (d.phrase) drawText(d.phrase, 48, d.layout === 'low' ? 210 : 970, align, 4); }
  function encodePNG() { return new Promise((resolve, reject) => { const owner = {}; nativeOwner = owner; let settled = false, callbackDone = false; const timer = setTimeout(() => { if (!settled) { settled = true; reject(Error('PNG 编码超过 6 秒；下载取消，原生编码仍占用画布直到回调')); } }, 6000); function finish(blob, thrown) { if (callbackDone) return; callbackDone = true; clearTimeout(timer); if (nativeOwner === owner) nativeOwner = null; if (settled) return; settled = true; if (thrown) reject(thrown); else if (!blob || blob.type !== 'image/png' || !blob.size) reject(Error('PNG 编码无效；未下载')); else resolve(blob); } try { scratch.toBlob(blob => finish(blob), 'image/png'); } catch (e) { finish(null, e); } }); }
  function releaseURLs() { urls.forEach(url => URL.revokeObjectURL(url)); urls.clear(); }
  function cancelExport(announce = true) { cancelDecodes(); ++exportEpoch; exporting = false; busy(); if (announce) status('已取消本次导出；未下载。在途原生编码仍受保护。'); }
  async function download() { if (!opened || mode !== 'editor' || exporting) return false;
    cancelDecodes(); const targetId = selectedId, gen = epoch, token = ++exportEpoch; ++sourceEpoch; exporting = true; busy();
    await flushEdits();
    if (!opened || away || mode !== 'editor' || writing || selectedId !== targetId || gen !== epoch || token !== exportEpoch) { if (token === exportEpoch) { exporting = false; busy(); } return false; }
    const a0 = selected(), d0 = designs.get(targetId); if (!a0 || !d0) { exporting = false; busy(); return false; }
    const a = clone(a0), d = clone(d0); status('准备 PNG…'); const live = () => opened && !away && gen === epoch && token === exportEpoch && selectedId === a.id && designs.get(a.id) === d0 && awards.find(v => v.id === a.id) === a0;
    try { await ensureFont(d.font); if (!live()) return false; const image = d.background === 'focus' ? await decodeImage(d.focusBackdrop.dataURL) : null; if (!live()) return false; const blob = await renderSerial(async () => { if (!live()) throw Error('旧导出已取消'); drawCard(a, d, image); return encodePNG(); }); if (!live()) return false; warn('export', ''); const url = URL.createObjectURL(blob); urls.add(url); const link = document.createElement('a'); link.href = url; link.download = 'LockIn-' + a.earnedAt + '-' + a.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80) + '.png'; link.click(); setTimeout(() => { if (urls.delete(url)) URL.revokeObjectURL(url); }, 30000); status('已请求下载 PNG · 2400×1500'); return true; }
    catch (e) { if (live()) { warn('export', '导出失败：' + e.message + '。原卡片未改动。'); status('PNG 未下载'); } return false; } finally { if (token === exportEpoch) { exporting = false; busy(); } }
  }
  const ILLUSTRATIONS = {
    'discovery-about': '<svg viewBox="0 0 420 260" role="img" aria-label="原创线描：月光下，一把椅子和一盆植物安静地在窗边"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M38 220h344M56 194V35h181v159M56 142h181M146 35v159M274 212v-62h57v62M266 150h73M281 174h43M275 212l-8 16m63-16 8 16M94 219l-7-44h48l-7 44M111 174v-47m0 26c-31 0-30-27-30-27 24 0 30 13 30 27m0-12c24 0 29-23 29-23-23 0-29 12-29 23"/><path d="M201 66a19 19 0 1 1-25-25 21 21 0 0 0 25 25Z"/></g></svg>',
    'discovery-collection': '<svg viewBox="0 0 420 260" role="img" aria-label="原创线描：一扇小窗通向山间，窗台有一本翻开的书"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M74 213V35h272v178M74 175h272M210 35v140M55 213h310M88 158l65-75 57 57m0 0 54-63 68 81M97 185c38-12 77-12 113 5 33-17 76-17 111-5v42c-36-12-75-12-111 5-35-17-78-17-113-5Zm113 5v42"/><circle cx="282" cy="59" r="11"/><path d="m116 201 42-3m-42 12 49-3m81-8 40 3m-45 7 45 3"/></g></svg>'
  };
  async function discover(id) { if (!Object.prototype.hasOwnProperty.call(ILLUSTRATIONS, id)) return false; if (!opened && !await (id === 'discovery-about' ? openStandalone({ about: true }) : open())) return false; await flushEdits(); switchMode('egg'); $('#achievement-egg-art').innerHTML = ILLUSTRATIONS[id]; $('#achievement-egg-title').textContent = id === 'discovery-about' ? '窗边的一点月光' : '翻到山的那一页'; $('#achievement-egg-state').textContent = '正在确认发现…'; try { await engine.discover(id); snapshotEngine(); await serial(ensureDesigns); renderGallery(); const earned = awards.some(a => a.definitionId === id); $('#achievement-egg-state').textContent = earned ? '这个小发现已经留在你的收藏里。' : '发现尚未确认，请返回后重试。'; return earned; } catch (_) { $('#achievement-egg-state').textContent = '发现未能保存；没有假装已获得，请稍后重试。'; return false; } }
  function hideCorner() { ++cornerEpoch; cornerState = null; toast.hidden = true; releaseDOMMedia(toast.querySelector('[data-toast="view"]')); }
  function dismissPending() { ++momentRequest; pendingAwards.clear(); batches.clear(); hideCorner(); }
  function dismissSeenPending() { for (const [id, entry] of pendingAwards) if (!entry.warehouseDeferred) pendingAwards.delete(id); pruneBatches(); hideCorner(); }
  function pruneBatches() { for (const [key, batch] of batches) if (![...batch.ids].some(id => pendingAwards.has(id))) batches.delete(key); }
  function pendingOrder(a, b) { return (a.award.definitionId === 'daily-focus' ? 0 : 1) - (b.award.definitionId === 'daily-focus' ? 0 : 1) || a.award.earnedAt - b.award.earnedAt || a.award.id.localeCompare(b.award.id); }
  function momentSafe() {
    const active = document.activeElement, custom = document.getElementById('focus-custom');
    return !activationHeld && !opened && !away && !document.hidden && app.getFocus().state === 'clock' && guard(false) &&
      (!custom || custom.hidden) && !(active && active.matches('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]'));
  }
  function cornerLine(a) { return a.definitionId === 'daily-focus' ? '今天，又向前一步' : '这一刻，留下来了'; }
  function renderCorner(entry) {
    const a = entry.award, d = designs.get(a.id), button = toast.querySelector('[data-toast="view"]');
    if (!d) { hideCorner(); return; }
    if (cornerState?.a === a && cornerState.d === d && !toast.hidden) return;
    const token = ++cornerEpoch, source = sourceEpoch;
    cornerState = { a, d }; releaseDOMMedia(button); button.replaceChildren(node('h3', '', a.title), node('p', 'achievement-moment-line', cornerLine(a)));
    button.dataset.momentId = a.id; button.setAttribute('aria-label', '展开卡片：' + a.title); button.setAttribute('aria-busy', 'true'); toast.hidden = false;
    cornerJob = (async () => {
      try {
        await ensureFont(d.font);
        if (token !== cornerEpoch || source !== sourceEpoch || away || toast.hidden || opened || !momentSafe() || pendingAwards.get(a.id)?.award !== a || designs.get(a.id) !== d) return;
        paintDOM(button, a, d, true);
        // Compactness belongs ONLY to this transient preview. Full card/PNG stay intact.
        button.querySelectorAll('.achievement-condition,.achievement-date,.achievement-own-phrase').forEach(e => e.remove());
        button.querySelector('.achievement-card-content').appendChild(node('p', 'achievement-moment-line', cornerLine(a)));
        button.removeAttribute('aria-busy'); warn('moment-font', '');
      } catch (e) { if (token === cornerEpoch && !toast.hidden) { button.removeAttribute('aria-busy'); warn('moment-font', '卡片预览不可用：' + e.message); } }
    })();
  }
  async function refreshMoment() {
    const id = selectedId, a = awards.find(a => a.id === id), d = designs.get(id), gen = ++epoch, source = sourceEpoch, target = $('#achievement-moment-card');
    releaseDOMMedia(target); target.hidden = true;
    if (!a || !d) return false;
    try {
      await ensureFont(d.font);
      if (!opened || mode !== 'moment' || away || gen !== epoch || source !== sourceEpoch || selectedId !== id || designs.get(id) !== d || awards.find(v => v.id === id) !== a) return false;
      paintDOM(target, a, d, true); target.dataset.momentId = id; target.setAttribute('aria-label', a.title); target.hidden = false; warn('moment-font', ''); return true;
    } catch (e) { if (gen === epoch && opened && mode === 'moment') warn('moment-font', '卡片无法显示：' + e.message); return false; }
  }
  async function openMoment(id, automatic = false, batch = null) {
    // Capture actual target/intent before any asynchronous work; newer interaction wins.
    const request = ++momentRequest, intent = interactionEpoch, source = sourceEpoch;
    const live = () => request === momentRequest && source === sourceEpoch && (!automatic || intent === interactionEpoch && !autoHold) && momentSafe() && pendingAwards.has(id);
    if (!live()) return false;
    await ready; if (!live()) return false;
    await storageQueue; if (!live()) return false;
    const a = awards.find(a => a.id === id), d = designs.get(id);
    if (!a || !d) return false;
    try { await ensureFont(d.font); }
    catch (e) { if (request === momentRequest) { if (batch) batch.autoUsed = true; warn('moment-font', '卡片无法展开：' + e.message); } return false; }
    if (!live() || designs.get(id) !== d) return false;
    const current = awards.find(v => v.id === id); if (!current) return false;
    previousFocus = document.activeElement; componentMode = 'standalone'; aboutOnly = false; selectedId = id;
    root.dataset.presentation = 'moment'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true');
    $('[data-ac="close"]').hidden = false; $('[data-ac="close"]').setAttribute('aria-label', '关闭获卡时刻');
    $('#achievement-heading').hidden = false; $('#achievement-heading').textContent = '这一刻';
    opened = true; root.hidden = false; document.body.classList.add('achievement-open'); setInert(); hideCorner(); notice.hidden = true;
    switchMode('moment'); const target = $('#achievement-moment-card'); paintDOM(target, current, d, true); target.hidden = false; target.dataset.momentId = id; target.setAttribute('aria-label', current.title);
    if (batch) batch.autoUsed = true;
    pendingAwards.delete(id); pruneBatches(); warn('moment-font', ''); $('[data-ac="close"]').focus({ preventScroll: true }); return true;
  }
  function maybeToast() {
    if (!pendingAwards.size || !momentSafe()) { hideCorner(); return; }
    const entries = [...pendingAwards.values()].sort(pendingOrder), entry = pendingAwards.get(cornerState?.a.id) || entries[0]; renderCorner(entry);
    if (autoHold) return;
    if (autoBusy) { autoRetry = true; return; }
    const batch = [...batches.values()].find(b => !b.autoUsed && b.autoId && pendingAwards.has(b.autoId));
    if (!batch) return;
    autoBusy = true; autoRetry = false;
    presentationJob = openMoment(batch.autoId, true, batch).catch(e => { batch.autoUsed = true; warn('moment', '卡片未展开：' + e.message); return false; }).finally(() => { const retry = autoRetry; autoBusy = false; autoRetry = false; if (retry && !autoHold && momentSafe()) queueMicrotask(maybeToast); });
  }
  window.addEventListener('lockin-achievements-change', event => {
    // Clone IDs/levels at delivery, then verify against committed engine snapshot.
    const detail = event.detail || {}, news = Array.isArray(detail.newAwards) ? detail.newAwards.filter(validAward).map(clone) : [], updates = Array.isArray(detail.updatedAwards) ? detail.updatedAwards.filter(validAward).map(clone) : [];
    eventQueue = eventQueue.then(async () => {
      await ready; await flushEdits(); snapshotEngine(); await serial(ensureDesigns);
      const batch = { ids: new Set(), autoId: null, autoUsed: false }, majors = [];
      for (const claimed of [...news, ...updates]) {
        const a = awards.find(v => v.id === claimed.id);
        if (!a || a.definitionId !== claimed.definitionId || a.earnedAt !== claimed.earnedAt || a.level !== claimed.level || a.title !== claimed.title || (notifiedLevels.get(a.id) || 0) >= (a.level || 1)) continue;
        notifiedLevels.set(a.id, a.level || 1); pendingAwards.set(a.id, { award: a, batch, warehouseDeferred: document.getElementById('studio-root')?.hidden === false }); batch.ids.add(a.id);
        if (news.includes(claimed) && MAJOR.includes(a.definitionId)) majors.push(a);
      }
      if (batch.ids.size) {
        majors.sort((a, b) => MAJOR.indexOf(a.definitionId) - MAJOR.indexOf(b.definitionId) || a.id.localeCompare(b.id)); batch.autoId = majors[0]?.id || null;
        batches.set(++batchSequence, batch); autoHold = false; pruneBatches();
      }
      if (opened) {
        // Never select another card or enter a designer on a live award.
        if (mode === 'gallery') renderGallery();
        else if (mode === 'editor') { syncEditor(); await preview(); }
        else if (mode === 'moment' && await refreshMoment()) { pendingAwards.delete(selectedId); pruneBatches(); }
      }
      maybeToast();
    }).catch(e => warn('engine', '成就通知未能更新：' + e.message));
  });
  window.addEventListener('lockin-achievements-error', () => { snapshotEngine(); if (opened && mode === 'gallery') renderGallery(); });
  toast.addEventListener('click', e => {
    e.stopPropagation(); const b = e.target.closest('[data-toast]'); if (!b || toast.hidden) return;
    if (b.dataset.toast === 'later') { dismissPending(); return; }
    const id = b.dataset.momentId, entry = pendingAwards.get(id); if (!entry) return;
    // Viewing one card does not discard any other pending award, even on failure.
    presentationJob = openMoment(id, false, entry.batch).catch(err => { warn('moment', '卡片未展开：' + err.message); return false; });
  });
  document.getElementById('achievements-open')?.addEventListener('click', e => { e.stopPropagation(); open(); });
  const about = document.getElementById('lockin-about-discovery'); if (about) { about.classList.add('achievement-discovery'); about.setAttribute('aria-label', '看看关于页角落的月亮'); about.textContent = '☾ 窗边'; about.addEventListener('click', e => { e.stopPropagation(); discover('discovery-about'); }); }
  root.addEventListener('click', e => { e.stopPropagation(); const b = e.target.closest('button'); if (!b || b.disabled || b.closest('fieldset[disabled]')) return; if (b.dataset.awardId) { inspect(b.dataset.awardId); return; } const actions = { close, 'gallery-prev': () => { --galleryPage; renderGallery(); }, 'gallery-next': () => { ++galleryPage; renderGallery(); }, 'gallery-more': () => { const scroller = scrollHost(), top = scroller?.scrollTop || 0; galleryLimit += 12; renderGallery(); if (scroller) scroller.scrollTop = top; const more = $('[data-ac="gallery-more"]'); if (more.hidden) $('#achievement-series-filter').focus({ preventScroll: true }); else more.focus({ preventScroll: true }); }, back: backToGallery, 'egg-back': () => { if (aboutOnly) return close(); return backToGallery(); }, download, 'cancel-export': () => cancelExport(), capture: explicitCapture, 'next-preset': () => { const d = designs.get(selectedId); if (d) queuePatch({ background: 'preset', preset: PRESETS[(PRESETS.findIndex(p => p[0] === d.preset) + 1) % 6][0] }); }, 'random-preset': () => queuePatch({ background: 'preset', preset: randomPreset() }), 'discovery-collection': () => discover('discovery-collection') }; const action = actions[b.dataset.ac]; if (action) Promise.resolve(action()).catch(err => warn('operation', err.message)); });
  ['background', 'preset', 'font', 'layout'].forEach(key => $('#achievement-' + key).addEventListener('change', e => { const value = e.target.value; if (key === 'background' && value === 'focus' && !validBackdrop(designs.get(selectedId)?.focusBackdrop)) { syncEditor(); return; } if (key === 'preset') edit('background', 'preset'); edit(key, value); flushEdits(); }));
  ['color', 'phrase'].forEach(key => $('#achievement-' + key).addEventListener('input', e => edit(key, e.target.value.slice(0, key === 'phrase' ? 240 : 7))));
  $('#achievement-series-filter').addEventListener('change', e => { gallerySeries = e.target.value; galleryPage = 0; galleryLimit = 12; renderGallery(); });
  $('#achievement-form').addEventListener('submit', e => e.preventDefault());
  root.addEventListener('toggle', refreshGalleryMedia, true);
  ['pointerdown', 'pointermove', 'touchstart', 'touchend'].forEach(type => root.addEventListener(type, e => e.stopPropagation()));
  function focusable(e) { if (!restorable(e) || e.closest('fieldset[disabled]')) return false; for (let p = e.parentElement; p && p !== root; p = p.parentElement) if (p.tagName === 'DETAILS' && !p.open && !p.querySelector('summary')?.contains(e)) return false; return true; }
  root.addEventListener('keydown', e => { if (embedded() && e.key === 'Tab') return; e.stopPropagation(); if (e.isComposing || e.keyCode === 229) return; if (e.key === 'Escape') { e.preventDefault(); if (embedded() && mode !== 'gallery') backToGallery(); else close(); } else if (e.key === 'Tab') { const items = [...root.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary')].filter(focusable); const first = items[0], last = items[items.length - 1]; if (!first) { e.preventDefault(); root.focus(); } else if (e.shiftKey && (document.activeElement === first || document.activeElement === root)) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && (document.activeElement === last || document.activeElement === root)) { e.preventDefault(); first.focus(); } } });
  document.addEventListener('focusin', e => { if (opened && !embedded() && !away && !root.contains(e.target)) root.focus({ preventScroll: true }); }, true);
  // Observe external visibility/state, not our own card DOM: no observer/open retry loop.
  const observer = new MutationObserver(records => { if (records.some(r => !root.contains(r.target) && !toast.contains(r.target) && r.target !== notice)) maybeToast(); });
  observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class', 'hidden', 'aria-hidden', 'open', 'aria-modal'] });
  function userIntent(e) {
    // Pointerdown is not a completed tap; native click must run before auto UI.
    // Enter/Space on a button similarly owns activation until its native click.
    if (e.type === 'click') activationHeld = false;
    if (root.contains(e.target) || toast.contains(e.target)) return;
    if (e.type === 'pointerdown') activationHeld = { kind: 'pointer', target: e.target };
    else if (e.type === 'keydown' && !e.repeat && !e.isComposing && ['Enter', ' ', 'Spacebar'].includes(e.key) && e.target.closest?.('button,[role=button]')) {
      activationHeld = { kind: 'keyboard', target: e.target.closest('button,[role=button]'), key: e.key === 'Spacebar' ? ' ' : e.key };
      releaseCanceledActivation(e);
    }
    ++interactionEpoch;
    if (e.isTrusted) autoHold = false;
    // A later user/state event may retry a deferred attempt; never retry in finally().
    queueMicrotask(maybeToast);
  }
  ['pointerdown', 'keydown', 'input', 'change', 'click'].forEach(type => document.addEventListener(type, userIntent, true));
  document.addEventListener('pointercancel', () => { activationHeld = false; ++interactionEpoch; queueMicrotask(maybeToast); }, true);
  document.addEventListener('focusin', e => { if (!root.contains(e.target) && !toast.contains(e.target)) { if (e.target.matches?.('input,textarea,select,[contenteditable],[role="textbox"]')) ++interactionEpoch; queueMicrotask(maybeToast); } });
  function releaseCanceledActivation(event) {
    const held = activationHeld;
    if (!held || held.kind !== 'keyboard') return;
    // Inspect the settled focus/default action, never release a healthy Spaceup
    // before its native click. Identity check cannot clear a newer gesture.
    queueMicrotask(() => {
      if (activationHeld !== held) return;
      const target = held.target, key = event.key === 'Spacebar' ? ' ' : event.key;
      const leftTarget = !target.isConnected || !target.contains(document.activeElement);
      const canceledDefault = ['keydown', 'keyup'].includes(event.type) && key === held.key && !event.repeat && event.defaultPrevented;
      const releasedElsewhere = event.type === 'keyup' && key === held.key && !target.contains(event.target);
      if (leftTarget || canceledDefault || releasedElsewhere) { activationHeld = false; ++interactionEpoch; maybeToast(); }
    });
  }
  document.addEventListener('keyup', releaseCanceledActivation);
  document.addEventListener('focusout', e => { releaseCanceledActivation(e); queueMicrotask(maybeToast); });
  document.addEventListener('visibilitychange', () => { activationHeld = false; ++interactionEpoch; maybeToast(); }); window.addEventListener('lockin:session-ended', maybeToast);
  window.addEventListener('pagehide', () => { away = true; activationHeld = false; ++momentRequest; unmountWarehouse(); flushEdits(); ++epoch; ++sourceEpoch; cancelExport(false); hideCorner(); releaseURLs(); releaseMedia(); receipt = null; document.body.classList.remove('achievement-open'); restoreInert(); });
  window.addEventListener('pageshow', () => { away = false; if (opened && !embedded()) { if (!guard(true) || mode === 'moment' && (document.hidden || app.getFocus().state !== 'clock' || !guard(false))) close(); else { setInert(); document.body.classList.add('achievement-open'); if (mode === 'moment') refreshMoment(); else { renderGallery(); if (mode === 'editor') preview(); } } } maybeToast(); });
  const ready = (async () => { await engine.ready; engine.snapshot().awards.filter(validAward).forEach(a => notifiedLevels.set(a.id, a.level || 1)); try { const all = await transaction('readonly', (store, set) => { const r = store.getAll(); r.onsuccess = () => set(r.result); }); let corrupt = false; all.forEach(d => { if (validDesign(d)) designs.set(d.id, clone(d)); else { corrupt = true; if (d && typeof d.id === 'string') corruptIds.add(d.id); } }); if (corrupt) warn('data', '发现无效卡片设计，原数据保留且不执行。'); } catch (e) { dbError = e; warn('storage', storageFailure(e)); } snapshotEngine(); await serial(ensureDesigns); renderGallery(); return true; })().catch(e => { warn('engine', '成就模块尚未就绪：' + e.message); return false; });
  window.LockInAchievementCards = Object.freeze({ ready, open, close, mountWarehouse, unmountWarehouse, warehouseFacts, createWarehouseCard, releaseWarehouseCards, refreshWarehouseMedia, whenIdle: async () => { await eventQueue; await Promise.all([storageQueue, renderQueue, presentationJob, cornerJob]); }, snapshot: () => ({ designs: [...designs.values()].map(clone), error: [...warnings.values()].join(' ') || null }) });
})();
