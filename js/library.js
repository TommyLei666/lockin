/* LockIn — 设置内素材库 / 组合。原生 IndexedDB；不上传、不自动播放音频。
 * 独立数据库避免升级 / 删除旧 lockin.background/current；迁移与标记同事务提交。
 */
(function () {
  'use strict';
  const app = window.LockInApp, audio = window.LockInAudio;
  const list = document.getElementById('asset-list'), presetList = document.getElementById('preset-list');
  if (!app || !audio || !list || !presetList) return;
  const MAX_ITEMS = 40, MAX_PRESETS = 20, MAX_TOTAL = 400 * 1024 * 1024;
  const MAX_NAME = 64, TIMEOUT = 10000;
  const LIMIT = { image: 20 * 1024 * 1024, video: 100 * 1024 * 1024, audio: 20 * 1024 * 1024 };
  const THEMES = ['stars', 'dusk', 'ocean', 'rain', 'dunes', 'forest'];
  const IMAGE = /^image\/(jpeg|png|gif|webp|avif|bmp|heic|heif)$/;
  const VIDEO = /^video\/(mp4|webm|quicktime|ogg)$/;
  const AUDIO = /^audio\/(mpeg|mp3|mp4|wav|x-wav|wave|ogg|webm|aac|flac|x-flac|x-m4a)$/;
  const EXTENSIONS = { jpg:'image/jpeg', jpeg:'image/jpeg', png:'image/png', gif:'image/gif', webp:'image/webp', avif:'image/avif', bmp:'image/bmp', heic:'image/heic', heif:'image/heif', mp4:'video/mp4', m4v:'video/mp4', webm:'video/webm', mov:'video/quicktime', ogv:'video/ogg', mp3:'audio/mpeg', m4a:'audio/mp4', wav:'audio/wav', oga:'audio/ogg', ogg:'audio/ogg', aac:'audio/aac', flac:'audio/flac' };
  const MIME_ALIASES = { 'image/x-heic':'image/heic', 'image/x-heif':'image/heif', 'video/x-quicktime':'video/quicktime', 'video/x-m4v':'video/mp4', 'audio/m4a':'audio/mp4', 'audio/x-m4a':'audio/mp4', 'audio/x-aac':'audio/aac', 'audio/x-wav':'audio/wav', 'audio/wave':'audio/wav', 'audio/vnd.wave':'audio/wav', 'audio/x-flac':'audio/flac' };
  const assets = new Map(), presets = new Map(), previewUrls = new Map(), mediaProbes = new Set();
  let db = null, storageFailure = false, closed = false, epoch = 0, pageEpoch = 0, sequence = Promise.resolve();
  let editing = null, deleting = null, operationId = 0, importRun = null, resumeRun = null;
  // IDB 记录也可能来自旧版本 / 损坏数据；只接受文本，不执行对象的 toString。
  const cleanName = function (name) { return typeof name === 'string' ? name.trim().slice(0, MAX_NAME) : ''; };
  // 常态不占提示行；仅在检查中 / 异常 / 临时保存时显示必要信息。
  function setNotice(id, message) {
    const node = document.getElementById(id);
    node.textContent = message || '';
    node.hidden = !message;
  }
  const status = function (message) { setNotice('library-status', message); };
  const presetStatus = function (message) { setNotice('preset-status', message); };
  function warn(message) {
    const el = document.getElementById('library-warning'); el.hidden = false;
    el.textContent = message || '浏览器存储不可用或空间不足：新素材 / 修改仅本页面有效，请勿刷新；原有文件未删除。';
  }
  function storageError() { storageFailure = true; warn(); }
  function serial(work) {
    const promise = sequence.then(work); sequence = promise.catch(function () {}); return promise;
  }
  function openDatabase() {
    return new Promise(function (resolve, reject) {
      let request, settled = false;
      const timer = setTimeout(function () { finish(new Error('素材库打开超时')); }, TIMEOUT);
      function finish(error, result) {
        if (settled) { if (result) result.close(); return; }
        settled = true; clearTimeout(timer); if (error) reject(error); else resolve(result);
      }
      try { request = indexedDB.open('lockin-library', 1); } catch (error) { finish(error); return; }
      request.onupgradeneeded = function () {
        const database = request.result;
        ['assets', 'presets'].forEach(function (name) { if (!database.objectStoreNames.contains(name)) database.createObjectStore(name, { keyPath: 'id' }); });
        if (!database.objectStoreNames.contains('meta')) database.createObjectStore('meta');
      };
      request.onsuccess = function () { finish(null, request.result); };
      request.onerror = function () { finish(request.error || new Error('打开失败')); };
      request.onblocked = function () { finish(new Error('素材库被其他页面占用')); };
    });
  }
  // 一律等事务 complete；request success 不是落盘成功。超时 abort 防迟到写覆盖。
  function transact(stores, mode, work, signal) {
    return new Promise(function (resolve, reject) {
      if (!db || closed) { reject(new Error('存储不可用')); return; }
      let tx, result, done = false;
      function cancelTransaction() { try { if (tx) tx.abort(); } catch (ignored) {} finish(new Error('导入已取消，未保存')); }
      const timer = setTimeout(function () {
        if (done) return;
        try { tx.abort(); } catch (error) { /* 已结束 */ }
        finish(new Error('素材库事务超时'));
      }, TIMEOUT);
      function finish(error) { if (done) return; done = true; clearTimeout(timer); if (signal) signal.removeEventListener('abort', cancelTransaction); if (error) reject(error); else resolve(result); }
      if (signal) { signal.addEventListener('abort', cancelTransaction, { once: true }); if (signal.aborted) { cancelTransaction(); return; } }
      try {
        tx = db.transaction(stores, mode);
        tx.oncomplete = function () { finish(); };
        tx.onabort = tx.onerror = function () { finish(tx.error || new Error('存储事务失败')); };
        result = work(tx);
      } catch (error) { try { if (tx) tx.abort(); } catch (ignored) {} finish(error); }
    });
  }
  function put(store, item, signal) { return transact([store], 'readwrite', function (tx) { tx.objectStore(store).put(item); }, signal); }
  async function loadDatabase() {
    const data = { assets: [], presets: [], meta: {} };
    await transact(['assets', 'presets', 'meta'], 'readonly', function (tx) {
      ['assets', 'presets'].forEach(function (store) {
        const request = tx.objectStore(store).getAll(); request.onsuccess = function () { data[store] = request.result || []; };
      });
      ['active', 'migrated-v1'].forEach(function (key) {
        const request = tx.objectStore('meta').get(key); request.onsuccess = function () { data.meta[key] = request.result; };
      });
    }); return data;
  }
  function mediaType(file, expected) {
    // 拒绝 HTML / SVG / 脚本及伪装后缀；空 MIME 仅按已知媒体后缀识别。
    const name = String(file.name || '');
    if (/\.(?:svg|svgz|html?|xhtml|js|mjs|xml|exe|bat|cmd|ps1)(?:$|[.])/i.test(name)) throw new Error('不接受 HTML、SVG 或脚本文件');
    const extension = name.split('.').pop().toLowerCase();
    let mime = String(file.type || '').toLowerCase().split(';')[0].trim();
    mime = MIME_ALIASES[mime] || mime;
    if (!mime || mime === 'application/octet-stream') mime = EXTENSIONS[extension] || '';
    if (expected === 'audio' && mime === 'video/webm') mime = 'audio/webm';
    const kind = IMAGE.test(mime) ? 'image' : VIDEO.test(mime) ? 'video' : AUDIO.test(mime) ? 'audio' : null;
    if (!kind || (expected === 'audio' ? kind !== 'audio' : kind === 'audio')) throw new Error('请选择浏览器兼容的图片 / 视频或音频文件');
    if (!file.size || (file.size > LIMIT[kind] && !(kind === 'video' && window.LockInVideoImport))) throw new Error(kind === 'video' ? '视频限3分钟/100MB（文件不能为空）' : '文件为空或超出' + (kind === 'image' ? '图片 20MB' : '音频 20MB') + '限制');
    return { kind: kind, mime: mime };
  }
  function probe(blob, kind, mime, legacyMode, signal) {
    return new Promise(function (resolve, reject) {
      let media, url, timer, posterTimer, cancel, conversionCanvas, finished = false;
      const heif = kind === 'image' && /^image\/(heic|heif)$/.test(mime);
      function finish(error, metadata) {
        if (finished) return; finished = true; clearTimeout(timer); clearTimeout(posterTimer);
        if (cancel) { mediaProbes.delete(cancel); if (signal) signal.removeEventListener('abort', cancel); }
        if (media) {
          media.onload = media.onerror = media.onloadedmetadata = media.onloadeddata = null;
          if (kind !== 'image') { try { media.pause(); media.removeAttribute('src'); media.load(); } catch (ignored) {} }
          else media.removeAttribute('src');
        }
        if (url) URL.revokeObjectURL(url);
        if (conversionCanvas) { conversionCanvas.width = conversionCanvas.height = 0; conversionCanvas = null; }
        if (error) reject(error); else resolve(metadata);
      }
      cancel = function () { const error = new Error('页面已关闭或导入已取消'); error.name = 'AbortError'; finish(error); };
      mediaProbes.add(cancel);
      if (signal) { signal.addEventListener('abort', cancel, { once: true }); if (signal.aborted) { cancel(); return; } }
      try {
        media = document.createElement(kind === 'image' ? 'img' : kind);
        // canPlayType 只是提示：iOS 的本地 MOV / HEVC / M4A 仍须实际读取元数据。
        timer = setTimeout(function () { finish(new Error(heif ? '照片读取或转换超时，请从照片选取或导出 JPEG 后重试' : '媒体读取超时，请换兼容编码后重试')); }, TIMEOUT);
        media.onerror = function () { finish(new Error(heif ? '此浏览器无法读取 HEIC/HEIF，请从照片选取或导出 JPEG' : '无法读取媒体，编码可能不支持；请换 JPEG、H.264 MP4 或 M4A 后重试')); };
        url = URL.createObjectURL(blob);
        if (kind === 'image') {
          media.onload = function () {
            if (!media.naturalWidth || !media.naturalHeight) { finish(new Error('图片无效')); return; }
            if (media.naturalWidth * media.naturalHeight > 50000000) { finish(new Error('图片像素过大，最多 5000 万像素')); return; }
            if (heif && !legacyMode) {
              try {
                conversionCanvas = document.createElement('canvas');
                const scale = Math.min(1, 4096 / Math.max(media.naturalWidth, media.naturalHeight));
                conversionCanvas.width = Math.max(1, Math.round(media.naturalWidth * scale));
                conversionCanvas.height = Math.max(1, Math.round(media.naturalHeight * scale));
                const ctx = conversionCanvas.getContext('2d');
                if (!ctx || typeof conversionCanvas.toBlob !== 'function') throw new Error('无原生编码器');
                ctx.drawImage(media, 0, 0, conversionCanvas.width, conversionCanvas.height);
                const width = conversionCanvas.width, height = conversionCanvas.height;
                conversionCanvas.toBlob(function (jpeg) {
                  if (finished) return; // 超时 / pagehide 后的回调不能再写盘。
                  if (!jpeg || jpeg.type !== 'image/jpeg' || !jpeg.size) { finish(new Error('照片转换失败，请导出 JPEG 后重试')); return; }
                  let thumbnail = null, thumb;
                  try {
                    thumb = document.createElement('canvas'); const ratio = Math.min(1, 128 / Math.max(width, height));
                    thumb.width = Math.max(1, Math.round(width * ratio)); thumb.height = Math.max(1, Math.round(height * ratio));
                    const context = thumb.getContext('2d');
                    if (context) { context.drawImage(conversionCanvas, 0, 0, thumb.width, thumb.height); thumbnail = thumb.toDataURL('image/jpeg', 0.7); }
                  } catch (ignored) { /* 无缩略图时显示图标 */ }
                  finally { if (thumb) thumb.width = thumb.height = 0; }
                  finish(null, { width: width, height: height, thumbnail: thumbnail, normalizedBlob: jpeg });
                }, 'image/jpeg', 0.89);
              } catch (error) { finish(new Error('照片转换失败，请导出 JPEG 后重试')); }
              return;
            }
            // GIF 原始 Blob 直接预览与应用，不重编码、不丢动画。
            let thumbnail = null;
            if (mime !== 'image/gif') {
              try {
                const canvas = document.createElement('canvas');
                const scale = Math.min(1, 128 / Math.max(media.naturalWidth, media.naturalHeight));
                canvas.width = Math.max(1, Math.round(media.naturalWidth * scale)); canvas.height = Math.max(1, Math.round(media.naturalHeight * scale));
                const ctx = canvas.getContext('2d'); if (ctx) { ctx.drawImage(media, 0, 0, canvas.width, canvas.height); thumbnail = canvas.toDataURL('image/jpeg', 0.7); }
              } catch (ignored) { /* 缩略失败使用图标 */ }
            }
            finish(null, { width: media.naturalWidth, height: media.naturalHeight, thumbnail: thumbnail });
          };
        } else {
          media.preload = 'metadata'; media.muted = true; if (kind === 'video') media.playsInline = true;
          media.onloadedmetadata = function () {
            const duration = media.duration;
            if (!Number.isFinite(duration) || duration <= 0 || (kind === 'audio' && duration > 180)) { finish(new Error(kind === 'audio' ? '音频必须为 180 秒以内的有限片段' : '视频时长无效')); return; }
            if (kind === 'video' && !legacyMode && duration > 180) { finish(new Error('视频限3分钟/100MB')); return; }
            // 单个导入视频最多多等 800ms 首帧；不播放、不为列表加载一排媒体。
            function complete() {
              let thumbnail = null;
              if (kind === 'video' && media.readyState >= 2) {
                try {
                  const canvas = document.createElement('canvas'); canvas.width = 128; canvas.height = Math.max(1, Math.min(128, Math.round(128 * media.videoHeight / (media.videoWidth || 128))));
                  const ctx = canvas.getContext('2d'); if (ctx) { ctx.drawImage(media, 0, 0, canvas.width, canvas.height); thumbnail = canvas.toDataURL('image/jpeg', 0.7); }
                } catch (ignored) { /* 首帧不可用时显示视频图标 */ }
              }
              finish(null, { duration: duration, width: media.videoWidth || 0, height: media.videoHeight || 0, thumbnail: thumbnail });
            }
            if (kind === 'video' && media.readyState < 2) { media.onloadeddata = complete; posterTimer = setTimeout(complete, 800); }
            else complete();
          };
        }
        media.src = url; // 从不 play；音频读取 / 解码 / AudioContext 留到播放手势。
        if (kind !== 'image' && !finished) media.load(); // iOS 元数据探测，不解锁 / 播放。
      } catch (error) { finish(new Error('无法读取此媒体：' + error.message)); }
    });
  }
  function totalSize() { let size = 0; assets.forEach(function (item) { size += item.size; }); return size; }
  function id(prefix) { operationId += 1; return prefix + '-' + Date.now().toString(36) + '-' + operationId + '-' + Math.random().toString(36).slice(2, 9); }
  function safeAsset(item) {
    return item && typeof item.id === 'string' && /^[a-z0-9-]{1,90}$/.test(item.id) && ['image','video','audio'].indexOf(item.kind) !== -1 && item.blob instanceof Blob && item.blob.size > 0 && item.blob.size <= LIMIT[item.kind] && (item.kind === 'image' ? IMAGE : item.kind === 'video' ? VIDEO : AUDIO).test(item.mime || item.blob.type);
  }
  function safePreset(item) {
    return item && typeof item.id === 'string' && /^[a-z0-9-]{1,90}$/.test(item.id) && item.background && ['asset','builtin'].indexOf(item.background.kind) !== -1 && typeof item.track === 'string' && Number.isFinite(item.volume) && item.volume >= 0 && item.volume <= 1 && Number.isInteger(item.goal) && item.goal >= 0 && item.goal <= 720;
  }
  function unavailable(preset) {
    if (preset.background.kind === 'asset') { const asset = assets.get(preset.background.id); if (!asset || asset.kind === 'audio') return '背景素材已删除 / 丢失'; }
    else if (THEMES.indexOf(preset.background.theme) === -1) return '内置背景不可用';
    if (!audio.hasTrack(preset.track)) return '音频素材已删除 / 丢失'; return '';
  }
  function usesTemporary(preset) {
    return (preset.background.kind === 'asset' && !assets.get(preset.background.id).durable) || (preset.track.indexOf('custom:') === 0 && !assets.get(preset.track.slice(7)).durable);
  }
  function updateAudioAssets() { audio.setAssets(Array.from(assets.values())); }
  function revokePreviews() { previewUrls.forEach(function (url) { URL.revokeObjectURL(url); }); previewUrls.clear(); }
  function element(tag, className, text) {
    const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node;
  }
  function button(text, action, label) {
    const node = element('button', 'btn-plain', text); node.type = 'button'; if (label) node.setAttribute('aria-label', label);
    node.addEventListener('click', function () { Promise.resolve(action()).catch(function (error) { status(error.message || '操作失败，请重试'); }); }); return node;
  }
  function metadata(item) {
    return (item.kind === 'audio' ? '音频' : item.kind === 'video' ? '视频' : item.mime === 'image/gif' ? 'GIF' : '图片') + ' · ' + (item.size / 1024 / 1024).toFixed(1) + 'MB' + (item.duration ? ' · ' + Math.round(item.duration) + '秒' : '') + (item.durable ? '' : ' · 仅本页');
  }
  function editRow(container, item, type) {
    const key = type + ':' + item.id;
    if (editing === key) {
      const row = element('div', 'library-edit'), input = element('input', 'city-input');
      input.type = 'text'; input.maxLength = MAX_NAME; input.value = item.name; input.setAttribute('aria-label', '新名称：' + item.name);
      const commit = function () { return rename(type, item.id, input.value); };
      row.append(input, button('保存', commit), button('取消', function () { editing = null; render(); }));
      input.addEventListener('keydown', function (event) { if (event.key === 'Enter' && !event.isComposing && !event.repeat) { event.preventDefault(); commit(); } });
      container.appendChild(row); input.focus({ preventScroll: true });
    }
    if (deleting === key) {
      const row = element('div', 'library-edit'); row.appendChild(element('p', 'panel-hint', type === 'assets' ? '删除此文件？引用它的组合将标为不可用。' : '删除此组合？不会删除素材。'));
      row.append(button('确认删除', function () { return remove(type, item.id); }), button('取消', function () { deleting = null; render(); })); container.appendChild(row);
    }
  }
  function renderAssets() {
    revokePreviews(); list.replaceChildren();
    assets.forEach(function (item) {
      const card = element('article', 'library-card'); card.dataset.assetId = item.id;
      const select = button('', function () { selectAsset(item.id, true); }, '选择' + item.name); select.classList.add('library-select'); select.dataset.selectAsset = item.id;
      const thumb = element('span', 'library-thumb'); thumb.setAttribute('aria-hidden', 'true');
      let src = typeof item.thumbnail === 'string' && /^data:image\/(jpeg|png);base64,/.test(item.thumbnail) ? item.thumbnail : null;
      if (item.mime === 'image/gif') { src = URL.createObjectURL(item.blob); previewUrls.set(item.id, src); }
      if (src) { const image = element('img'); image.alt = ''; image.loading = 'lazy'; image.src = src; thumb.appendChild(image); }
      else thumb.textContent = item.kind === 'audio' ? '♫' : item.kind === 'video' ? '▶' : '▧';
      const copy = element('span', 'library-copy'); copy.append(element('span', 'library-name', item.name), element('span', 'panel-hint', metadata(item)));
      select.append(thumb, copy); card.appendChild(select);
      const actions = element('div', 'library-actions');
      actions.append(button('改名', function () { editing = 'assets:' + item.id; deleting = null; render(); }, '重命名' + item.name), button('删除', function () { deleting = 'assets:' + item.id; editing = null; render(); }, '删除' + item.name));
      card.appendChild(actions); list.appendChild(card); editRow(card, item, 'assets');
    }); updateSelected();
  }
  function renderPresets() {
    presetList.replaceChildren();
    presets.forEach(function (item) {
      const card = element('article', 'library-card'); card.dataset.presetId = item.id; card.appendChild(element('span', 'library-name', item.name));
      const missing = unavailable(item);
      card.appendChild(element('p', 'panel-hint' + (missing ? ' library-warning' : ''), missing ? '不可用：' + missing : (item.goal ? item.goal + '分钟目标' : '自由计时') + ' · 音量 ' + Math.round(item.volume * 100) + '%' + (item.durable ? '' : ' · 仅本页')));
      const actions = element('div', 'library-actions'), apply = button('应用', function () { applyPreset(item.id); }, '应用组合' + item.name);
      apply.setAttribute('aria-disabled', String(!!missing)); // 仍可点击获取原因，不静默换成其他素材
      actions.append(apply, button('更新', function () { return updatePreset(item.id); }, '用当前设置更新' + item.name), button('改名', function () { editing = 'presets:' + item.id; deleting = null; render(); }), button('删除', function () { deleting = 'presets:' + item.id; editing = null; render(); }));
      card.appendChild(actions); presetList.appendChild(card); editRow(card, item, 'presets');
    });
  }
  function render() { if (closed) return; renderAssets(); renderPresets(); }
  function updateSelected() {
    const bg = app.getBackground(), sound = audio.getSelection();
    list.querySelectorAll('[data-select-asset]').forEach(function (node) {
      const asset = assets.get(node.dataset.selectAsset);
      if (!asset) return; // 删除更新音频状态时，旧 DOM 尚待重绘
      node.setAttribute('aria-pressed', String(asset.kind === 'audio' ? sound.track === 'custom:' + asset.id : bg.kind === 'asset' && bg.id === asset.id));
    });
  }
  function persistActive() {
    let ref = app.getBackground();
    return serial(async function () {
      await ready;
      // 删除事务期间仍可点旧卡片；排队的选择落盘前要重新验证，不能复活悬空引用。
      if (ref.kind === 'asset' && !assets.has(ref.id)) ref = app.getBackground();
      if (ref.kind === 'asset' && !assets.has(ref.id)) ref = { kind: 'builtin', theme: document.documentElement.dataset.theme || 'stars' };
      if (ref.kind === 'asset' && !assets.get(ref.id).durable) { warn('当前背景仅本页面有效：文件未能保存，请勿刷新。'); return false; }
      try { await transact(['meta'], 'readwrite', function (tx) { tx.objectStore('meta').put(ref, 'active'); }); return true; } catch (error) { storageError(); return false; }
    });
  }
  function selectAsset(assetId, gesture) {
    const item = assets.get(assetId); if (!item) { status('素材已删除 / 丢失，请重新导入。'); return false; }
    if (item.kind === 'audio') {
      if (gesture) audio.selectFromGesture('custom:' + item.id); else audio.applySelection('custom:' + item.id, audio.getSelection().volume);
    } else {
      epoch += 1; if (!app.setBackground(item)) { status('背景无法应用，请尝试另一种编码。'); return false; } persistActive();
    }
    updateSelected(); status(item.durable ? '' : '仅本页面有效'); return true;
  }
  function selectBuiltin(theme) {
    if (THEMES.indexOf(theme) === -1) return false;
    epoch += 1; app.setBuiltin(theme); persistActive(); updateSelected(); status(''); return true;
  }
  function resetBackground() { epoch += 1; app.clearBackground(); persistActive(); updateSelected(); status(''); }
  function importFiles(files, expected) {
    // 等待用户裁剪在事务队列之外；改名/删除/预设不会被一个未确认的视频卡死。
    if (importRun) { status('上一批文件仍在导入/等待视频确认，请先完成或取消，再重新选择文件；本次未接收新文件。'); return Promise.resolve(0); }
    const batch = Array.from(files || []);
    if (batch.length > MAX_ITEMS || batch.reduce(function (sum, file) { return sum + file.size; }, 0) > 2 * 1024 * 1024 * 1024) {
      status('一次最多选择40项、源文件合计最多2GiB；本批未接收，请分批重新选择。'); return Promise.resolve(0);
    }
    const intent = expected === 'audio' ? epoch : ++epoch, page = pageEpoch, controller = new AbortController();
    const run = { controller: controller }; importRun = run;
    return (async function () {
      await ready; let added = 0;
      for (let n = 0; n < batch.length; n += 1) {
        const file = batch[n]; batch[n] = null; // 同时只探测/转换一个源片；不缓存源字节。
        if (closed || page !== pageEpoch || controller.signal.aborted) break;
        try {
          if (assets.size >= MAX_ITEMS) throw new Error('素材库已满（最多 40 项 / 总计 400MB），请先删除一些文件');
          const type = mediaType(file, expected); status('正在检查 ' + (n + 1) + '/' + batch.length + '：' + cleanName(file.name));
          const converting = /^image\/(heic|heif)$/.test(type.mime), optimizer = type.kind === 'video' && window.LockInVideoImport;
          if (!converting && !optimizer && totalSize() + file.size > MAX_TOTAL) throw new Error('素材库已满（最多 40 项 / 总计 400MB），请先删除一些文件');
          const sourceBlob = file.type === type.mime ? file : file.slice(0, file.size, type.mime);
          let meta = null, optimized = null;
          if (!optimizer || file.size <= LIMIT.video) meta = await probe(sourceBlob, type.kind, type.mime, !!optimizer, controller.signal);
          if (optimizer && (file.size > LIMIT.video || meta.duration > 180)) {
            optimized = await optimizer.offer(sourceBlob, { name: cleanName(file.name), signal: controller.signal, remaining: batch.length - n - 1 });
            if (closed || page !== pageEpoch || controller.signal.aborted) break;
            if (!optimized || !(optimized.blob instanceof Blob) || optimized.blob.type !== 'video/mp4' || !optimized.blob.size || optimized.blob.size > LIMIT.video) throw new Error('视频优化输出无效或超出100MiB，未保存');
            meta = await probe(optimized.blob, 'video', 'video/mp4', false, controller.signal);
          }
          const normalized = meta.normalizedBlob, blob = optimized ? optimized.blob : normalized || sourceBlob;
          delete meta.normalizedBlob;
          if (closed || page !== pageEpoch || controller.signal.aborted) break;
          await serial(async function () {
            if (closed || page !== pageEpoch || controller.signal.aborted) return;
            if (!blob.size || blob.size > LIMIT[type.kind]) throw new Error(type.kind === 'video' ? '视频优化结果超出100MiB，未保存' : '转换后图片超出 20MB 限制，请缩小后重试');
            if (assets.size >= MAX_ITEMS || totalSize() + blob.size > MAX_TOTAL) throw new Error('素材库已满（最多 40 项 / 总计 400MB），请先删除一些文件');
            const sourceName = cleanName(file.name), name = optimized ? cleanName(optimized.name) : normalized ? cleanName(String(file.name || '照片').replace(/\.[^.]+$/, '').slice(0, MAX_NAME - 4) + '.jpg') : sourceName;
            const item = Object.assign({ id: id('asset'), name: name || '未命名素材', kind: type.kind, mime: optimized ? 'video/mp4' : normalized ? 'image/jpeg' : type.mime, blob: blob, size: blob.size, created: Date.now(), durable: true }, meta);
            if (normalized || optimized) item.sourceName = sourceName;
            if (optimized) item.optimizedSilent = true;
            try { await put('assets', item, controller.signal); } catch (error) { if (controller.signal.aborted) throw error; item.durable = false; storageError(); }
            if (closed || page !== pageEpoch || controller.signal.aborted) return;
            assets.set(item.id, item); added += 1; updateAudioAssets();
            if (item.kind !== 'audio' && intent === epoch) {
              app.setBackground(item); // 用户之后的主动选择优先；导入不自动播放声音。
              const ref = app.getBackground();
              if (item.durable) { try { await transact(['meta'], 'readwrite', function (tx) { tx.objectStore('meta').put(ref, 'active'); }); } catch (error) { storageError(); } }
            }
            render();
          });
        } catch (error) {
          if (closed || page !== pageEpoch || controller.signal.aborted) break;
          if (error.name === 'AbortError') status('已跳过此视频，原文件与已有素材保留' + (n + 1 < batch.length ? '；继续余下' + (batch.length - n - 1) + '项' : ''));
          else { status(cleanName(file.name) + '：' + error.message); warn('部分文件未导入：' + error.message + (storageFailure ? '；存储异常，新修改可能仅本页有效。' : '')); }
        }
      }
      if (added) status(''); return added;
    })().finally(function () { batch.length = 0; if (importRun === run) importRun = null; });
  }
  function capture(name, presetId) {
    const focus = app.getFocus(), sound = audio.getSelection();
    const item = { id: presetId || id('preset'), name: cleanName(name), background: app.getBackground(), track: sound.track, volume: sound.volume, goal: focus.goal, durable: true };
    if (!item.name) throw new Error('请输入 1–64 字组合名称');
    if (unavailable(item)) throw new Error('当前素材不可用，请先重新选择背景与声音');
    if (usesTemporary(item)) item.durable = false; return item;
  }
  function savePreset(name) {
    // 捕获与写盘分离：导入 / 删除可能占着写队列，但“当前”必须指点击这一刻。
    let item;
    try { item = capture(name); } catch (error) { presetStatus(error.message); return Promise.resolve(null); }
    return serial(async function () {
      await ready;
      try {
        if (presets.size >= MAX_PRESETS) throw new Error('最多 20 个组合，请先删除旧组合');
        const missing = unavailable(item);
        if (missing) throw new Error('未保存：' + missing + '，请重新选择素材');
        item.durable = !usesTemporary(item); // 等待期间引用可能已删除，必须在落盘前再验证。
        if (item.durable) { try { await put('presets', item); } catch (error) { item.durable = false; storageError(); } }
        presets.set(item.id, item); renderPresets(); presetStatus(item.durable ? '' : '仅本页面有效，请勿刷新'); return item.id;
      } catch (error) { presetStatus(error.message); return null; }
    });
  }
  function updatePreset(presetId) {
    const requested = presets.get(presetId);
    if (!requested) return Promise.resolve(false);
    let item;
    try { item = capture(requested.name, presetId); } catch (error) { presetStatus('未更新，原组合保留：' + error.message); return Promise.resolve(false); }
    return serial(async function () {
      await ready; const old = presets.get(presetId); if (!old) return false;
      try {
        const missing = unavailable(item);
        if (missing) throw new Error(missing + '，请重新选择素材');
        item.name = old.name; // 只更新四项设置，不撤销排队在前的单独改名。
        item.durable = !usesTemporary(item);
        if (old.durable && !item.durable) throw new Error('当前素材仅本页有效；请另存临时组合，原组合未修改');
        if (item.durable) { try { await put('presets', item); } catch (error) { storageError(); throw error; } }
        presets.set(presetId, item); renderPresets(); presetStatus(item.durable ? '' : '仅本页'); return true;
      } catch (error) { presetStatus('未更新，原组合保留：' + error.message); return false; }
    });
  }
  function applyPreset(presetId) {
    const item = presets.get(presetId); if (!item) return false;
    const focus = app.getFocus();
    if (focus.state !== 'clock' || focus.recovery || focus.editing) { presetStatus('未应用：请先结束当前专注 / 处理恢复，并退出布局编辑。当前画面、声音和目标均未改变。'); return false; }
    const missing = unavailable(item);
    if (missing) { presetStatus('未应用：' + missing + '。请重新导入并更新组合。'); return false; }
    epoch += 1;
    const ok = item.background.kind === 'asset' ? app.setBackground(assets.get(item.background.id)) : app.setBuiltin(item.background.theme);
    if (!ok) { presetStatus('未应用：背景加载失败。'); return false; }
    audio.applySelection(item.track, item.volume); // 总是暂停旧声音，包括加载中；迟到解码不能出声
    app.setIdleGoal(item.goal); persistActive(); updateSelected();
    presetStatus(''); return true; // 音景区已有播放状态，不在组合区重复解释。
  }
  function rename(type, itemId, value) {
    return serial(async function () {
      await ready;
      const map = type === 'assets' ? assets : presets, old = map.get(itemId), name = cleanName(value), report = type === 'assets' ? status : presetStatus;
      if (!old || !name) { report('名称不能为空，最多 64 字。'); return false; }
      const item = Object.assign({}, old, { name: name });
      if (old.durable) { try { await put(type, item); } catch (error) { storageError(); report('改名未保存，原名称保留。'); return false; } }
      map.set(itemId, item); editing = null; if (type === 'assets') updateAudioAssets(); render(); report(item.durable ? '' : '仅本页'); return true;
    });
  }
  function remove(type, itemId) {
    return serial(async function () {
      await ready; const map = type === 'assets' ? assets : presets, item = map.get(itemId); if (!item) return false;
      const bg = app.getBackground(), isActive = type === 'assets' && bg.kind === 'asset' && bg.id === itemId;
      const nextBackground = { kind: 'builtin', theme: document.documentElement.dataset.theme || 'stars' };
      if (item.durable) {
        try {
          await transact(isActive ? [type, 'meta'] : [type], 'readwrite', function (tx) {
            tx.objectStore(type).delete(itemId); if (isActive) tx.objectStore('meta').put(nextBackground, 'active');
          });
        } catch (error) { storageError(); (type === 'assets' ? status : presetStatus)('删除未保存，原项目保留。'); return false; }
      }
      // 删除事务等待期间可能切过画面；只清此刻仍引用被删文件的背景，绝不清后来选中的素材。
      const current = app.getBackground();
      const clearCurrent = type === 'assets' && current.kind === 'asset' && current.id === itemId;
      if (clearCurrent) { epoch += 1; app.clearBackground(); }
      map.delete(itemId); deleting = null; editing = null;
      if (clearCurrent && !isActive) persistActive();
      if (type === 'assets') updateAudioAssets(); render();
      (type === 'assets' ? status : presetStatus)(''); return true;
    });
  }
  async function migrate(data, startEpoch) {
    if (data.meta['migrated-v1']) return;
    let legacy, item = null;
    try { legacy = await app.readLegacyBackground(); }
    catch (error) { warn('旧背景读取失败，尚未标记迁移完成；原件保留，下次刷新会重试：' + error.message); return; }
    if (closed) return;
    if (legacy && legacy.blob) {
      if (assets.size >= MAX_ITEMS && !assets.has('legacy-background-v1')) { warn('素材库已满，旧背景原件保留但暂未迁移；请先删除部分素材后刷新重试。'); return; }
      try {
        const file = legacy.blob, kind = legacy.kind, mime = String(file.type || '').toLowerCase();
        const candidate = { id: 'legacy-background-v1', kind: kind, blob: file, mime: mime };
        if (!safeAsset(candidate)) throw new Error('旧背景格式或大小不符合当前安全限制，原件未删除');
        if (!assets.has(candidate.id) && totalSize() + file.size > MAX_TOTAL) {
          warn('素材库总容量已达 400MB，旧背景暂未迁移；原件保留，请删除部分素材后刷新重试。');
          return; // 不写完成标记，不能制造下次读取会排除原有文件的超额库。
        }
        const metadata = await probe(file, kind, mime, true); // 旧视频不追溯新导入的 3 分钟限制。
        item = assets.get(candidate.id) || Object.assign(candidate, metadata, { name: '原有导入背景', size: file.size, created: Date.now(), durable: true });
      } catch (error) { warn('旧背景未能迁移：' + error.message + '。原始背景仍保留。'); return; }
    }
    if (closed) return;
    const active = item && !data.meta.active && startEpoch === epoch ? { kind: 'asset', id: item.id } : data.meta.active;
    try {
      await transact(['assets','meta'], 'readwrite', function (tx) {
        if (item) tx.objectStore('assets').put(item);
        if (active) tx.objectStore('meta').put(active, 'active'); tx.objectStore('meta').put(true, 'migrated-v1');
      });
    } catch (error) { if (item) item.durable = false; storageError(); }
    if (item && assets.size < MAX_ITEMS) assets.set(item.id, item); data.meta.active = active;
    // 旧 DB 与 localStorage 永不删除；标记未成功提交时，下次仍可重试迁移。
  }
  const ready = (async function () {
    const startEpoch = epoch; let data = { assets: [], presets: [], meta: {} };
    try {
      db = await openDatabase();
      if (closed) { db.close(); db = null; return; }
      db.onversionchange = function () { db.close(); db = null; storageError(); };
      data = await loadDatabase();
      let skipped = 0;
      data.assets.slice(0, MAX_ITEMS).forEach(function (item) {
        try {
          if (safeAsset(item) && totalSize() + item.blob.size <= MAX_TOTAL) assets.set(item.id, Object.assign({}, item, { name: cleanName(item.name) || '未命名素材', size: item.blob.size, durable: true }));
          else skipped += 1;
        } catch (error) { skipped += 1; } // 单条数据异常不等于数据库 I/O 失败，不禁用健康兄弟记录。
      });
      data.presets.slice(0, MAX_PRESETS).forEach(function (item) {
        try {
          if (safePreset(item)) presets.set(item.id, Object.assign({}, item, { name: cleanName(item.name) || '未命名组合', durable: true }));
          else skipped += 1;
        } catch (error) { skipped += 1; }
      });
      if (skipped) warn('已跳过 ' + skipped + ' 项无效或超限记录；原始数据保留，其余素材仍可正常保存。');
    } catch (error) {
      // 读取失败时不再向一个未知现有内容的 DB 写入，避免误覆盖或越过总量限制。
      if (db) { db.close(); db = null; }
      storageError();
    }
    await migrate(data, startEpoch); updateAudioAssets();
    if (!closed && startEpoch === epoch && data.meta.active) {
      const ref = data.meta.active;
      if (ref.kind === 'asset') { const item = assets.get(ref.id); if (item && item.kind !== 'audio') app.setBackground(item); else warn('上次背景素材已丢失，当前显示内置背景；请重新导入。'); }
      else if (ref.kind === 'builtin' && THEMES.indexOf(ref.theme) !== -1) app.setBuiltin(ref.theme);
    }
    render(); status('');
  })().catch(function (error) { storageError(); status('素材库读取失败，仍可临时导入：' + error.message); });
  function recoverCommittedAssets() {
    // BFCache可能恰好冻结在IDB已commit、导入续体尚未更新Map之间。
    // 只补回已落盘但内存缺失的健康素材；不重放active、不替换临时项、不重启计时/声音。
    const resumePage = pageEpoch;
    if (resumeRun && resumeRun.page === resumePage) return resumeRun.promise;
    const run = { page: resumePage, promise: null }; resumeRun = run;
    run.promise = serial(async function () {
      await ready;
      if (closed || !db || resumePage !== pageEpoch) { render(); return; }
      try {
        const data = await loadDatabase();
        if (closed || resumePage !== pageEpoch) return;
        let recovered = 0;
        data.assets.slice(0, MAX_ITEMS).forEach(function (item) {
          try {
            if (assets.has(item.id)) return;
            if (assets.size < MAX_ITEMS && safeAsset(item) && totalSize() + item.blob.size <= MAX_TOTAL) {
              assets.set(item.id, Object.assign({}, item, { name: cleanName(item.name) || '未命名素材', size: item.blob.size, durable: true })); recovered += 1;
            }
          } catch (ignored) { /* 坏记录隔离；不删原记录，也不阻断健康项恢复。 */ }
        });
        if (recovered) { updateAudioAssets(); status('已恢复 ' + recovered + ' 个离开页面前已完成保存的素材'); }
      } catch (error) { warn('返回页面时未能核对已保存素材，当前素材仍保留；请稍后重试或刷新。'); }
      render();
    }).finally(function () { if (resumeRun === run) resumeRun = null; });
    return run.promise;
  }
  function openPicker(inputId) {
    if (importRun) { status('上一批仍在导入/等待视频确认，请先完成或取消，再选择下一批文件。'); return; }
    document.getElementById(inputId).click(); // 保留原生picker同步用户手势。
  }
  document.getElementById('import-background').addEventListener('click', function () { openPicker('file-input'); });
  document.getElementById('import-audio').addEventListener('click', function () { openPicker('audio-file-input'); });
  document.getElementById('audio-file-input').addEventListener('change', function (event) { importFiles(Array.from(event.target.files || []), 'audio'); event.target.value = ''; });
  document.getElementById('preset-save').addEventListener('click', function () { savePreset(document.getElementById('preset-name').value); });
  document.getElementById('preset-name').addEventListener('keydown', function (event) { if (event.key === 'Enter' && !event.repeat && !event.isComposing) { event.preventDefault(); savePreset(event.target.value); } });
  window.addEventListener('lockin-audio-change', updateSelected);
  ['bg-image', 'bg-video'].forEach(function (name) { document.getElementById(name).addEventListener('error', function () { if (app.getBackground().kind === 'asset') status('当前背景无法加载：编码可能不支持，请选择另一素材。'); }); });
  document.getElementById('settings-panel').addEventListener('keydown', function (event) { if (event.repeat && (event.key === 'Enter' || event.code === 'Space') && event.target.closest('button')) event.preventDefault(); });
  window.addEventListener('pagehide', function (event) {
    pageEpoch += 1; if (importRun) importRun.controller.abort(); revokePreviews(); Array.from(mediaProbes).forEach(function (cancel) { cancel(); });
    if (!event.persisted) {
      closed = true;
      if (db) { db.close(); db = null; }
    }
  });
  window.addEventListener('pageshow', function (event) { if (event.persisted) void recoverCommittedAssets(); });
  window.LockInLibrary = Object.freeze({
    ready: ready, importFiles: importFiles, selectBuiltin: selectBuiltin, resetBackground: resetBackground,
    selectAsset: function (assetId) { return selectAsset(assetId, true); }, savePreset: savePreset, applyPreset: applyPreset, updatePreset: updatePreset,
    renameAsset: function (assetId, name) { return rename('assets', assetId, name); }, deleteAsset: function (assetId) { return remove('assets', assetId); },
    renamePreset: function (presetId, name) { return rename('presets', presetId, name); }, deletePreset: function (presetId) { return remove('presets', presetId); },
    getAssets: function () { return Array.from(assets.values(), function (item) { return { id:item.id, name:item.name, kind:item.kind, size:item.size, durable:item.durable }; }); },
    getPresets: function () { return Array.from(presets.values(), function (item) { return { id:item.id, name:item.name, background:Object.assign({}, item.background), track:item.track, volume:item.volume, goal:item.goal, durable:item.durable, unavailable:unavailable(item) }; }); }
  });
}());
