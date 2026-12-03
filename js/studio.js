/* Studio v59: bounded HiDPI preview, independent 2400x1500 vector PNG and scene capture.
 * Logical coordinates and v1 artwork semantics stay 1200x750; never controls timing/media. */
(function () {
  'use strict';
  const app = window.LockInApp;
  if (!app || !document.getElementById('studio-root')) return;
  const VERSION = 1, MAX_ITEMS = 100, MAX_BYTES = 50 * 1024 * 1024;
  const MAX_TEXTS = 20, MAX_STROKES = 100, MAX_POINTS = 20000, WIDTH = 1200, HEIGHT = 750;
  const THEMES = ['stars', 'dusk', 'ocean', 'rain', 'dunes', 'forest'];
  const LABELS = ['深空星野', '熔金暮色', '幽蓝墨海', '雨夜灯影', '静谧沙丘', '幽林深处'];
  const POSTERS = { stars: 'assets/wallpapers/stars-night.jpg', rain: 'assets/wallpapers/rain-night.jpg', dusk: 'assets/video/dusk.jpg', ocean: 'assets/video/ocean.jpg', dunes: 'assets/video/dunes.jpg', forest: 'assets/video/forest.jpg' };
  const MAX_BACKDROP = 2 * 1024 * 1024;
  const OUTPUT_WIDTH = WIDTH * 2, OUTPUT_HEIGHT = HEIGHT * 2, MAX_DPR = 2;
  const BACKDROP_QUALITIES = [.94, .90, .86, .82];
  const GALLERY_BATCH = 12, GALLERY_MEDIA_LIMIT = 18, THUMB_WIDTH = 384, THUMB_HEIGHT = 240;
  // Missing optional module keeps known stored IDs readable, but never renders them with silent substitutes.
  const legacyFamilies = { sans: 'sans-serif', serif: 'serif', mono: 'monospace' };
  const fonts = window.LockInStudioFonts || Object.freeze({
    list: Object.freeze(['sans', 'serif', 'mono'].map((id, i) => Object.freeze({ id, label: ['简洁', '衬线', '等宽'][i], family: legacyFamilies[id], local: false }))),
    has: id => Object.hasOwn(legacyFamilies, id), family: id => legacyFamilies[id] || legacyFamilies.sans,
    state: id => Object.hasOwn(legacyFamilies, id) ? 'system' : 'error',
    ensure: ids => Promise.resolve(Array.from(ids).every(id => Object.hasOwn(legacyFamilies, id)))
  });
  const root = document.getElementById('studio-root'), nav = document.getElementById('studio-nav');
  // Only this developer-owned static template uses innerHTML. User/persisted content uses textContent/value.
  root.innerHTML = `<div class="studio-shell">
    <header class="studio-header"><button type="button" data-action="close" class="studio-close" aria-label="关闭创作与仓库">×</button><span id="studio-heading" class="studio-sr-only">创作与仓库</span>
      <nav class="studio-tabs" aria-label="创作与仓库页面"><button type="button" data-page="editor">创作</button><button type="button" data-page="collection">仓库</button></nav>
      <div class="studio-header-actions"><button type="button" data-action="new" aria-label="新建空白作品，保留背景">新建</button><button type="button" data-action="reset" aria-label="重置全部内容，保留背景">重置</button><button type="button" data-action="save" aria-label="保存作品到仓库并新建空白画布">保存 · 下一张</button><button type="button" data-action="share-draft" aria-label="分享当前画布，不保存或清空">分享</button></div>
      <span id="studio-status" role="status" aria-live="polite" aria-atomic="true"></span>
    </header>
    <p id="studio-warning" role="status" aria-live="polite" aria-atomic="true" hidden></p>
    <aside id="studio-share-ready" class="studio-glass" aria-label="已准备的分享文件" hidden><p id="studio-share-message" role="status" aria-live="polite"></p><div class="studio-actions"><button type="button" data-action="share-ready">打开分享</button><button type="button" data-action="share-download">下载 PNG</button><button type="button" data-action="share-cancel">取消分享</button></div></aside>
    <div class="studio-workspace">
      <figure id="studio-art" hidden><canvas id="studio-canvas" width="1200" height="750" tabindex="0" aria-label="创作画布；墨迹与擦雾可绘画，文字点按放置、拖动已有文字。文字、保存与导出也可用键盘操作"></canvas><div id="studio-text-selection" aria-hidden="true" hidden></div></figure>
      <section data-view="editor" class="studio-editor" aria-label="创作工具"><p id="studio-editor-hint" class="studio-note" aria-live="polite">选一支画笔，或点「文字」写下第一句。</p><div class="studio-tools" role="toolbar" aria-label="绘画工具">
        <button type="button" data-tool="ink" aria-pressed="true" aria-controls="studio-panel-brush" aria-expanded="false">画笔</button><button type="button" data-tool="erase" aria-pressed="false" aria-controls="studio-panel-brush" aria-expanded="false">橡皮</button><button type="button" data-tool="text" aria-pressed="false" aria-controls="studio-panel-text" aria-expanded="false">文字</button><button type="button" data-panel-toggle="background" aria-controls="studio-panel-background" aria-expanded="false">背景</button><button type="button" data-action="undo" aria-label="撤销上一步">↶</button><button type="button" data-action="redo" aria-label="重做上一步">↷</button><button type="button" data-panel-toggle="menu" aria-controls="studio-panel-menu" aria-expanded="false">更多</button>
      </div></section>
      <section data-view="collection" class="studio-page studio-glass" aria-label="本地仓库" hidden><div class="studio-filters" role="group" aria-label="仓库筛选"><button type="button" data-filter="all" aria-pressed="true">全部</button><button type="button" data-filter="diy" aria-pressed="false">我的作品</button><button type="button" data-filter="achievements" aria-pressed="false">成就卡</button></div><div id="studio-catalog" hidden><details><summary>记录与规则</summary><div class="studio-categories"><span>日常 · 规则待配置</span><span>里程碑 · 规则待配置</span><span>节日 · 规则待配置</span><span>情境 · 规则待配置</span></div><p class="studio-note">记录来自真实成功结算，不是正式成就，不倒推历史或完整跨日统计。</p></details></div><div class="studio-gallery-heading"><h2 id="studio-collection-title">我的收藏</h2><p id="studio-collection-subtitle">作品与专注记录</p></div><section id="studio-legacy-section" aria-labelledby="studio-legacy-heading"><h3 id="studio-legacy-heading">我的收藏</h3><div id="studio-saved-items"><div id="studio-list" class="studio-list"></div><div id="studio-gallery-more"><span id="studio-gallery-count" role="status" aria-live="polite" aria-atomic="true"></span><button type="button" data-action="gallery-more" aria-controls="studio-list">加载更多</button><span id="studio-gallery-sentinel" aria-hidden="true"></span></div></div></section><section id="studio-achievement-section" aria-labelledby="studio-achievement-heading" hidden><h3 id="studio-achievement-heading">成就卡</h3><div id="studio-card-records"></div><div id="studio-achievement-host"></div></section></section>
      <section data-view="inspect" class="studio-inspect studio-glass" aria-label="作品详情" hidden><div><h2 id="studio-item-title"></h2><p id="studio-item-info" class="studio-note"></p></div><div class="studio-actions"><button type="button" data-action="back">返回</button><button type="button" data-action="edit">编辑</button><button type="button" data-action="share-item">分享</button><button type="button" data-action="export-item">导出 PNG</button><button type="button" data-action="delete">删除</button></div></section>
      <section data-view="preferences" class="studio-page studio-glass" aria-label="创作偏好" hidden><button type="button" data-page="editor">返回创作</button><h2>邀请偏好</h2><label class="studio-check"><input id="studio-invitations" type="checkbox" checked> 允许「给今天留一笔」邀请（最多每天一次）</label><p class="studio-note">关闭只影响邀请，不停止专注归档，也不影响 DIY 与已存作品。</p><button type="button" data-panel-toggle="info">存储与画面说明</button></section>
    </div>
    <section id="studio-panel-brush" class="studio-context studio-glass" data-panel="brush" aria-label="笔刷设置" hidden><div class="studio-panel-top"><strong id="studio-brush-name">墨迹</strong><button type="button" data-panel-close aria-label="收起笔刷设置">×</button></div><div class="studio-settings-row"><label id="studio-brush-kind-label">笔触<select id="studio-brush-kind"><option value="round">圆头</option><option value="pencil">铅笔</option><option value="marker">荧光笔</option><option value="soft">柔边</option></select></label><label id="studio-ink-color">颜色<input id="studio-color" type="color" value="#ffffff"></label><label>笔宽<input id="studio-width" type="range" min="1" max="96" value="10"></label></div><details id="studio-brush-more"><summary>更多设置</summary><div class="studio-settings-row"><label id="studio-opacity-label">不透明度<input id="studio-opacity" type="range" min="2" max="100" value="100"></label><label id="studio-fog-label" hidden>薄雾<input id="studio-fog" type="range" min="0" max="15" value="8" aria-label="薄雾浓度（百分比）"></label></div></details><p id="studio-brush-help" class="studio-note">落笔绘画；撤销可退回上一步。</p></section>
    <section id="studio-panel-local" class="studio-context studio-glass" data-panel="local" aria-label="局部调整" hidden><div class="studio-panel-top"><strong>局部柔边调整</strong><button type="button" data-panel-close aria-label="收起局部调整">×</button></div><div class="studio-settings-row"><label>调整<select id="studio-local-kind"><option value="dim">压暗</option><option value="tint">染色</option></select></label><label>颜色<input id="studio-local-color" type="color" value="#809bd2"></label><label>笔宽<input id="studio-local-width" type="range" min="1" max="96" value="72"></label><label>强度<input id="studio-local-opacity" type="range" min="2" max="45" value="18"></label></div><p class="studio-note">只在落笔处叠加柔边色层；可用橡皮或撤销移除，不改变原背景。</p></section>
    <section id="studio-panel-text" class="studio-context studio-glass" data-panel="text" aria-label="文字设置" hidden><div class="studio-panel-top"><strong>文字</strong><button type="button" data-panel-close aria-label="收起文字设置">×</button></div><div class="studio-actions studio-text-actions"><button type="button" data-action="add-text">再加一段</button><button type="button" data-action="delete-text" disabled>删除文字</button><span id="studio-text-count"></span></div><div id="studio-text-list" role="group" aria-label="选择文字对象"></div><label>写点什么<textarea id="studio-phrase" maxlength="240" rows="2" placeholder="在这里输入，或点画布上的文字编辑"></textarea></label><div class="studio-settings-row"><label>字号<input id="studio-text-size" type="range" min="12" max="96" value="36"></label><label>颜色<input id="studio-text-color" type="color" value="#ffffff"></label><label>字体<select id="studio-text-font"></select></label></div><div class="studio-font-preview"><span id="studio-font-sample" aria-label="字体样张，不会添加到作品">山川入梦 · Aa 123</span><span id="studio-font-state" role="status" aria-live="polite"></span><button type="button" data-action="font-retry" hidden>重试字体</button></div><details id="studio-text-more"><summary>更多设置</summary><div class="studio-settings-row"><label>横向位置<input id="studio-text-x" type="range" min="0" max="100" value="12"></label><label>纵向位置<input id="studio-text-y" type="range" min="0" max="100" value="45"></label><label>句子来源<select id="studio-quote"><option value="own">自己写</option><option value="abstract" disabled>抽象整活（未配置）</option><option value="classic" disabled>经典引文（未配置）</option></select></label></div><p id="studio-quote-guidance" class="studio-note"></p></details></section>
    <section id="studio-panel-menu" class="studio-context studio-glass" data-panel="menu" aria-label="更多创作选项" hidden><div class="studio-panel-top"><strong>更多</strong><button type="button" data-panel-close aria-label="收起更多选项">×</button></div><div class="studio-editor-options"><div class="studio-actions"><button type="button" data-tool="scratch" aria-pressed="false" aria-controls="studio-panel-brush" aria-expanded="false">擦雾</button><button type="button" data-tool="local" aria-pressed="false" aria-controls="studio-panel-local" aria-expanded="false">局部调色</button><button type="button" data-panel-toggle="picture" aria-controls="studio-panel-picture" aria-expanded="false">时间</button><button id="studio-export" type="button" data-action="export-draft">导出 PNG</button></div><label>仓库名称（不画在作品上）<input id="studio-title" maxlength="64" autocomplete="off" placeholder="可留空"></label></div><div class="studio-actions"><button type="button" data-page="preferences">偏好</button><button type="button" data-panel-toggle="info">说明</button></div></section>
    <section id="studio-panel-background" class="studio-context studio-glass" data-panel="background" aria-label="背景选择" hidden><div class="studio-panel-top"><strong>背景</strong><button type="button" data-panel-close aria-label="收起背景选择">×</button></div><p id="studio-background-current" class="studio-note" aria-live="polite"></p><div class="studio-actions"><button type="button" data-action="use-current">当前场景快照</button><button type="button" data-action="import-image">选择图片</button><input id="studio-image-file" type="file" accept="image/png,image/jpeg,image/webp" hidden></div><div class="studio-settings-row"><label>内置海报<select id="studio-scene" aria-label="选择内置静态海报（选择后点应用）"></select></label><button type="button" data-action="use-poster">应用海报</button></div><div class="studio-settings-row"><label>纯色<input id="studio-background-color" type="color" value="#263241"></label><button type="button" data-action="use-solid">应用纯色</button><button type="button" data-action="use-transparent">透明</button></div><p class="studio-note">只换作品底图，保留内容，可撤销。图片限 PNG / JPEG / WebP、20MiB / 2500万像素。</p></section>
    <section id="studio-panel-picture" class="studio-context studio-glass" data-panel="picture" aria-label="可选日期与时间" hidden><div class="studio-panel-top"><strong>日期 · 时间</strong><button type="button" data-panel-close aria-label="收起时间设置">×</button></div><label class="studio-check"><input id="studio-time-enabled" type="checkbox">添加此刻日期与时间</label><div id="studio-time-preview" aria-label="静态时间样式预览，不会自动添加到作品" hidden></div><p id="studio-time-state" class="studio-note" role="status" aria-live="polite"></p><div class="studio-settings-row"><label>排版<select id="studio-time-format"><option value="stacked">日期 / 时间 · 双行</option><option value="inline">日期 + 时间 · 单行</option><option value="time">仅时间</option></select></label><label>字体<select id="studio-time-font"></select></label></div><div class="studio-settings-row"><label>字号<input id="studio-time-size" type="range" min="12" max="96" value="48"></label><label>颜色<input id="studio-time-color" type="color" value="#ffffff"></label></div><div class="studio-actions"><button type="button" data-action="refresh-time">更新为此刻</button><button type="button" data-action="time-font-retry" hidden>重试字体</button></div><details id="studio-time-more"><summary>位置</summary><div class="studio-settings-row"><label>横向<input id="studio-time-x" type="range" min="0" max="100" value="76"></label><label>纵向<input id="studio-time-y" type="range" min="0" max="100" value="12"></label></div></details></section>
    <section id="studio-panel-info" class="studio-context studio-glass" data-panel="info" aria-label="画面与存储说明" hidden><div class="studio-panel-top"><strong>画面与存储</strong><button type="button" data-panel-close aria-label="收起说明">×</button></div><p id="studio-image-state" class="studio-note"></p><p id="studio-draft-state" class="studio-note"></p><p class="studio-note">宋韵 / 毛笔 / 行草 / 雅宋为本地中文字体，细手写·繁体（基于辰宇落雁）为繁体取向的细手写（不是完整简繁字库），悠哉·细手写使用原版 Light 全字库（含模型辅助补字与部分日式字形），英文手写主要覆盖拉丁字母；缺字由浏览器后备字体显示，不自动转换繁简，不承诺所有繁体或生僻字。<a href="assets/fonts/SOURCES.html" target="_blank" rel="noopener">字体来源、字符覆盖与完整许可</a>。字体未就绪时不导出替代字形，可在文字面板重试。</p><p class="studio-note">界面透出你已选择的实时背景。新作品读取已就绪图片、视频当前帧或场景画布，保存 2400×1500 静态底图（优先高质量 JPEG，最多 2MiB dataURL，超限会明确失败并保留原底图）；不是整页截图。旧 1200×750 底图只读保留，不会自动重采样或补出原图细节。预览按显示尺寸 / DPR（最高 2）绘制，最多 2400×1500；PNG 与分享独立以 2400×1500 重绘文字和笔迹，不受预览大小影响。保留 cover 裁切与可读取的自定义亮度 / 缩放，CSS 雾玻璃、天气和光晕的合成不保证逐像素相同。不会更换或暂停原背景。</p><p class="studio-note">标题只作仓库名称；画面与 PNG 不附签名、注释或默认文字。擦雾在选用后启用一层可调薄雾。句子池尚未接入，不会代填内容。圆头、铅笔、荧光笔与柔边为不同的绘制近似。最多 100 笔 / 20000 点；撤销最多 30 步 / 8MiB。</p><p class="studio-note">仅本地：100 张卡 / 50MiB（含草稿、底图副本）；清理网站数据会删除作品，请导出备份。浏览器 / 地址间不互通，不支持多标签并发编辑，无账号或云同步，不请求持久化权限。专注记录不是正式成就，也不是完整跨日统计；合展尚未实现。</p></section>
  </div>`;
  root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-labelledby', 'studio-heading'); root.tabIndex = -1;
  const $ = selector => root.querySelector(selector);
  fonts.list.forEach(face => { const option = document.createElement('option'); option.value = face.id; option.textContent = face.label; option.style.fontFamily = fonts.family(face.id); $('#studio-text-font').appendChild(option); });
  for (const id of ['serif', 'noto-serif', 'xiaowei', 'chenyuluoyan', 'yozai', 'caveat', 'mono', 'sans']) { const face = fonts.list.find(face => face.id === id); if (!face) continue; const option = document.createElement('option'); option.value = id; option.textContent = face.label; option.style.fontFamily = fonts.family(id); $('#studio-time-font').appendChild(option); }
  const safeContext = target => { try { return target.getContext('2d'); } catch (_) { return null; } };
  const canvas = $('#studio-canvas'), context = safeContext(canvas);
  // Exactly three shared Studio canvases, each <=2400x1500: <=10.8MP / 43.2MB raw RGBA.
  // Native encoders/decoded sources have additional memory. Fog doubles as serialized capture scratch.
  // No continuous frame loop; every resize/paint/capture owns renderQueue through encoding.
  const fog = document.createElement('canvas'); fog.width = WIDTH; fog.height = HEIGHT;
  const fogContext = safeContext(fog);
  const paint = document.createElement('canvas'); paint.dataset.studioBuffer = 'paint'; paint.width = WIDTH; paint.height = HEIGHT;
  const paintContext = safeContext(paint);
  let rendererFailed = !paintContext || !window.LockInStudioBrushes || typeof window.LockInStudioBrushes.drawStroke !== 'function';
  const receipt = document.createElement('section'); receipt.id = 'studio-receipt'; receipt.hidden = true;
  receipt.setAttribute('aria-label', '本次专注结果');
  receipt.innerHTML = '<p id="studio-receipt-text" role="status"></p><p>给今天留一笔？（每天最多一次）</p><div><button type="button" data-receipt="view">查看记录</button><button type="button" data-receipt="create">去创作</button><button type="button" data-receipt="close">关闭邀请</button><button type="button" data-receipt="disable">永久关闭邀请</button></div>';
  document.body.appendChild(receipt);
  const notice = document.getElementById('studio-notice');
  let dbPromise, queue = Promise.resolve(), items = [], draft = null, preferences = { invitations: true, lastDay: '' };
  let page = 'editor', filter = 'all', selected = null, editId = null, artwork = null;
  let suspended = false, cardsMount = Promise.resolve(false);
  let dirty = false, revision = 0, draftTimer = 0, pendingDraft = null, corruptDraft = false;
  let tool = 'ink', activeStroke = null, redo = [], history = [], actionGroup = '', gestureBefore = null, gestureHistory = null, drawing = false, painting = 0;
  let opened = false, closing = false, saving = false, previousFocus = null, inertState = [], generation = 0, ending = 0, viewEpoch = 0;
  let image = null, imageKey = '', imageReady = false, imageFailed = false, imageLoad = 0, imageTimer = 0, exporting = false;
  let selectedTextId = null, sourceCancel = null;
  const stateSelections = new WeakMap();
  let receiptId = '', archiveJobs = new Map();
  let panel = '', presentationOwned = false, textDrag = null, captureEpoch = 0, captureTask = null, imagePromise = Promise.resolve(false), imageResolve = null;
  const warnings = new Map(), failedArchives = new Set();
  let archiveOverflow = false;
  let galleryEpoch = 0, galleryCancel = null, galleryYield = null, thumbnailEncoding = null;
  let gallerySession = null, galleryWorker = false, galleryActiveJob = null, galleryReturnPosition = null;
  const galleryURLs = new Set();
  let fontWait = null, sampleEpoch = 0, timeSampleEpoch = 0;
  let renderQueue = Promise.resolve(), preparedShare = null, shareEpoch = 0, nativePNG = null;
  const downloadURLs = new Set();
  // A UI timeout cannot cancel a native encoder. Keep all three buffers immutable until its
  // actual callback/throw; queued work fails explicitly rather than hanging or stealing scratch.
  function serializeRender(work) { const next = renderQueue.then(() => { if (nativePNG) throw new Error('上次 PNG 原生编码尚未结束，缓冲区仍受保护；请稍后重试，或重新打开页面'); return work(); }); renderQueue = next.catch(() => {}); return next; }
  const clone = value => JSON.parse(JSON.stringify(value));
  const validString = (value, max) => typeof value === 'string' && value.length <= max;
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const byteSize = value => new TextEncoder().encode(JSON.stringify(value)).byteLength;
  const dayKey = stamp => { const d = new Date(stamp); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const duration = ms => Math.floor(ms / 60000) + '分 ' + Math.floor(ms % 60000 / 1000) + '秒';
  const errorText = error => /quota|cap|limit|上限|空间/i.test(String(error && (error.name + ' ' + error.message))) ? '本地配额或仓库上限不足（100 项 / 50MiB，含草稿），旧记录未覆盖。' : '本地存储不可用、超时或数据损坏；旧记录未覆盖。';
  function status(text) { $('#studio-status').textContent = text; $('#studio-status').classList.toggle('studio-status-error', /失败|无法|上限|已达|切换已取消|超时|未提交/.test(text)); }
  function warning(text, category = 'storage') { if (text) warnings.set(category, text); else warnings.delete(category); const combined = Array.from(warnings.values()).join(' '); $('#studio-warning').textContent = combined; $('#studio-warning').hidden = !combined; notice.textContent = combined; notice.hidden = opened || !combined; }
  function transient(text) { notice.textContent = text; notice.hidden = !text; }
  function validArtwork(value) {
    if (!value || value.version !== VERSION || !THEMES.includes(value.scene) || !validString(value.title, 64) || !validString(value.phrase, 240) || !['own', 'abstract', 'classic'].includes(value.quoteSource) || !Array.isArray(value.strokes) || value.strokes.length > MAX_STROKES) return false;
    if (value.backdrop !== undefined && !validBackdrop(value.backdrop)) return false;
    if (value.background === 'image' && (!value.backdrop || value.backdrop.kind !== 'custom-image')) return false;
    if (value.background !== undefined && !['current', 'poster', 'solid', 'transparent', 'image'].includes(value.background)) return false;
    if ((value.background === 'solid' || value.backgroundColor !== undefined) && !/^#[0-9a-f]{6}$/i.test(value.backgroundColor)) return false;
    if (value.time !== undefined && !validTime(value.time)) return false;
    if (value.text !== undefined && !validText(value.text)) return false;
    if (value.texts !== undefined && (!Array.isArray(value.texts) || value.texts.length > MAX_TEXTS || new Set(value.texts.map(t => t && t.id)).size !== value.texts.length || !value.texts.every(t => t && validString(t.id, 100) && t.id && validString(t.phrase, 240) && ['own', 'abstract', 'classic'].includes(t.quoteSource) && validText(t)))) return false;
    if (value.fog !== undefined && (!finite(value.fog) || value.fog < 0 || value.fog > .15)) return false;
    let points = 0;
    return value.strokes.every(stroke => {
      if (!stroke || !['ink', 'scratch', 'erase', 'dim', 'tint'].includes(stroke.tool) || !/^#[0-9a-f]{6}$/i.test(stroke.color) || !finite(stroke.width) || stroke.width < 1 || stroke.width > 96 || !Array.isArray(stroke.points) || !stroke.points.length) return false;
      if (stroke.brush !== undefined && !['round', 'pencil', 'marker', 'soft'].includes(stroke.brush)) return false;
      if (stroke.renderVersion !== undefined && (stroke.renderVersion !== 2 || stroke.tool !== 'ink' || !['pencil', 'marker'].includes(stroke.brush))) return false;
      if (stroke.opacity !== undefined && (!finite(stroke.opacity) || stroke.opacity < .02 || stroke.opacity > (['dim', 'tint'].includes(stroke.tool) ? .45 : 1))) return false;
      if (stroke.pressures !== undefined && (!Array.isArray(stroke.pressures) || stroke.pressures.length !== stroke.points.length || !stroke.pressures.every(n => finite(n) && n >= 0 && n <= 1))) return false;
      points += stroke.points.length;
      return points <= MAX_POINTS && stroke.points.every(p => Array.isArray(p) && p.length === 2 && p.every(n => finite(n) && n >= 0 && n <= 1));
    });
  }
  function validRecord(record) {
    if (!record || !validString(record.id, 160) || !record.id || !finite(record.endedAt) || record.endedAt <= 0 || !finite(new Date(record.endedAt).getTime()) || !finite(record.elapsedMs) || record.elapsedMs <= 0 || record.elapsedMs > 366 * 86400000 || !record.days || typeof record.days !== 'object' || Array.isArray(record.days)) return false;
    const keys = Object.keys(record.days); if (!keys.length || keys.length > 368) return false;
    let total = 0;
    for (const key of keys) { if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || !finite(record.days[key]) || record.days[key] < 0 || record.days[key] > 86400000) return false; total += record.days[key]; }
    return Math.abs(total - record.elapsedMs) <= 2;
  }
  function validItem(value) {
    if (!value || value.version !== VERSION || !validString(value.id, 180) || !value.id || !finite(value.createdAt) || !finite(value.updatedAt) || !finite(new Date(value.createdAt).getTime()) || !finite(new Date(value.updatedAt).getTime())) return false;
    if (value.kind === 'diy') return validArtwork(value.artwork);
    return value.kind === 'focus' && value.source === 'core-settlement' && validRecord(value.record) && value.id === 'focus:' + value.record.id;
  }
  function validDraft(value) { return value && value.id === 'current' && value.version === VERSION && finite(value.updatedAt) && (value.editId === null || validString(value.editId, 180)) && (value.selectedTextId === undefined || value.selectedTextId === null || validString(value.selectedTextId, 100)) && validArtwork(value.artwork); }
  function serial(work) { const next = queue.then(work); queue = next.catch(() => {}); return next; }
  function database() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      let request, finished = false;
      const timer = setTimeout(() => fail(new Error('IndexedDB open timeout')), 5000);
      function fail(error) { if (finished) return; finished = true; clearTimeout(timer); reject(error); }
      try { request = indexedDB.open('lockin-studio', VERSION); } catch (error) { fail(error); return; }
      request.onupgradeneeded = () => { if (finished) { request.transaction.abort(); return; } const db = request.result; db.createObjectStore('items', { keyPath: 'id' }); db.createObjectStore('drafts', { keyPath: 'id' }); db.createObjectStore('meta'); };
      request.onblocked = () => fail(new Error('IndexedDB blocked; close other Studio tabs'));
      request.onerror = () => fail(request.error || new Error('IndexedDB open failed'));
      request.onsuccess = () => { const db = request.result; if (finished) { db.close(); return; } finished = true; clearTimeout(timer); db.onversionchange = () => { db.close(); dbPromise = null; warning('创作数据库版本已变化，请关闭其他标签页后重开；未保存内容仍在本页。'); }; resolve(db); };
    }).catch(error => { dbPromise = null; throw error; });
    return dbPromise;
  }
  async function transaction(stores, mode, work) {
    const db = await database();
    return new Promise((resolve, reject) => {
      let tx, result, failed = false, cause;
      const timer = setTimeout(() => { cause = new Error('IndexedDB transaction timeout'); try { tx.abort(); } catch (_) {} fail(cause); }, 8000);
      function fail(error) { if (failed) return; failed = true; clearTimeout(timer); reject(error || cause || new Error('IndexedDB aborted')); }
      try { tx = db.transaction(stores, mode); tx.oncomplete = () => { if (!failed) { clearTimeout(timer); resolve(result); } }; tx.onabort = () => fail(cause || tx.error); tx.onerror = () => {}; work(tx, value => { result = value; }, error => { cause = error; tx.abort(); }); }
      catch (error) { cause = error; if (tx) { try { tx.abort(); } catch (_) {} } fail(error); }
    });
  }
  function requestResult(tx, store, key, callback) { const request = key === undefined ? tx.objectStore(store).getAll() : tx.objectStore(store).get(key); request.onsuccess = () => callback(request.result); }
  function cappedWrite(tx, change, draftValue, set, abort) {
    let all, drafts;
    function apply() {
      if (!all || !drafts) return;
      try { const next = all.filter(value => !value || value.id !== (change && change.id)); if (change) next.push(change); const nextDrafts = draftValue === undefined ? drafts : [draftValue]; if (next.length > MAX_ITEMS || byteSize(next) + byteSize(nextDrafts) > MAX_BYTES) throw new Error('cap limit'); if (change) tx.objectStore('items').put(change); if (draftValue !== undefined) tx.objectStore('drafts').put(draftValue); set(change || draftValue); }
      catch (error) { abort(error); }
    }
    requestResult(tx, 'items', undefined, values => { all = values; apply(); }); requestResult(tx, 'drafts', undefined, values => { drafts = values; apply(); });
  }
  function blankArtwork() { const background = app.getBackground(), current = document.querySelector('.theme-pill[aria-pressed="true"]'); return { version: VERSION, scene: background.kind === 'builtin' && THEMES.includes(background.theme) ? background.theme : current && THEMES.includes(current.dataset.theme) ? current.dataset.theme : THEMES[0], background: 'current', title: '', phrase: '', quoteSource: 'own', texts: [], strokes: [] }; }
  function blankWithBackground(source = artwork) { const next = blankArtwork(); if (source) { next.scene = source.scene; next.background = source.background || 'poster'; for (const key of ['backdrop', 'backgroundColor']) if (source[key] !== undefined) next[key] = clone(source[key]); } return next; }
  function hasContent(art) { return !!(art.title.trim() || textObjects(art).some(t => t.phrase.trim()) || art.strokes.length || fogAmount(art) || art.time && art.time.enabled); }
  function draftSnapshot() { const copied = clone(artwork); copied.strokes.forEach(stroke => { delete stroke.pointerId; }); return { id: 'current', version: VERSION, updatedAt: Date.now(), editId, selectedTextId, artwork: copied }; }
  function updateDraftLabel() { $('#studio-draft-state').textContent = dirty ? '草稿尚未提交；请勿刷新。' : draft ? '草稿已存于本地。' : '修改后自动保存草稿。'; }
  function changed() { if (!artwork) return; clearPreparedShare(); syncEditorHint(); ensureTexts(); mirrorLegacyText(); revision++; dirty = true; boundHistory(); syncUndo(); clearTimeout(draftTimer); updateDraftLabel(); draftTimer = setTimeout(() => { draftTimer = 0; flushDraft().catch(() => {}); }, 550); schedulePaint(); }
  function flushDraft() {
    clearTimeout(draftTimer); draftTimer = 0;
    // A lifecycle flush during save/new/edit must observe the completed replacement,
    // not queue an older snapshot behind the transaction that installs the next draft.
    if (saving) return queue.then(() => dirty ? flushDraft() : true);
    if (!dirty || !artwork) return pendingDraft || Promise.resolve(true);
    if (corruptDraft) { warning('原自动草稿损坏并已保留；当前修改仅在本页。请先导出，再点击「新建作品」并确认替换损坏草稿。', 'data'); return Promise.reject(new Error('corrupt draft retained')); }
    const snapshot = draftSnapshot(), capturedRevision = revision;
    if (!validDraft(snapshot)) { warning('草稿格式或上限无效，尚未保存；请修正后重试。'); return Promise.reject(new Error('invalid draft')); }
    const operation = serial(() => transaction(['items', 'drafts'], 'readwrite', (tx, set, abort) => cappedWrite(tx, null, snapshot, set, abort))).then(() => { draft = clone(snapshot); if (revision === capturedRevision) dirty = false; updateDraftLabel(); if (!dirty) { warning(''); if (!$('#studio-status').classList.contains('studio-status-error')) status('草稿已存'); } return true; }).catch(error => { warning(errorText(error) + ' 当前草稿仅在本页；请导出或重试，勿刷新。'); throw error; });
    pendingDraft = operation; operation.finally(() => { if (pendingDraft === operation) pendingDraft = null; }).catch(() => {}); return operation;
  }
  async function protectDraft() { finishStroke(); if (!dirty && !pendingDraft) return true; try { await flushDraft(); if (dirty) return protectDraft(); return true; } catch (_) { return false; } }
  function quoteGuidance() { const source = $('#studio-quote').value; $('#studio-quote-guidance').textContent = source === 'own' ? '自己写：文字可编辑；Enter 换行，点按画布放置。' : (source === 'abstract' ? '抽象整活' : '经典引文') + '池为空，不代填内容；可直接输入，自动切回「自己写」。'; $('#studio-phrase').readOnly = false; }
  function syncEditorHint() { if (!artwork) return; $('#studio-editor-hint').textContent = !hasContent(artwork) ? '选一支画笔，或点「文字」写下第一句。' : tool === 'text' ? '点文字直接编辑；拖动调整位置。' : '随手落笔 · 保存后开始下一张。'; }
  function syncEditor() { if (!artwork) return; syncEditorHint(); reconcileSelection(); $('#studio-title').value = artwork.title; syncTextControls(); $('#studio-scene').value = artwork.scene; $('#studio-fog').value = fogAmount(artwork) * 100; syncTimeControls(); if (artwork.backgroundColor) $('#studio-background-color').value = artwork.backgroundColor; syncBackground(); updateDraftLabel(); syncUndo(); }
  function syncBackground() { if (!artwork) return; const kind = artwork.background || 'poster'; $('#studio-background-current').textContent = '当前：' + (kind === 'solid' ? '纯色 ' + artwork.backgroundColor : kind === 'transparent' ? '透明' : kind === 'image' ? '自选图片' : kind === 'current' ? '场景快照' + (artwork.backdrop ? '' : '（尚未读取）') : LABELS[THEMES.indexOf(artwork.scene)] + '海报'); for (const [action, matches] of [['use-current', kind === 'current' && !!artwork.backdrop], ['import-image', kind === 'image'], ['use-poster', kind === 'poster'], ['use-solid', kind === 'solid'], ['use-transparent', kind === 'transparent']]) $('[data-action="' + action + '"]').setAttribute('aria-pressed', String(matches)); canvas.classList.toggle('studio-transparent', kind === 'transparent'); }
  function guard() { if (['records-root', 'achievement-root'].some(id => { const layer = document.getElementById(id); return layer && !layer.hidden && !(id === 'achievement-root' && root.contains(layer)); })) { transient('请先关闭记录或当前面板。'); return false; } const focus = app.getFocus(); if (focus.state === 'focus' || focus.recovery || focus.editing) { transient(focus.recovery ? '请先完成计时恢复决定，再打开创作 / 仓库。' : focus.editing ? '请先退出时钟布局调整，再打开创作 / 仓库。' : '正在专注；请先暂停或结束，再打开创作 / 仓库。'); return false; } return true; }
  function setInert() { inertState = [document.getElementById('app'), nav, document.getElementById('today-total')].filter(Boolean).map(element => [element, element.hasAttribute('inert')]); inertState.forEach(([element]) => { element.setAttribute('inert', ''); }); }
  function restoreInert() { inertState.forEach(([element, was]) => { if (!was) element.removeAttribute('inert'); }); inertState = []; }
  function hideReceipt() { receipt.hidden = true; }
  function restorableFocus(element) {
    if (!element || !element.isConnected || element.disabled || element.closest('[hidden], [inert]') || !element.matches('button, a[href], input, select, textarea, [tabindex]')) return false;
    const style = getComputedStyle(element);
    return style.display !== 'none' && style.visibility !== 'hidden';
  }
  function restoreStudioFocus() {
    const fallback = nav.querySelector('[data-studio-open="' + (page === 'editor' ? 'editor' : 'collection') + '"]');
    const target = restorableFocus(previousFocus) ? previousFocus : fallback;
    if (restorableFocus(target)) target.focus({ preventScroll: true });
  }
  function presentation(show) { if (show && !document.body.classList.contains('studio-open')) { document.body.classList.add('studio-open'); presentationOwned = true; } else if (!show && presentationOwned) { document.body.classList.remove('studio-open'); presentationOwned = false; } }
  function showPanel(name = '') { panel = panel === name ? '' : name; root.querySelectorAll('[data-panel]').forEach(section => { section.hidden = section.dataset.panel !== panel; }); root.querySelectorAll('[data-panel-toggle]').forEach(button => button.setAttribute('aria-expanded', String(button.dataset.panelToggle === panel))); root.querySelectorAll('[data-tool]').forEach(button => button.setAttribute('aria-expanded', String(button.dataset.tool === tool && panel === (tool === 'text' ? 'text' : tool === 'local' ? 'local' : 'brush')))); }
  function closePanel() { panel = ''; root.querySelectorAll('[data-panel]').forEach(section => { section.hidden = true; }); root.querySelectorAll('[aria-expanded]').forEach(button => button.setAttribute('aria-expanded', 'false')); }
  async function open(view) { if (!guard()) return false; await ready; if (!guard()) return false; notice.hidden = true; if (opened) return switchPage(view || 'editor'); generation++; hideReceipt(); previousFocus = document.activeElement; opened = true; root.hidden = false; setInert(); presentation(true); closePanel(); if (!artwork) { artwork = draft ? clone(draft.artwork) : blankArtwork(); editId = draft ? draft.editId : null; selectedTextId = draft && draft.selectedTextId || null; syncEditor(); } await switchPage(view || 'editor'); if (opened) root.focus({ preventScroll: true }); return true; }
  async function close() { if (!opened || closing || exporting || saving) return false; closing = true; unmountCards(); invalidateSource(); const saved = await protectDraft(); if (!saved && !window.confirm('草稿未能保存，关闭后本页仍保留，但刷新会丢失。仍关闭？')) { closing = false; if (page === 'collection') mountCards(); return false; } opened = false; generation++; clearPreparedShare(); cancelGallery(); stopGalleryTheme(); root.hidden = true; closePanel(); presentation(false); restoreInert(); closing = false; notice.hidden = !warnings.size; restoreStudioFocus(); return true; }
  async function switchPage(view) {
    if (!opened || exporting || saving || !['editor', 'collection', 'preferences', 'inspect'].includes(view)) return false;
    const token = ++viewEpoch;
    if (page === 'editor' && view !== 'editor' && !await protectDraft()) { status('切换已取消：草稿保存失败，请先导出或重试。'); return false; }
    if (!opened || token !== viewEpoch) return false;
    const returningGallery = page === 'inspect' && view === 'collection' ? galleryReturnPosition : null;
    if (page === 'collection' && view === 'inspect') galleryReturnPosition = rememberGalleryPosition();
    else if (view !== 'inspect') galleryReturnPosition = null;
    if (view !== 'collection') unmountCards();
    if (view !== 'editor') invalidateSource(); cancelGallery(); if (view !== 'collection') stopGalleryTheme(); clearPreparedShare(); page = view; closePanel(); root.dataset.page = view;
    root.querySelectorAll('[data-view]').forEach(section => { section.hidden = section.dataset.view !== view; }); root.querySelectorAll('[data-page]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.page === view))); $('#studio-art').hidden = !['editor', 'inspect'].includes(view);
    for (const action of ['new', 'reset', 'save', 'share-draft']) $('[data-action="' + action + '"]').hidden = view !== 'editor'; $('.studio-editor-options').hidden = view !== 'editor';
    if (view === 'collection') { renderCollection(); restoreGalleryPosition(returningGallery); } if (view === 'editor') { syncEditor(); if (!draft && !captureTask && !artwork.backdrop && (!artwork.background || artwork.background === 'current') && !editId && !hasContent(artwork) && !corruptDraft) useCurrentBackground(false); else loadImage(artwork); }
    if (view === 'inspect' && selected) { $('#studio-item-title').textContent = itemTitle(selected); $('#studio-item-info').textContent = selected.kind === 'focus' ? '专注卡 · ' + new Date(selected.record.endedAt).toLocaleString() + ' · ' + duration(selected.record.elapsedMs) : new Date(selected.updatedAt).toLocaleString(); $('[data-action="edit"]').hidden = selected.kind !== 'diy'; $('[data-action="delete"]').hidden = false; if (selected.kind === 'diy') loadImage(selected.artwork); }
    schedulePaint(); return true;
  }
  function itemTitle(item) { return item.kind === 'focus' ? '专注卡 · ' + duration(item.record.elapsedMs) : item.artwork.title || 'DIY'; }
  // Append only a small metadata batch. At most eighteen near-viewport thumbnails and
  // one source decode/encode are retained; offscreen cards keep their layout, not media.
  // Async jobs require the saved object, session AND per-card media revision to match.
  function cancelGallery() {
    galleryEpoch++;
    const session = gallerySession; gallerySession = null;
    if (session) {
      if (session.observer) session.observer.disconnect();
      clearTimeout(session.timer);
      gallery.removeEventListener('scroll', session.onScroll);
      window.removeEventListener('resize', session.onResize);
      session.jobs.forEach(releaseThumbnail);
    }
    if (galleryCancel) galleryCancel();
    if (galleryYield) galleryYield();
    galleryURLs.forEach(url => URL.revokeObjectURL(url)); galleryURLs.clear();
    window.LockInAchievementCards?.releaseWarehouseCards();
  }
  function resizeBuffers(width, height) { for (const buffer of [canvas, fog, paint]) { buffer.width = width; buffer.height = height; } }
  function galleryPause() { return new Promise(resolve => { const done = () => { clearTimeout(timer); if (galleryYield === done) galleryYield = null; resolve(); }; const timer = setTimeout(done, 0); galleryYield = done; }); }
  function galleryAwait(promise) {
    return new Promise((resolve, reject) => {
      let done = false;
      const cancel = () => finish(false, new Error('缩略图任务已取消'));
      const finish = (ok, value) => { if (done) return; done = true; if (galleryCancel === cancel) galleryCancel = null; (ok ? resolve : reject)(value); };
      galleryCancel = cancel; Promise.resolve(promise).then(value => finish(true, value), error => finish(false, error));
    });
  }
  function galleryImage(key) {
    return new Promise((resolve, reject) => {
      const candidate = new Image(); let done = false;
      const cancel = () => finish(new Error('缩略图读取已取消'));
      const finish = error => { if (done) return; done = true; clearTimeout(timer); candidate.onload = candidate.onerror = null; if (galleryCancel === cancel) galleryCancel = null; if (error) { candidate.src = ''; reject(error); } else resolve(candidate); };
      const timer = setTimeout(() => finish(new Error('底图读取超时')), 1800);
      galleryCancel = cancel; candidate.onload = () => finish(candidate.naturalWidth > 0 && candidate.naturalHeight > 0 ? null : new Error('底图尺寸无效'));
      candidate.onerror = () => finish(new Error('底图无法读取')); candidate.src = key;
    });
  }
  function recordTile(record) {
    const tile = document.createElement('div'); tile.className = 'studio-record-tile';
    const label = document.createElement('span'), amount = document.createElement('strong'), date = document.createElement('time');
    label.textContent = '专注卡'; amount.textContent = duration(record.elapsedMs); date.dateTime = new Date(record.endedAt).toISOString(); date.textContent = new Date(record.endedAt).toLocaleDateString();
    tile.append(label, amount, date); return tile;
  }
  // Gallery chrome follows the LIVE scene, never a saved artwork/draft scene. Semantic
  // tints only: no pixel extraction, source reads, media controls or animation observer.
  const gallery = $('[data-view="collection"]');
  let galleryThemeObserver = null;
  function syncGalleryTheme() {
    let current = null;
    try { current = app.getBackground(); } catch (_) { /* DOM remains a read-only fallback. */ }
    const custom = document.getElementById('bg-custom');
    const isCustom = !!(custom && custom.classList.contains('active')) || !!(current && ['asset', 'image', 'video', 'custom-image', 'custom-video'].includes(current.kind));
    const visibleTheme = document.documentElement.dataset.theme;
    const theme = isCustom ? 'custom' : THEMES.includes(visibleTheme) ? visibleTheme : current && current.kind === 'builtin' && THEMES.includes(current.theme) ? current.theme : 'neutral';
    if (gallery.dataset.galleryTheme !== theme) gallery.dataset.galleryTheme = theme;
  }
  function stopGalleryTheme() {
    if (galleryThemeObserver) galleryThemeObserver.disconnect();
    galleryThemeObserver = null;
  }
  function watchGalleryTheme() {
    syncGalleryTheme();
    if (galleryThemeObserver || typeof MutationObserver !== 'function') return;
    galleryThemeObserver = new MutationObserver(() => { if (opened && page === 'collection') syncGalleryTheme(); });
    galleryThemeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const custom = document.getElementById('bg-custom');
    if (custom) galleryThemeObserver.observe(custom, { attributes: true, attributeFilter: ['class'] });
  }
  function liveGallery(session) { return !!session && gallerySession === session && opened && page === 'collection' && session.epoch === galleryEpoch; }
  // Detail navigation releases media, but must not lose the continuous list's place.
  // Store only view metadata, never a Blob, image or another copy of the artwork.
  function rememberGalleryPosition() {
    const session = gallerySession; if (!liveGallery(session)) return null;
    const box = gallery.getBoundingClientRect();
    const cards = Array.from($('#studio-list').querySelectorAll('.studio-gallery-card'));
    const anchor = cards.find(card => { const rect = card.getBoundingClientRect(); return rect.height > 0 && rect.bottom > box.top && rect.top < box.bottom; });
    const focused = document.activeElement?.closest('.studio-gallery-card');
    return { filter, shown: session.shown, scrollTop: gallery.scrollTop, anchorId: anchor ? anchor.dataset.cardId : '', anchorOffset: anchor ? anchor.getBoundingClientRect().top - box.top : 0, focusId: focused?.dataset.cardId || selected?.id || '' };
  }
  function restoreGalleryPosition(saved) {
    const session = gallerySession; if (!saved || saved.filter !== filter || !liveGallery(session)) return;
    const anchorIndex = session.visible.findIndex(item => item.id === saved.anchorId);
    const count = Math.min(session.visible.length, Math.max(saved.shown, anchorIndex + 1));
    if (count > session.shown) appendGallery(session, count - session.shown);
    gallery.scrollTop = saved.scrollTop;
    const cards = Array.from($('#studio-list').querySelectorAll('.studio-gallery-card'));
    const anchor = cards.find(card => card.dataset.cardId === saved.anchorId);
    if (anchor && anchor.getBoundingClientRect().height > 0) gallery.scrollTop += anchor.getBoundingClientRect().top - gallery.getBoundingClientRect().top - saved.anchorOffset;
    refreshGalleryMedia(session);
    const focus = cards.find(card => card.dataset.cardId === saved.focusId)?.querySelector('.studio-thumbnail, button[data-award-id]');
    if (restorableFocus(focus)) focus.focus({ preventScroll: true });
  }
  function releaseThumbnail(job) {
    job.mediaRevision++; job.wanted = false;
    if (galleryActiveJob === job && galleryCancel) galleryCancel();
    if (job.url) { URL.revokeObjectURL(job.url); galleryURLs.delete(job.url); job.url = ''; }
    job.img.onload = job.img.onerror = null; job.img.removeAttribute('src'); job.img.hidden = true;
    job.state.hidden = false; job.state.textContent = job.failed ? '缩略图不可用；仍可打开作品' : '滚动到此处读取作品';
  }
  function galleryCount(session) {
    $('#studio-gallery-count').textContent = '已显示 ' + session.shown + ' / ' + session.visible.length + ' 项' + (session.shown === session.visible.length && session.shown ? ' · 已全部显示' : '');
    $('[data-action="gallery-more"]').hidden = session.shown >= session.visible.length;
    $('#studio-gallery-more').hidden = !session.visible.length;
  }
  function scheduleGallery(session, bottom = false) {
    if (!liveGallery(session)) return;
    session.checkBottom = session.checkBottom || bottom;
    if (session.timer) return;
    session.timer = setTimeout(() => {
      session.timer = 0;
      if (!liveGallery(session)) return;
      const checkBottom = session.checkBottom; session.checkBottom = false;
      const box = gallery.getBoundingClientRect(), end = $('#studio-gallery-sentinel').getBoundingClientRect();
      // Zero geometry (hidden/non-layout environments) must not become an empty load loop.
      const before = session.shown;
      if (checkBottom && box.height > 0 && end.height > 0 && end.top <= box.bottom + 240 && end.bottom >= box.top) appendGallery(session);
      refreshGalleryMedia(session);
      // Fill unusually tall viewports even when IO remains intersecting between batches.
      // Only real positive geometry + forward progress can schedule another batch.
      const nextEnd = $('#studio-gallery-sentinel').getBoundingClientRect();
      if (session.shown > before && session.shown < session.visible.length && box.height > 0 && nextEnd.height > 0 && nextEnd.top <= box.bottom + 240 && nextEnd.bottom >= box.top) scheduleGallery(session, true);
    }, 16);
  }
  function refreshGalleryMedia(session) {
    if (!liveGallery(session)) return;
    const box = gallery.getBoundingClientRect(), middle = (box.top + box.bottom) / 2;
    // Metadata-only layout remains stable. No full-size per-card canvases or Blob cache.
    const cards = Array.from($('#studio-list').querySelectorAll('.studio-gallery-card'));
    const candidates = cards.map((card, index) => ({ card, index, box: card.getBoundingClientRect() }))
      .filter(entry => box.height > 0 && entry.box.height > 0 ? entry.box.bottom >= box.top - 320 && entry.box.top <= box.bottom + 320 : entry.index < GALLERY_BATCH)
      .sort((a, b) => Math.abs((a.box.top + a.box.bottom) / 2 - middle) - Math.abs((b.box.top + b.box.bottom) / 2 - middle))
      .slice(0, GALLERY_MEDIA_LIMIT);
    const wanted = new Set(candidates.map(entry => entry.card));
    for (const job of session.jobs) {
      if (!wanted.has(job.card)) { if (job.wanted || job.url) releaseThumbnail(job); }
      else job.wanted = true;
    }
    session.pending = candidates.map(entry => session.jobs.find(job => job.card === entry.card)).filter(job => job && !job.url && !job.failed && !job.running);
    window.LockInAchievementCards?.refreshWarehouseMedia(candidates.map(entry => entry.card.dataset.earnedId).filter(Boolean));
    runGallery().catch(() => {});
  }
  function makeGalleryCard(session, original) {
    if (original.kind === 'award') {
      const card = document.createElement('article'); card.className = 'studio-gallery-card studio-earned-card'; card.dataset.cardId = original.id; card.dataset.kind = 'award'; card.dataset.earnedId = original.awardId;
      const preview = window.LockInAchievementCards?.createWarehouseCard(original.awardId);
      if (preview) card.appendChild(preview);
      return card;
    }
    const item = original, card = document.createElement('article'), title = document.createElement('h3'), info = document.createElement('div'), text = document.createElement('time'), button = document.createElement('button');
    card.className = 'studio-gallery-card'; card.dataset.cardId = item.id; card.dataset.kind = item.kind;
    title.textContent = itemTitle(item); title.title = itemTitle(item);
    info.className = 'studio-card-info';
    const date = new Date(item.kind === 'focus' ? item.record.endedAt : item.updatedAt);
    text.className = 'studio-gallery-meta'; text.dateTime = date.toISOString(); text.title = date.toLocaleString(); text.setAttribute('aria-label', text.title);
    text.textContent = date.toLocaleDateString();
    button.type = 'button'; button.className = 'studio-thumbnail'; button.dataset.item = item.id; button.setAttribute('aria-label', '查看「' + itemTitle(item) + '」');
    button.addEventListener('click', () => { if (!exporting && !saving && liveGallery(session)) inspect(item.id); });
    card.appendChild(button); info.append(title, text);
    if (item.kind === 'focus') {
      button.appendChild(recordTile(item.record));
      const note = document.createElement('span'); note.className = 'studio-gallery-record-note'; note.textContent = '来自真实专注记录'; info.appendChild(note);
    } else {
      const img = document.createElement('img'), state = document.createElement('span'), retry = document.createElement('button');
      img.dataset.thumbnail = item.id; img.width = THUMB_WIDTH; img.height = THUMB_HEIGHT; img.alt = '「' + itemTitle(item) + '」的完整作品缩略图'; img.hidden = true; img.decoding = 'async';
      state.className = 'studio-thumbnail-state'; state.textContent = '滚动到此处读取作品';
      retry.type = 'button'; retry.className = 'studio-thumbnail-retry'; retry.textContent = '重试缩略图'; retry.hidden = true;
      const job = { original, item, card, img, state, retry, epoch: session.epoch, session, mediaRevision: 0, url: '', wanted: false, failed: false, running: false };
      retry.addEventListener('click', () => { if (!liveGallery(session)) return; releaseThumbnail(job); job.failed = false; retry.hidden = true; refreshGalleryMedia(session); });
      button.classList.toggle('studio-transparent', item.artwork.background === 'transparent'); button.append(img, state); card.appendChild(retry); session.jobs.push(job);
    }
    const footer = document.createElement('footer'); footer.className = 'studio-card-actions';
    for (const [action, label] of [['share-card', '分享'], ['delete-card', '删除']]) { const control = document.createElement('button'); control.type = 'button'; control.dataset.action = action; control.dataset.cardId = item.id; control.textContent = label; control.setAttribute('aria-label', label + '「' + itemTitle(item) + '」'); footer.appendChild(control); }
    info.appendChild(footer); card.appendChild(info); return card;
  }
  function appendGallery(session, count = GALLERY_BATCH) {
    if (!liveGallery(session) || session.appending || saving || exporting || session.shown >= session.visible.length) return;
    session.appending = true;
    try {
      const next = session.visible.slice(session.shown, session.shown + count), fragment = document.createDocumentFragment();
      for (const item of next) fragment.appendChild(makeGalleryCard(session, item));
      session.shown += next.length; $('#studio-list').appendChild(fragment); galleryCount(session);
    } finally { session.appending = false; }
  }
  // One chronology, append cursor and media budget for all three fact sources.
  // No inferred dates: valid stored items and awards already require finite times.
  function collectionFacts() {
    const legacy = items.filter(item => filter === 'all' || item.kind === filter || filter === 'achievements' && item.kind === 'focus');
    const earned = filter === 'diy' ? [] : (window.LockInAchievementCards?.warehouseFacts() || []);
    return legacy.concat(earned).sort((a, b) => {
      const stamp = item => item.kind === 'award' ? item.earnedAt : item.kind === 'focus' ? item.record.endedAt : item.updatedAt;
      return stamp(b) - stamp(a) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    });
  }
  function renderCollection(saved = null) {
    watchGalleryTheme();
    $('#studio-collection-title').textContent = { all: '全部', diy: '我的作品', achievements: '成就卡' }[filter];
    $('#studio-collection-subtitle').textContent = { all: '珍藏的片刻', diy: '亲手留下的画面', achievements: '专注留下的印记' }[filter];
    root.querySelectorAll('[data-filter]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.filter === filter)));
    $('#studio-legacy-heading').hidden = true; $('#studio-achievement-heading').hidden = true;
    $('#studio-legacy-section').hidden = false; $('#studio-card-records').hidden = true;
    $('#studio-legacy-section').appendChild($('#studio-saved-items'));
    $('#studio-achievement-section').hidden = !['all', 'achievements'].includes(filter);
    cancelGallery(); const list = $('#studio-list'); list.replaceChildren(); $('#studio-catalog').hidden = true;
    const session = gallerySession = { epoch: galleryEpoch, visible: collectionFacts(), shown: 0, jobs: [], pending: [], timer: 0, checkBottom: false, appending: false, observer: null };
    if (!session.visible.length) { const empty = document.createElement('p'); empty.className = 'studio-note studio-gallery-empty'; empty.textContent = { all: '还没有收藏。', diy: '还没有作品。', achievements: '还没有卡片。' }[filter]; list.appendChild(empty); }
    appendGallery(session); galleryCount(session);
    session.onScroll = () => scheduleGallery(session, true); session.onResize = () => scheduleGallery(session, true);
    gallery.addEventListener('scroll', session.onScroll, { passive: true }); window.addEventListener('resize', session.onResize);
    if (typeof IntersectionObserver === 'function') {
      try { session.observer = new IntersectionObserver(entries => { if (liveGallery(session) && entries.some(entry => entry.isIntersecting)) scheduleGallery(session, true); }, { root: gallery, rootMargin: '240px 0px', threshold: 0 }); session.observer.observe($('#studio-gallery-sentinel')); }
      catch (_) { if (session.observer) session.observer.disconnect(); session.observer = null; }
    }
    if (fonts.has('xiaowei')) fonts.ensure(['xiaowei']).catch(() => false);
    // Do not resize a buffer owned by an in-flight encoder, including a cancelled view.
    serializeRender(() => { if (liveGallery(session) && [canvas, fog, paint].some(buffer => buffer.width !== THUMB_WIDTH || buffer.height !== THUMB_HEIGHT)) resizeBuffers(THUMB_WIDTH, THUMB_HEIGHT); }).catch(() => {});
    refreshGalleryMedia(session);
    scheduleGallery(session, true);
    restoreGalleryPosition(saved);
    if (['all', 'achievements'].includes(filter)) mountCards(); else unmountCards();
  }
  function liveThumbnail(job, revision = job.mediaRevision) {
    const current = items.find(item => item.id === job.item.id);
    return liveGallery(job.session) && job.wanted && revision === job.mediaRevision && job.img.isConnected && current === job.original && current.updatedAt === job.item.updatedAt;
  }
  async function runGallery() {
    if (galleryWorker) return;
    galleryWorker = true;
    try {
      while (gallerySession && liveGallery(gallerySession) && gallerySession.pending.length) {
        const job = gallerySession.pending.shift(), mediaRevision = job.mediaRevision;
        if (!liveThumbnail(job, mediaRevision) || job.url || job.failed || job.running) continue;
        job.running = true; galleryActiveJob = job;
        let decoded = null;
        try {
          await galleryPause(); if (!liveThumbnail(job, mediaRevision)) continue;
          job.state.textContent = '正在读取作品…';
          if (!await galleryAwait(fonts.ensure(artifactFonts(job.item)))) throw new Error('字体尚未可用');
          if (!liveThumbnail(job, mediaRevision)) continue;
          const art = job.item.artwork, key = sourceKey(art);
          if (!['solid', 'transparent'].includes(art.background)) { if (!key) throw new Error('没有已保存的底图'); decoded = await galleryImage(key); }
          if (!liveThumbnail(job, mediaRevision)) continue;
          const blob = await serializeRender(async () => {
            if (!liveThumbnail(job, mediaRevision)) return null;
            if (!paintArtifact(job.item, { thumbnail: true, decoded })) throw new Error('作品无法完整绘制');
            const encoding = pngBlob(); thumbnailEncoding = encoding;
            try { return await encoding; } finally { if (thumbnailEncoding === encoding) thumbnailEncoding = null; }
          });
          if (!blob || !liveThumbnail(job, mediaRevision)) continue;
          const url = URL.createObjectURL(blob); galleryURLs.add(url); job.url = url;
          job.img.onload = () => { if (!liveThumbnail(job, mediaRevision) || job.url !== url) return; job.img.hidden = false; job.state.hidden = true; };
          job.img.onerror = () => { if (job.url !== url) return; releaseThumbnail(job); job.failed = true; job.state.textContent = '缩略图不可用；仍可打开作品'; job.retry.hidden = false; };
          job.img.src = url;
        } catch (_) { if (liveThumbnail(job, mediaRevision)) { job.failed = true; job.state.textContent = '缩略图不可用；仍可打开作品'; job.retry.hidden = false; } }
        finally {
          if (decoded) { decoded.onload = decoded.onerror = null; decoded.src = ''; }
          job.running = false; if (galleryActiveJob === job) galleryActiveJob = null;
          // Scroll-away-and-back during native encoding needs a fresh job, not a stale URL.
          if (liveThumbnail(job) && mediaRevision !== job.mediaRevision && !job.failed && !job.url && !job.session.pending.includes(job)) job.session.pending.push(job);
        }
      }
    } finally { galleryWorker = false; }
  }
  async function inspect(id) { if (!opened || !await protectDraft()) return false; selected = clone(items.find(item => item.id === id) || null); if (!selected) return false; return switchPage('inspect'); }
  function busyControls(busy, sync = true) { if (!busy) return; root.classList.add('studio-busy'); const controls = Array.from(root.querySelectorAll('button,input,textarea,select')).map(element => [element, element.disabled]); controls.forEach(([element]) => { element.disabled = true; }); let restored = false; return () => { if (restored) return; restored = true; root.classList.remove('studio-busy'); controls.forEach(([element, was]) => { element.disabled = was; }); if (sync) syncEditor(); }; }
  async function saveArtwork() {
    finishStroke(); if (!guard() || !artwork || exporting || saving || page !== 'editor') return false;
    if (corruptDraft) { warning('原自动草稿损坏并已保留；请先导出，再点击「新建」确认替换损坏草稿。', 'data'); return false; }
    // Save freezes the accepted state now. Pending source candidates are cancelled, not adopted later.
    invalidateSource();
    if (!hasContent(artwork) && !editId) { status('画布暂无内容；请先创作，再保存。'); return false; }
    const snapshot = draftSnapshot(); snapshot.artwork.texts = textObjects(snapshot.artwork).map(text => Object.assign({}, text)); mirrorLegacyText(snapshot.artwork); const existing = editId && items.find(item => item.id === editId);
    if (editId && (!existing || existing.kind !== 'diy')) { warning('原 DIY 已删除或损坏，不能覆盖；请新建作品后保存。'); return false; }
    const id = editId || 'diy:' + newTextId(), nextArt = blankWithBackground(snapshot.artwork);
    const item = { version: VERSION, id, kind: 'diy', createdAt: existing ? existing.createdAt : Date.now(), updatedAt: Date.now(), artwork: clone(snapshot.artwork) };
    const nextDraft = { id: 'current', version: VERSION, updatedAt: Date.now(), editId: null, selectedTextId: null, artwork: nextArt };
    if (!validItem(item) || !validDraft(nextDraft)) { warning('作品格式或笔迹上限无效，未保存。'); return false; }
    clearTimeout(draftTimer); draftTimer = 0; saving = true; const unlock = busyControls(true); status('保存中…');
    try { await serial(() => transaction(['items', 'drafts'], 'readwrite', (tx, set, abort) => cappedWrite(tx, item, nextDraft, set, abort))); items = items.filter(value => value.id !== id).concat([clone(item)]); artwork = clone(nextArt); editId = null; selectedTextId = null; revision++; draft = clone(nextDraft); dirty = false; resetHistory(); closePanel(); loadImage(artwork); warning(''); status('已存入仓库 · 新画布'); updateDraftLabel(); schedulePaint(); return id; }
    catch (error) { warning(errorText(error) + ' 未保存到仓库；未提交修改仅在本页，当前画面与草稿保留，可导出或重试。'); return false; }
    finally { saving = false; unlock(); }
  }
  async function newArtwork() {
    if (!artwork || saving || exporting || !guard()) return false;
    finishStroke(); const wasCorrupt = corruptDraft;
    if ((wasCorrupt || hasContent(artwork)) && !window.confirm(wasCorrupt ? '确认用空白新作品替换已隔离的损坏草稿？请先导出需要的画面。仓库卡片不变。' : '新建将清除当前草稿内容（未存入仓库的内容会丢失），保留背景；已存作品不变。继续？')) return false;
    invalidateSource(); clearTimeout(draftTimer); draftTimer = 0;
    const nextArt = blankWithBackground(), nextDraft = { id: 'current', version: VERSION, updatedAt: Date.now(), editId: null, selectedTextId: null, artwork: nextArt };
    saving = true; const unlock = busyControls(true);
    try { await serial(() => transaction(['items', 'drafts'], 'readwrite', (tx, set, abort) => cappedWrite(tx, null, nextDraft, set, abort))); artwork = nextArt; editId = null; selectedTextId = null; revision++; draft = clone(nextDraft); dirty = false; corruptDraft = false; resetHistory(); closePanel(); loadImage(artwork); warning(''); if (wasCorrupt) warning('损坏草稿已按确认替换；其他损坏卡片仍保留。', 'data'); status('已新建 · 保留背景'); schedulePaint(); return true; }
    catch (error) { warning(errorText(error) + ' 新建未完成；当前画面与草稿未替换。'); return false; }
    finally { saving = false; unlock(); }
  }
  async function editSelected() {
    if (!selected || selected.kind !== 'diy' || saving || exporting || !guard() || !await protectDraft()) return false;
    if (corruptDraft) { warning('原自动草稿损坏并已保留；请先在创作页确认新建，再编辑仓库作品。', 'data'); return false; }
    if (artwork && !window.confirm('用此卡替换当前自动恢复草稿并编辑？已保存作品不会立即改变。')) return false;
    invalidateSource(); const nextArt = clone(selected.artwork); nextArt.texts = textObjects(nextArt).map(text => Object.assign({}, text)); mirrorLegacyText(nextArt); const nextDraft = { id: 'current', version: VERSION, updatedAt: Date.now(), editId: selected.id, selectedTextId: nextArt.texts[0]?.id || null, artwork: nextArt };
    saving = true; const unlock = busyControls(true); let accepted = false;
    try { await serial(() => transaction(['items', 'drafts'], 'readwrite', (tx, set, abort) => cappedWrite(tx, null, nextDraft, set, abort))); artwork = nextArt; editId = nextDraft.editId; selectedTextId = nextDraft.selectedTextId; draft = clone(nextDraft); revision++; dirty = false; resetHistory(); accepted = true; warning(''); }
    catch (error) { warning(errorText(error) + ' 编辑未开始；原草稿与仓库作品保留。'); }
    finally { saving = false; unlock(); }
    if (accepted) await switchPage('editor'); return accepted;
  }
  async function deleteItem(id) {
    if (!opened || saving || exporting) return false;
    const intended = items.find(item => item.id === id);
    if (!intended || !window.confirm('确认删除「' + itemTitle(intended) + '」？\n编号：' + id + '\n此操作无法撤销；当前草稿画面仍保留。')) return false;
    finishStroke(); clearPreparedShare();
    const detached = editId === id ? Object.assign(draftSnapshot(), { editId: null }) : null;
    // Lock synchronously before the first await. Any pending autosave precedes this
    // atomic delete+detach; pagehide waits until it has completed, never reattaches.
    if (detached) { invalidateSource(); clearTimeout(draftTimer); draftTimer = 0; }
    const oldSession = gallerySession, oldShown = oldSession ? oldSession.shown : 0, oldScroll = gallery.scrollTop;
    const oldCards = Array.from($('#studio-list').querySelectorAll('.studio-gallery-card')), removedIndex = oldCards.findIndex(card => card.dataset.cardId === id);
    // Cancel stale thumbnail work immediately; retain the actual cards until commit.
    cancelGallery();
    saving = true; const unlock = busyControls(true), oldPage = page, epoch = generation;
    let committed = false;
    try {
      await serial(() => transaction(['items', 'drafts', 'meta'], 'readwrite', (tx, set, abort) => {
        tx.objectStore('items').delete(id);
        if (detached) tx.objectStore('drafts').put(detached);
        if (intended.kind === 'focus') requestResult(tx, 'meta', 'deleted-focus-ids', deleted => {
          if (deleted !== undefined && (!Array.isArray(deleted) || deleted.length > 256 || !deleted.every(value => validString(value, 180)))) { abort(new Error('corrupt deletion metadata')); return; }
          tx.objectStore('meta').put((deleted || []).filter(value => value !== id).concat([id]).slice(-256), 'deleted-focus-ids');
        });
        set(true);
      }));
      items = items.filter(item => item.id !== id);
      if (detached) { editId = null; draft = clone(detached); dirty = false; revision++; }
      if (selected && selected.id === id) selected = null;
      committed = true; warning(''); status('已删除「' + itemTitle(intended) + '」；当前草稿保留。');
    } catch (error) { warning(errorText(error) + ' 删除未完成，原卡和当前草稿保留。'); }
    finally { saving = false; unlock(); }
    if (opened && generation === epoch) {
      if (committed && oldPage === 'inspect') await switchPage('collection');
      else if (page === 'collection') {
        renderCollection();
        if (gallerySession && oldShown > gallerySession.shown) appendGallery(gallerySession, oldShown - gallerySession.shown);
        gallery.scrollTop = oldScroll; refreshGalleryMedia(gallerySession);
      }
      const cards = Array.from($('#studio-list').querySelectorAll('.studio-thumbnail, button[data-award-id]'));
      const target = cards[Math.max(0, Math.min(removedIndex, cards.length - 1))] || $('[data-filter="' + filter + '"]');
      if (page === 'collection' && restorableFocus(target)) target.focus({ preventScroll: true });
    }
    return committed;
  }
  function deleteSelected() { return selected ? deleteItem(selected.id) : false; }
  // Immutable action snapshots share finished vectors and raster strings, never capture per stroke.
  function stateCopy(art = artwork) { const copy = Object.assign({}, art, { strokes: art.strokes.slice() }, art.texts ? { texts: art.texts.map(t => Object.assign({}, t)) } : {}, art.text ? { text: Object.assign({}, art.text) } : {}, art.time ? { time: Object.assign({}, art.time) } : {}); stateSelections.set(copy, art !== artwork && stateSelections.has(art) ? stateSelections.get(art) : selectedTextId); return copy; }
  function historyBytes(states) { const rasters = new Set(), strokes = new Set(); let bytes = 0; for (const state of states) { bytes += 1600 + (state.texts ? JSON.stringify(state.texts).length * 2 : 0); if (state.backdrop && !rasters.has(state.backdrop.dataURL)) { rasters.add(state.backdrop.dataURL); bytes += state.backdrop.dataURL.length * 2; } for (const stroke of state.strokes) if (!strokes.has(stroke)) { strokes.add(stroke); bytes += 256 + stroke.points.length * (stroke.pressures ? 32 : 24); } } return bytes; }
  function boundHistory() { while (history.length + redo.length > 30 || historyBytes([artwork, ...history, ...redo]) > 8 * 1024 * 1024) { if (history.length) history.shift(); else if (redo.length) redo.shift(); else break; } }
  function resetHistory() { history = []; redo = []; actionGroup = ''; gestureBefore = null; gestureHistory = null; syncUndo(); }
  function checkpoint(group = '') { if (!artwork) return; if (drawing || textDrag) finishStroke(); if (!group || actionGroup !== group) { history.push(stateCopy()); redo = []; actionGroup = group; boundHistory(); } syncUndo(); }
  function syncUndo() { $('[data-action="undo"]').disabled = !history.length; $('[data-action="redo"]').disabled = !redo.length; }
  function totalPoints() { return artwork.strokes.reduce((sum, stroke) => sum + stroke.points.length, 0); }
  function position(event) { const box = canvas.getBoundingClientRect(); return [Math.max(0, Math.min(1, (event.clientX - box.left) / Math.max(1, box.width))), Math.max(0, Math.min(1, (event.clientY - box.top) / Math.max(1, box.height)))]; }
  function pressure(event) { return finite(event.pressure) ? Math.max(0, Math.min(1, event.pressure)) : .5; }
  function finishStroke(cancel = false, editOnTap = false) {
    const pointerId = textDrag ? textDrag.pointerId : activeStroke && activeStroke.pointerId;
    if (!drawing && !textDrag) return;
    const dragged = textDrag && artwork.texts.find(text => text.id === textDrag.id);
    const selectionOnly = !cancel && textDrag && dragged && dragged.x === textDrag.origin.x && dragged.y === textDrag.origin.y;
    drawing = false; textDrag = null; if (activeStroke) delete activeStroke.pointerId; activeStroke = null;
    // Selecting (or dragging out and back) is not an artwork edit: preserve redo
    // and the oldest bounded undo step, while retaining the newly selected object.
    if ((cancel || selectionOnly) && gestureBefore) { if (cancel) selectedTextId = stateSelections.get(gestureBefore); artwork = stateCopy(gestureBefore); if (gestureHistory) { history = gestureHistory.history; redo = gestureHistory.redo; } else history.pop(); syncEditor(); }
    gestureBefore = null; gestureHistory = null; actionGroup = ''; try { canvas.releasePointerCapture(pointerId); } catch (_) {} changed(); boundHistory(); syncUndo();
    if (selectionOnly && editOnTap && !composingText) { if (panel !== 'text') showPanel('text'); $('#studio-phrase').focus({ preventScroll: true }); }
  }
  function newTextId() { return window.crypto && crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2); }
  function textObjects(art) { return Array.isArray(art.texts) ? art.texts : art.phrase ? [Object.assign({ id: 'legacy-text', phrase: art.phrase, quoteSource: art.quoteSource }, textStyle(art))] : []; }
  function ensureTexts() { if (!Array.isArray(artwork.texts)) artwork.texts = textObjects(artwork).map(t => Object.assign({}, t)); }
  function reconcileSelection() { const texts = textObjects(artwork); if (!texts.some(t => t.id === selectedTextId)) selectedTextId = texts.length ? texts[0].id : null; }
  function selectedText() { return textObjects(artwork).find(t => t.id === selectedTextId) || null; }
  function mirrorLegacyText(art = artwork) { const first = art.texts && art.texts[0]; art.phrase = first ? first.phrase : ''; art.quoteSource = first ? first.quoteSource : 'own'; if (first) art.text = { x: first.x, y: first.y, size: first.size, color: first.color, font: first.font }; else delete art.text; }
  function syncTextControls() { reconcileSelection(); const text = selectedText() || Object.assign({ phrase: '', quoteSource: 'own' }, textStyle(artwork)); if ($('#studio-phrase').value !== text.phrase && !composingText) $('#studio-phrase').value = text.phrase; $('#studio-quote').value = text.quoteSource; for (const key of ['size', 'color', 'font']) $('#studio-text-' + key).value = text[key]; if (!fonts.has(text.font)) { if (![...$('#studio-text-font').options].some(option => option.value === text.font)) { const option = document.createElement('option'); option.value = text.font; option.textContent = '字体模块不可用'; option.disabled = true; $('#studio-text-font').appendChild(option); } $('#studio-text-font').value = text.font; } for (const key of ['x', 'y']) $('#studio-text-' + key).value = text[key] * 100; quoteGuidance(); syncTextList(); syncFontSample(); } 
  function syncTextList() { const list = $('#studio-text-list'), texts = textObjects(artwork), focusedId = list.contains(document.activeElement) ? document.activeElement.dataset.textId : null; list.replaceChildren(); texts.forEach((text, index) => { const button = document.createElement('button'); button.type = 'button'; button.dataset.textId = text.id; button.setAttribute('aria-pressed', String(text.id === selectedTextId)); button.textContent = (index + 1) + ' · ' + (text.phrase.trim().replace(/\s+/g, ' ').slice(0, 20) || '空文字'); list.appendChild(button); if (focusedId === text.id) button.focus({ preventScroll: true }); }); $('#studio-text-count').textContent = texts.length + ' / ' + MAX_TEXTS; $('[data-action="delete-text"]').disabled = !selectedText(); $('[data-action="add-text"]').disabled = texts.length >= MAX_TEXTS; }
  function createText(properties = {}) { ensureTexts(); if (artwork.texts.length >= MAX_TEXTS) { status('最多 20 个文字对象；可先删除一个。'); return null; } const offset = artwork.texts.length % 6 * .04, text = Object.assign({ id: newTextId(), phrase: '', quoteSource: 'own', x: .12 + offset, y: .35 + offset, size: 36, color: '#ffffff', font: 'sans' }, properties); artwork.texts.push(text); selectedTextId = text.id; return text; }
  function editableText() { ensureTexts(); reconcileSelection(); return selectedText() || createText({ x: Number($('#studio-text-x').value) / 100, y: Number($('#studio-text-y').value) / 100, size: Number($('#studio-text-size').value), color: $('#studio-text-color').value, font: $('#studio-text-font').value }); }
  function focusOwnText() { quoteGuidance(); if (panel !== 'text') showPanel('text'); $('#studio-phrase').focus({ preventScroll: true }); }
  function addText() { if (!artwork || saving || exporting) return; if (textObjects(artwork).length >= MAX_TEXTS) return; checkpoint(); createText(); changed(); syncTextControls(); tool = 'text'; canvas.dataset.tool = tool; root.querySelectorAll('[data-tool]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.tool === tool))); focusOwnText(); }
  function deleteText() { if (!artwork || saving || exporting || !selectedText()) return; finishStroke(); checkpoint(); ensureTexts(); const index = artwork.texts.findIndex(t => t.id === selectedTextId); artwork.texts.splice(index, 1); selectedTextId = artwork.texts[Math.min(index, artwork.texts.length - 1)]?.id || null; changed(); syncTextControls(); status('已删除文字 · 可撤销'); }
  function fontReady(id) { return ['system', 'ready'].includes(fonts.state(id)); }
  function artifactFonts(artifact) { if (!artifact || artifact.kind !== 'diy') return []; const art = artifact.artwork, ids = textObjects(art).filter(t => t.phrase.trim()).map(t => t.font); if (art.time && art.time.enabled) ids.push(art.time.font || 'sans'); return [...new Set(ids)]; }
  function syncTimeControls() {
    const stamp = timeStyle(artwork); $('#studio-time-enabled').checked = stamp.enabled;
    for (const key of ['size', 'color', 'format', 'font']) { const control = $('#studio-time-' + key); if (key === 'font' && ![...control.options].some(option => option.value === stamp.font)) { const option = document.createElement('option'); option.value = stamp.font; option.textContent = fonts.has(stamp.font) ? fonts.list.find(face => face.id === stamp.font).label : '字体模块不可用'; option.disabled = !fonts.has(stamp.font); control.appendChild(option); } control.value = stamp[key]; }
    for (const key of ['x', 'y']) $('#studio-time-' + key).value = stamp[key] * 100;
    $('[data-action="refresh-time"]').disabled = !stamp.enabled; syncTimeSample();
  }
  function syncTimeSample(retry = false) {
    if (!artwork) return;
    const stamp = timeStyle(artwork), id = stamp.font, epoch = ++timeSampleEpoch, sample = $('#studio-time-preview');
    const update = () => { if (epoch !== timeSampleEpoch || !artwork || timeStyle(artwork).font !== id) return; const state = fonts.state(id), ready = fontReady(id); sample.hidden = !stamp.enabled || !ready; sample.style.fontFamily = fonts.family(id); sample.style.color = stamp.color; sample.dataset.format = stamp.format; sample.replaceChildren(); if (stamp.enabled && ready) { for (const line of timeLines(stamp)) { const span = document.createElement('span'); span.textContent = line.value; span.style.fontSize = line.ratio * 28 + 'px'; sample.appendChild(span); } } $('#studio-time-state').textContent = !stamp.enabled ? '静态装饰 · 勾选才记录，不会随时钟变化。' : state === 'error' ? '字体加载失败，未使用替代字体；请重试。' : !ready ? '正在加载时间字体…' : !stamp.date ? '旧版时间保留不变；点「更新为此刻」可加入日期。' : '已固定 · 仅点「更新为此刻」重新取时。'; $('[data-action="time-font-retry"]').hidden = !stamp.enabled || state !== 'error'; };
    if (stamp.enabled && !fontReady(id) && (retry || fonts.state(id) !== 'error')) { const promise = fonts.ensure([id]); update(); promise.then(() => { update(); schedulePaint(); }, update); } else update();
  }
  function syncFontSample(retry = false) {
    const id = $('#studio-text-font').value || 'sans', epoch = ++sampleEpoch, sample = $('#studio-font-sample');
    sample.style.fontFamily = fonts.family(id); sample.textContent = id === 'caveat' ? 'Quiet moments · Aa 123' : id === 'chenyuluoyan' ? '山川入夢 · Aa 123' : '山川入梦 · Aa 123';
    const update = () => { if (epoch !== sampleEpoch || $('#studio-text-font').value !== id) return; const state = fonts.state(id); $('#studio-font-state').textContent = state === 'error' ? '字体加载失败，请重试' : state === 'loading' || state === 'idle' ? '字体加载中…' : id === 'caveat' ? '英文字体；中文使用后备字体' : id === 'chenyuluoyan' ? '繁体取向；部分简繁体字缺失，使用后备字体；不自动繁简转换' : id === 'yozai' ? '原版 Light 细手写；部分补字由模型辅助，地区字形可能混用；不自动繁简转换' : ''; sample.hidden = !fontReady(id); $('[data-action="font-retry"]').hidden = state !== 'error'; };
    if (!fontReady(id) && (retry || fonts.state(id) !== 'error')) { const promise = fonts.ensure([id]); update(); promise.then(() => { update(); schedulePaint(); }, () => { update(); }); } else update();
  }
  function prepareDisplayFonts(artifact) {
    const ids = artifactFonts(artifact), pending = ids.filter(id => !fontReady(id));
    if (!pending.length) { warning('', 'fonts'); return; }
    if (pending.some(id => fonts.state(id) === 'error')) { warning('作品字体加载失败；原文字保留，未使用替代字体绘制。可在文字或时间面板重试。', 'fonts'); return; }
    const identity = artifact.kind === 'diy' ? artifact.artwork : artifact, key = [generation, viewEpoch, revision, pending.join(',')].join(':');
    if (fontWait && fontWait.key === key) return;
    const wait = { key }; fontWait = wait; warning('正在加载作品字体…', 'fonts');
    fonts.ensure(pending).then(ok => { if (fontWait !== wait) return; fontWait = null; const current = currentArtifact(); if (!opened || key !== [generation, viewEpoch, revision, pending.join(',')].join(':') || !current || current.artwork !== identity) return; warning(ok ? '' : '作品字体加载失败；原文字保留，未使用替代字体绘制。可在文字或时间面板重试。', 'fonts'); syncFontSample(); syncTimeSample(); schedulePaint(); }, () => { if (fontWait === wait) { fontWait = null; warning('作品字体加载失败，请重试。', 'fonts'); } });
  }
  function textLayout(text, ctx = context) { const maxWidth = Math.max(text.size, WIDTH - text.x * WIDTH - 24), maxLines = Math.max(1, Math.floor((HEIGHT - text.y * HEIGHT) / (text.size * 1.3))), lines = []; let line = ''; if (ctx) { ctx.save(); ctx.font = text.size + 'px ' + fonts.family(text.font); } const measure = value => ctx ? ctx.measureText(value).width : value.length * text.size * .65; for (const char of text.phrase.replace(/\r/g, '')) { if (char === '\n' || (line && measure(line + char) > maxWidth)) { lines.push(line); line = char === '\n' ? '' : char; if (lines.length >= maxLines) break; } else line += char; } if (lines.length < maxLines) lines.push(line); const width = Math.max(text.size, ...lines.map(measure)), height = Math.max(1, lines.length) * text.size * 1.3; if (ctx) ctx.restore(); return { lines, width, height }; }
  function textHit(point) { return textObjects(artwork).slice().reverse().find(text => { if (!fontReady(text.font)) return false; const bounds = textLayout(text); return point[0] >= text.x - .012 && point[0] <= Math.min(1, text.x + bounds.width / WIDTH + .012) && point[1] >= text.y - .016 && point[1] <= Math.min(1, text.y + bounds.height / HEIGHT + .016); }); }
  function selectionOverlay() { const overlay = $('#studio-text-selection'), text = artwork && selectedText(); overlay.hidden = page !== 'editor' || tool !== 'text' || !text || !fontReady(text.font) || exporting; if (overlay.hidden) return; const box = canvas.getBoundingClientRect(), stage = $('#studio-art').getBoundingClientRect(), bounds = textLayout(text); Object.assign(overlay.style, { left: (box.left - stage.left + text.x * box.width) + 'px', top: (box.top - stage.top + text.y * box.height) + 'px', width: (Math.min(bounds.width / WIDTH, 1 - text.x) * box.width) + 'px', height: (Math.min(bounds.height / HEIGHT, 1 - text.y) * box.height) + 'px' }); }
  canvas.addEventListener('pointerdown', event => {
    if (page !== 'editor' || exporting || saving || !opened || (event.button !== undefined && event.button !== 0) || !guard() || drawing || textDrag) return;
    if (tool === 'text') {
      if (artifactFonts({ kind: 'diy', artwork }).some(id => !fontReady(id))) { status('文字字体尚未就绪；请等待或在文字面板重试。'); return; }
      event.preventDefault(); const point = position(event), hit = textHit(point); gestureBefore = stateCopy(); gestureHistory = { history: history.slice(), redo: redo.slice() }; checkpoint(); ensureTexts();
      if (hit) { selectedTextId = hit.id; textDrag = { pointerId: event.pointerId, id: hit.id, start: point, origin: Object.assign({}, hit) }; syncTextControls(); canvas.focus({ preventScroll: true }); try { canvas.setPointerCapture(event.pointerId); } catch (_) {} schedulePaint(); }
      else { const text = editableText(); if (text) { text.x = point[0]; text.y = point[1]; } gestureBefore = null; gestureHistory = null; changed(); syncTextControls(); focusOwnText(); }
      return;
    }
    if (rendererFailed && tool !== 'scratch') { status('笔刷模块不可用；请保存文字或重开页面，原笔迹仍保留。'); return; }
    if (artwork.strokes.length >= MAX_STROKES || totalPoints() >= MAX_POINTS) { status('已达 100 笔 / 20000 点上限，请撤销或清空部分笔迹。'); return; }
    event.preventDefault(); gestureBefore = stateCopy(); gestureHistory = { history: history.slice(), redo: redo.slice() }; checkpoint();
    if (tool === 'scratch' && artwork.fog === undefined) { artwork.fog = .08; $('#studio-fog').value = 8; }
    const local = tool === 'local'; activeStroke = { tool: local ? $('#studio-local-kind').value : tool, color: local ? $('#studio-local-color').value : $('#studio-color').value, width: Number($(local ? '#studio-local-width' : '#studio-width').value), points: [position(event)], pointerId: event.pointerId };
    if (tool !== 'scratch') { activeStroke.brush = local ? 'soft' : $('#studio-brush-kind').value; activeStroke.opacity = Number($(local ? '#studio-local-opacity' : '#studio-opacity').value) / 100; if (event.pointerType === 'pen') activeStroke.pressures = [pressure(event)]; }
    if (tool === 'ink' && ['pencil', 'marker'].includes(activeStroke.brush)) activeStroke.renderVersion = 2;
    artwork.strokes.push(activeStroke); drawing = true; try { canvas.setPointerCapture(event.pointerId); } catch (_) {} changed();
  });
  canvas.addEventListener('pointermove', event => {
    if (textDrag && textDrag.pointerId === event.pointerId) { const point = position(event), text = artwork.texts.find(t => t.id === textDrag.id); if (!text) return; text.x = Math.max(0, Math.min(1, textDrag.origin.x + point[0] - textDrag.start[0])); text.y = Math.max(0, Math.min(1, textDrag.origin.y + point[1] - textDrag.start[1])); $('#studio-text-x').value = text.x * 100; $('#studio-text-y').value = text.y * 100; changed(); return; }
    if (!drawing || activeStroke.pointerId !== event.pointerId) return;
    if (totalPoints() >= MAX_POINTS) { finishStroke(); status('笔迹点数已达上限；最后一笔已保留。'); return; }
    const point = position(event), last = activeStroke.points[activeStroke.points.length - 1]; if (Math.abs(point[0] - last[0]) + Math.abs(point[1] - last[1]) < .001) return;
    activeStroke.points.push(point); if (activeStroke.pressures) activeStroke.pressures.push(pressure(event)); changed();
  });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(type => window.addEventListener(type, event => { if ((drawing && activeStroke.pointerId === event.pointerId) || (textDrag && textDrag.pointerId === event.pointerId)) finishStroke(type === 'pointercancel', type === 'pointerup'); }, true));
  function invalidateSource() { clearPreparedShare(); captureEpoch++; captureTask = null; if (sourceCancel) sourceCancel(); }
  function undo() { if (!artwork || saving || exporting) return; finishStroke(); if (!history.length) return; invalidateSource(); redo.push(stateCopy()); const prior = history.pop(); selectedTextId = stateSelections.get(prior); artwork = stateCopy(prior); actionGroup = ''; changed(); syncEditor(); loadImage(artwork); }
  function redoStroke() { if (!artwork || saving || exporting) return; finishStroke(); if (!redo.length) return; invalidateSource(); history.push(stateCopy()); const next = redo.pop(); selectedTextId = stateSelections.get(next); artwork = stateCopy(next); actionGroup = ''; changed(); syncEditor(); loadImage(artwork); }
  function resetArtwork() { if (!artwork || saving || exporting) return; finishStroke(); if (!window.confirm('重置全部笔迹、文字、时间、薄雾和名称？保留当前背景，不改已存作品；可撤销。')) return; invalidateSource(); checkpoint(); artwork = blankWithBackground(); selectedTextId = null; changed(); syncEditor(); loadImage(artwork); closePanel(); status('已重置全部内容 · 可撤销'); }
  function strokePath(ctx, stroke) { ctx.beginPath(); ctx.lineWidth = stroke.width; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = stroke.color; const points = stroke.points; ctx.moveTo(points[0][0] * WIDTH, points[0][1] * HEIGHT); if (points.length === 1) ctx.lineTo(points[0][0] * WIDTH + 0.01, points[0][1] * HEIGHT + 0.01); else for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0] * WIDTH, points[i][1] * HEIGHT); ctx.stroke(); }
  function validBackdrop(value) {
    if (!value || value.version !== 1 || !((value.width === WIDTH && value.height === HEIGHT) || (value.width === OUTPUT_WIDTH && value.height === OUTPUT_HEIGHT)) || !['builtin', 'custom-image', 'custom-video'].includes(value.kind) || !validString(value.dataURL, MAX_BACKDROP)) return false;
    const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value.dataURL);
    if (!match || match[2].length % 4) return false;
    try { const bytes = atob(match[2].slice(0, 32)); return match[1] === 'png' ? bytes.startsWith('\x89PNG\r\n\x1a\n') : match[1] === 'jpeg' ? bytes.startsWith('\xff\xd8\xff') : bytes.startsWith('RIFF') && bytes.slice(8, 12) === 'WEBP'; } catch (_) { return false; }
  }
  function validText(value) { return !!value && finite(value.x) && value.x >= 0 && value.x <= 1 && finite(value.y) && value.y >= 0 && value.y <= 1 && finite(value.size) && value.size >= 12 && value.size <= 96 && /^#[0-9a-f]{6}$/i.test(value.color) && ['sans', 'serif', 'mono', 'xiaowei', 'mashan', 'zhimang', 'caveat', 'noto-serif', 'chenyuluoyan', 'yozai'].includes(value.font); }
  function validDate(value) { if (typeof value !== 'string' || !/^\d{4}\/\d{2}\/\d{2}$/.test(value)) return false; const [year, month, day] = value.split('/').map(Number), leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0); return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]; }
  function validTime(value) { return !!value && typeof value.enabled === 'boolean' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value.value) && validText(Object.assign({ font: 'sans' }, value)) && (value.date === undefined || validDate(value.date)) && (value.format === undefined || ['stacked', 'inline', 'time'].includes(value.format)) && (!value.enabled || !['stacked', 'inline'].includes(value.format) || validDate(value.date)); }
  // Defaults are display-only. Missing fields on saved HH:mm stamps retain the exact old renderer.
  function timeStyle(art) { return Object.assign({ enabled: false, value: '00:00', x: .76, y: .12, size: 48, color: '#ffffff', font: art.time ? 'sans' : 'serif', format: art.time ? 'time' : 'stacked' }, art.time || {}); }
  function localStamp() { const now = new Date(), pad = n => String(n).padStart(2, '0'); return { date: String(now.getFullYear()).padStart(4, '0') + '/' + pad(now.getMonth() + 1) + '/' + pad(now.getDate()), value: pad(now.getHours()) + ':' + pad(now.getMinutes()) }; }
  function currentTimeStyle() { const previous = artwork.time || {}; return Object.assign({}, timeStyle(artwork), { font: previous.font || 'serif', format: previous.format || 'stacked' }, localStamp()); }
  function timeLines(stamp) { return stamp.format === 'stacked' && stamp.date ? [{ value: stamp.date, ratio: .42, offset: 0 }, { value: stamp.value, ratio: 1, offset: .62 }] : [{ value: stamp.format === 'inline' && stamp.date ? stamp.date + '  ' + stamp.value : stamp.value, ratio: 1, offset: 0 }]; }
  function sourceKey(art) { return ['solid', 'transparent'].includes(art.background) ? art.background + ':' + (art.backgroundColor || '') : art.backdrop ? art.backdrop.dataURL : ['current', 'image'].includes(art.background) ? '' : POSTERS[art.scene]; }
  function textStyle(art) { return Object.assign({ x: .12, y: .45, size: 36, color: '#ffffff', font: 'sans' }, art.text || {}); }
  // Legacy scratch strokes predate the optional haze field. Keep those authored
  // cuts visible without rewriting saved records or imposing haze on blank art.
  function fogAmount(art) { return art.fog !== undefined ? art.fog : art.strokes.some(stroke => stroke.tool === 'scratch') ? .08 : 0; }
  function visibleSource(element) { if (!element || element.closest('[hidden]')) return false; const style = getComputedStyle(element); return style.display !== 'none' && style.visibility !== 'hidden'; }
  function sourceReady(element) { return !!element && (element.tagName === 'VIDEO' ? element.readyState >= 2 && element.videoWidth > 0 && element.videoHeight > 0 : element.tagName === 'IMG' ? element.complete && element.naturalWidth > 0 && element.naturalHeight > 0 : element.tagName === 'CANVAS' && element.width > 1 && element.height > 1); }
  function alpha(element, fallback = 1) { const value = getComputedStyle(element).opacity; return value === '' || !Number.isFinite(Number(value)) ? fallback : Math.max(0, Math.min(1, Number(value))); }
  function backgroundIdentity() { const custom = document.getElementById('bg-custom'), layer = document.getElementById('bg-theme-video'); return JSON.stringify([app.getBackground(), custom.classList.contains('active'), ...['bg-image', 'bg-video'].map(id => document.getElementById(id).src || ''), layer.classList.contains('active'), Array.from(layer.querySelectorAll('img,video')).map(element => element.src || '')]); }
  function sceneSources() {
    const custom = document.getElementById('bg-custom'), layer = document.getElementById('bg-theme-video'), theme = document.getElementById('bg-theme'), sources = [];
    if (custom.classList.contains('active')) {
      const video = document.getElementById('bg-video'), img = document.getElementById('bg-image');
      const element = !video.hidden && visibleSource(video) && video.getAttribute('src') ? video : !img.hidden && visibleSource(img) && img.getAttribute('src') ? img : null;
      if (!element || !sourceReady(element)) return { ready: false, wait: [video, img], kind: element === video ? 'custom-video' : 'custom-image' };
      sources.push({ element, opacity: 1, custom: true });
      return { ready: true, sources, kind: element === video ? 'custom-video' : 'custom-image', custom: true };
    }
    if (layer.classList.contains('active')) {
      const poster = document.getElementById('bg-theme-poster'), videos = Array.from(layer.querySelectorAll('video')).filter(element => visibleSource(element) && alpha(element, 0) > 0 && sourceReady(element));
      if (sourceReady(poster)) sources.push({ element: poster, opacity: 1 });
      else if (!videos.some(element => alpha(element, 0) >= .999)) return { ready: false, wait: [poster, ...layer.querySelectorAll('video')], kind: 'builtin' };
      videos.forEach(element => sources.push({ element, opacity: alpha(element, 0) }));
      if (visibleSource(theme) && !theme.classList.contains('off') && sourceReady(theme)) sources.push({ element: theme, opacity: 1 });
    } else {
      if (!visibleSource(theme) || theme.classList.contains('off') || !sourceReady(theme)) return { ready: false, wait: [theme], kind: 'builtin' };
      sources.push({ element: theme, opacity: 1 });
    }
    // Read only the ready, visible scene/glass layers; CSS material and glow are not guessed/regraded.
    for (const id of ['scene-rain', 'glass-rain']) { const element = document.getElementById(id); if (visibleSource(element) && sourceReady(element)) sources.push({ element, opacity: alpha(element) }); }
    return { ready: true, sources, kind: 'builtin', custom: false };
  }
  function waitForSource(elements) { return new Promise(resolve => { let done = false; const events = ['load', 'loadeddata', 'canplay', 'error']; const finish = () => { if (done) return; done = true; clearTimeout(timer); elements.forEach(element => events.forEach(type => element.removeEventListener(type, finish))); resolve(); }; const timer = setTimeout(finish, 1600); elements.forEach(element => events.forEach(type => element.addEventListener(type, finish, { once: true }))); }); }
  function drawSceneSource(ctx, source) {
    const element = source.element, sw = element.videoWidth || element.naturalWidth || element.width, sh = element.videoHeight || element.naturalHeight || element.height;
    const vw = Math.max(1, window.innerWidth), vh = Math.max(1, window.innerHeight), out = Math.max(WIDTH / vw, HEIGHT / vh), cover = Math.max(vw / sw, vh / sh);
    let sx = 1, sy = 1, tx = 0, ty = 0;
    const style = getComputedStyle(element);
    if (source.custom) { const match = /^matrix\(([^)]+)\)$/.exec(style.transform); if (match) { const values = match[1].split(',').map(Number); if (values.length === 6 && values.every(Number.isFinite)) { sx = Math.hypot(values[0], values[1]); sy = Math.hypot(values[2], values[3]); tx = values[4]; ty = values[5]; } } }
    const w = sw * cover * out * sx, h = sh * cover * out * sy;
    ctx.save(); ctx.globalAlpha = source.opacity; ctx.filter = source.custom && /^brightness\([\d.%]+\)$/.test(style.filter) ? style.filter : 'none'; ctx.drawImage(element, (WIDTH - w) / 2 + tx * out, (HEIGHT - h) / 2 + ty * out, w, h); ctx.restore();
  }
  // Waiting/decoding never owns the buffers; queued candidates recheck cancellation before touching scratch.
  function captureLive(epoch) { if (epoch !== captureEpoch || !opened || page !== 'editor') throw new Error('已取消旧背景读取'); }
  function encodeBackdrop(kind) {
    for (const quality of BACKDROP_QUALITIES) {
      const result = { version: 1, width: OUTPUT_WIDTH, height: OUTPUT_HEIGHT, kind, dataURL: fog.toDataURL('image/jpeg', quality) };
      if (validBackdrop(result)) return result;
    }
    throw new Error('2400×1500 静态底图超出 2MiB 上限或编码无效；原画面未替换');
  }
  function resetCapture() {
    fog.width = OUTPUT_WIDTH; fog.height = OUTPUT_HEIGHT;
    fogContext.scale(OUTPUT_WIDTH / WIDTH, OUTPUT_HEIGHT / HEIGHT);
    fogContext.globalCompositeOperation = 'source-over'; fogContext.globalAlpha = 1; fogContext.filter = 'none';
  }
  async function captureScene(identity, epoch) {
    if (!fogContext) throw new Error('Canvas 不可用，无法读取背景');
    let source = sceneSources(); if (!source.ready) { await waitForSource(source.wait); if (identity !== backgroundIdentity()) throw new Error('背景已切换，请重新读取'); source = sceneSources(); }
    if (identity !== backgroundIdentity()) throw new Error('背景已切换，请重新读取');
    if (!source.ready) throw new Error('所选图片 / 视频 / 场景尚未就绪，请稍后重试');
    return serializeRender(() => {
      captureLive(epoch);
      if (identity !== backgroundIdentity()) throw new Error('背景已切换，请重新读取');
      // Width reset also clears taint from a failed source. Original cover/brightness use logical coordinates.
      resetCapture();
      source.sources.forEach(entry => drawSceneSource(fogContext, entry));
      if (source.custom) { const mask = document.getElementById('bg-mask'), amount = alpha(mask, 0); if (amount > 0) { fogContext.fillStyle = 'rgba(0,0,0,' + amount + ')'; fogContext.fillRect(0, 0, WIDTH, HEIGHT); } }
      return encodeBackdrop(source.kind);
    });
  }
  // Decode source candidates independently: the current artwork and image cache stay valid until acceptance.
  function decodeSource(key) { return new Promise((resolve, reject) => { const candidate = new Image(); let done = false; const cancel = () => finish(new Error('已取消旧背景读取')); const finish = error => { if (done) return; done = true; clearTimeout(timer); candidate.onload = candidate.onerror = null; if (sourceCancel === cancel) sourceCancel = null; if (error) { try { candidate.src = ''; } catch (_) {} reject(error); } else resolve(candidate); }; const timer = setTimeout(() => finish(new Error('图片解码超时')), 1800); sourceCancel = cancel; candidate.onload = () => finish(candidate.naturalWidth > 0 && candidate.naturalHeight > 0 && Number.isFinite(candidate.naturalWidth * candidate.naturalHeight) ? null : new Error('图片尺寸无效')); candidate.onerror = () => finish(new Error('图片无法解码')); try { candidate.src = key; } catch (error) { finish(error); } }); }
  function acceptImage(art, decoded) { ++imageLoad; clearTimeout(imageTimer); if (imageResolve) imageResolve(false); imageResolve = null; imageKey = sourceKey(art); image = decoded || null; imageReady = true; imageFailed = false; imagePromise = Promise.resolve(true); warning('', 'render-source'); }
  function chooseBackground(load, undoable = true) {
    if (!artwork || !opened || page !== 'editor' || exporting || saving || !guard()) return Promise.resolve(false);
    finishStroke(); invalidateSource(); const target = artwork, epoch = captureEpoch; status('读取背景…');
    const task = (async () => { try { const candidate = await load(epoch); if (epoch !== captureEpoch || target !== artwork || !opened) return false; const decoded = ['solid', 'transparent'].includes(candidate.background) ? null : await decodeSource(sourceKey(candidate)); if (epoch !== captureEpoch || target !== artwork || !opened) return false; if (candidate.identity && candidate.identity !== backgroundIdentity()) throw new Error('背景已切换，请重新读取'); if (undoable) checkpoint(); for (const key of ['background', 'scene', 'backdrop', 'backgroundColor']) { if (candidate[key] !== undefined) target[key] = candidate[key]; else if (key !== 'scene') delete target[key]; } acceptImage(target, decoded); warning('', 'source'); changed(); syncEditor(); status('背景已应用 · 可撤销'); return true; }
      catch (error) { if (epoch !== captureEpoch || target !== artwork || !opened) return false; warning('背景未应用：' + (error.name === 'SecurityError' ? '浏览器跨源限制' : error.message || '读取失败') + '。保留原底图，未改用其他画面；请在「背景」重试或另选。', 'source'); status('背景读取失败 · 原底图保留'); syncBackground(); return false; }
      finally { if (captureTask === task) captureTask = null; } })(); captureTask = task; return task;
  }
  function useCurrentBackground(ask = true) { if (ask && !window.confirm('使用当前场景快照替换作品底图？内容保留，可撤销；主界面不变。')) return Promise.resolve(false); const identity = backgroundIdentity(), current = app.getBackground(), scene = current.kind === 'builtin' && THEMES.includes(current.theme) ? current.theme : artwork.scene; return chooseBackground(async epoch => ({ background: 'current', scene, identity, backdrop: await captureScene(identity, epoch) }), ask); }
  function usePoster() { const scene = $('#studio-scene').value; if (!THEMES.includes(scene) || !window.confirm('应用「' + LABELS[THEMES.indexOf(scene)] + '」静态海报？仅换底图，内容保留，可撤销。')) return Promise.resolve(false); return chooseBackground(async () => ({ background: 'poster', scene })); }
  function useFlatBackground(kind) { if (!window.confirm('将作品底图改为' + (kind === 'solid' ? '所选纯色' : '透明') + '？内容保留，可撤销。')) return Promise.resolve(false); const candidate = { background: kind, scene: artwork.scene }; if (kind === 'solid') candidate.backgroundColor = $('#studio-background-color').value; return chooseBackground(async () => candidate); }
  async function imageBackdrop(file, epoch) {
    if (!file || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || !file.size || file.size > 20 * 1024 * 1024) throw new Error('请选择不超过 20MiB 的 PNG / JPEG / WebP 图片');
    const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer()), signature = Array.from(bytes).map(n => String.fromCharCode(n)).join('');
    if (!(file.type === 'image/png' ? signature.startsWith('\x89PNG\r\n\x1a\n') : file.type === 'image/jpeg' ? signature.startsWith('\xff\xd8\xff') : signature.startsWith('RIFF') && signature.slice(8, 12) === 'WEBP')) throw new Error('图片格式与内容不符');
    if (epoch !== captureEpoch || !opened) throw new Error('已取消旧背景读取');
    const url = URL.createObjectURL(file);
    let decoded;
    try {
      decoded = await decodeSource(url); captureLive(epoch);
      if (decoded.naturalWidth * decoded.naturalHeight > 25000000 || decoded.naturalWidth > 12000 || decoded.naturalHeight > 12000) throw new Error('图片超过 2500万像素或边长 12000 上限');
      if (!fogContext) throw new Error('Canvas 不可用');
      return await serializeRender(() => {
        captureLive(epoch); resetCapture();
        const scale = Math.max(WIDTH / decoded.naturalWidth, HEIGHT / decoded.naturalHeight), w = decoded.naturalWidth * scale, h = decoded.naturalHeight * scale;
        fogContext.drawImage(decoded, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
        return encodeBackdrop('custom-image');
      });
    } finally { if (decoded) { decoded.onload = decoded.onerror = null; decoded.src = ''; } URL.revokeObjectURL(url); }
  }
  $('#studio-image-file').addEventListener('change', event => { const file = event.target.files && event.target.files[0]; event.target.value = ''; if (!file) return; const scene = artwork.scene; chooseBackground(async epoch => ({ background: 'image', scene, backdrop: await imageBackdrop(file, epoch) })); });
  function loadImage(art) {
    const key = sourceKey(art);
    if (key && imageKey === key && !imageFailed) return imagePromise;
    const token = ++imageLoad; clearTimeout(imageTimer); if (imageResolve) imageResolve(false); imageResolve = null; imageKey = key; imageReady = false; imageFailed = false; image = null;
    if (['solid', 'transparent'].includes(art.background)) { imageReady = true; imagePromise = Promise.resolve(true); warning('', 'render-source'); schedulePaint(); return imagePromise; }
    if (!key) { imagePromise = Promise.resolve(false); warning('此作品底图尚未就绪或没有有效底图；请打开「背景」选择或重试。原内容保留。', 'render-source'); schedulePaint(); return imagePromise; }
    image = new Image(); imagePromise = new Promise(resolve => { imageResolve = resolve; });
    let completed = false;
    const finish = success => { if (token !== imageLoad || completed) return; completed = true; clearTimeout(imageTimer); imageReady = success; imageFailed = !success; if (imageResolve) imageResolve(success); imageResolve = null; warning(success ? '' : '此作品的底图无法读取；原数据保留。请重试，未改用其他画面。', 'render-source'); schedulePaint(); };
    image.onload = () => finish(image.naturalWidth > 0 && image.naturalHeight > 0); image.onerror = () => finish(false); imageTimer = setTimeout(() => finish(false), 1800); image.src = key; return imagePromise;
  }
  function wrappedText(text, x, y, width, step, maxLines) { let line = '', rows = 0; for (const char of text.replace(/\r/g, '')) { if (char === '\n' || (context.measureText(line + char).width > width && line)) { if (line) context.fillText(line, x, y); if (++rows >= maxLines) return; y += step; line = char === '\n' ? '' : char; } else line += char; } if (line && rows < maxLines) context.fillText(line, x, y); }
  function previewResolution() {
    let box;
    try { box = canvas.getBoundingClientRect(); } catch (_) { return [WIDTH, HEIGHT]; }
    if (!box || !finite(box.width) || !finite(box.height) || box.width <= 0 || box.height <= 0) return [WIDTH, HEIGHT];
    const dpr = finite(window.devicePixelRatio) && window.devicePixelRatio > 0 ? Math.max(1, Math.min(MAX_DPR, window.devicePixelRatio)) : 1;
    // Exact 8:5 aspect, rounded up in 8x5 units. Extreme finite CSS sizes clamp instead of allocating unboundedly.
    const units = Math.max(1, Math.min(OUTPUT_WIDTH / 8, Math.ceil(Math.min(2, Math.max(box.width / WIDTH, box.height / HEIGHT) * dpr) * WIDTH / 8)));
    return [units * 8, units * 5];
  }
  function paintArtifact(artifact, options = {}) {
    if (!context || !fogContext) { status('Canvas 不可用；文字仍可保存，但不能绘画或导出。'); return false; }
    const [width, height] = options.thumbnail ? [THUMB_WIDTH, THUMB_HEIGHT] : options.output ? [OUTPUT_WIDTH, OUTPUT_HEIGHT] : previewResolution();
    resizeBuffers(width, height); context.scale(width / WIDTH, height / HEIGHT); context.globalCompositeOperation = 'source-over'; context.globalAlpha = 1; context.filter = 'none';
    if (artifact.kind === 'focus') { context.fillStyle = '#ffffff'; context.shadowColor = 'rgba(0,0,0,.45)'; context.shadowBlur = 4 * width / WIDTH; context.font = '64px sans-serif'; context.fillText(duration(artifact.record.elapsedMs), 100, 320); context.font = '28px sans-serif'; context.fillText(new Date(artifact.record.endedAt).toLocaleString(), 100, 380); return true; }
    const art = artifact.artwork, key = sourceKey(art);
    const source = options.thumbnail ? options.decoded : image;
    let ready = options.thumbnail ? !!source : imageReady && imageKey === key;
    if (art.background === 'solid') { context.fillStyle = art.backgroundColor; context.fillRect(0, 0, WIDTH, HEIGHT); ready = true; }
    else if (art.background === 'transparent') ready = true;
    else if (ready) { try { const scale = Math.max(WIDTH / source.naturalWidth, HEIGHT / source.naturalHeight), w = source.naturalWidth * scale, h = source.naturalHeight * scale; context.drawImage(source, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h); } catch (_) { ready = false; if (!options.thumbnail) { imageReady = false; imageFailed = true; warning('原底图绘制失败；数据保留，未替换背景。', 'render-source'); } } }
    // No grading, automatic haze, title, text panel, footer, signature or watermark.
    const haze = fogAmount(art);
    if (haze > 0) { fogContext.scale(width / WIDTH, height / HEIGHT); fogContext.globalAlpha = 1; fogContext.globalCompositeOperation = 'source-over'; fogContext.fillStyle = 'rgba(235,240,242,' + haze + ')'; fogContext.fillRect(0, 0, WIDTH, HEIGHT); fogContext.globalCompositeOperation = 'destination-out'; art.strokes.filter(stroke => stroke.tool === 'scratch').forEach(stroke => strokePath(fogContext, stroke)); fogContext.globalCompositeOperation = 'source-over'; context.drawImage(fog, 0, 0, WIDTH, HEIGHT); }
    const strokes = art.strokes.filter(stroke => stroke.tool !== 'scratch');
    if (strokes.length && rendererFailed) { if (!options.thumbnail) warning('笔刷模块不可用，原笔迹数据保留；暂不能完整预览或导出。', 'brush'); ready = false; }
    else if (paintContext && !rendererFailed) {  paintContext.globalCompositeOperation = 'source-over'; paintContext.globalAlpha = 1; paintContext.filter = 'none'; let ok = true; try { for (const stroke of strokes) if (!window.LockInStudioBrushes.drawStroke(paintContext, stroke, width, height)) { ok = false; break; } } catch (_) { ok = false; } if (!ok) { if (!options.thumbnail) disableBrushes(); ready = false; } else if (strokes.length) context.drawImage(paint, 0, 0, WIDTH, HEIGHT); }
    for (const text of textObjects(art)) if (text.phrase.trim()) { if (!fontReady(text.font)) { ready = false; continue; } const layout = textLayout(text); context.save(); context.fillStyle = text.color; context.font = text.size + 'px ' + fonts.family(text.font); context.textBaseline = 'top'; context.shadowColor = 'rgba(0,0,0,.45)'; context.shadowBlur = 3 * width / WIDTH; context.shadowOffsetY = width / WIDTH; layout.lines.forEach((line, index) => { if (line) context.fillText(line, text.x * WIDTH, text.y * HEIGHT + index * text.size * 1.3); }); context.restore(); }
    if (art.time && art.time.enabled) { const stamp = art.time, id = stamp.font || 'sans'; if (!fontReady(id)) ready = false; else { context.save(); context.fillStyle = stamp.color; context.textBaseline = 'top'; context.shadowColor = 'rgba(0,0,0,.45)'; context.shadowBlur = 3 * width / WIDTH; for (const line of timeLines(stamp)) { context.font = stamp.size * line.ratio + 'px ' + fonts.family(id); context.fillText(line.value, stamp.x * WIDTH, stamp.y * HEIGHT + stamp.size * line.offset); } context.restore(); } }
    return ready;
  }
  function currentArtifact() { return page === 'inspect' ? selected : artwork ? { kind: 'diy', artwork } : null; }
  function schedulePaint() { if (painting || exporting || !opened || !['editor', 'inspect'].includes(page)) return; painting = requestAnimationFrame(() => { serializeRender(() => { painting = 0; if (!opened || exporting || !['editor', 'inspect'].includes(page)) return; const artifact = currentArtifact(); if (!artifact) return; prepareDisplayFonts(artifact); try { canvas.classList.toggle('studio-transparent', artifact.kind === 'diy' && artifact.artwork.background === 'transparent'); paintArtifact(artifact); selectionOverlay(); } catch (_) { status('绘制失败；笔迹仍保留，请重试或保存。'); return; } $('#studio-image-state').textContent = artifact.kind === 'focus' ? '真实专注记录；PNG 仅含实际时长与日期。' : imageReady ? artifact.artwork.background === 'solid' ? '作品使用明确选择的纯色底图。' : artifact.artwork.background === 'transparent' ? '作品使用透明底图；导出保留透明。' : artifact.artwork.backdrop ? '使用此作品保存的静态底图；不随之后换景改变。' : '旧作品：使用原内置场景海报，未自动迁移。' : '此作品底图尚未就绪，未替换为其他画面；界面下方仍是你的实时背景。'; }).catch(() => { painting = 0; }); }); }
  function pngBlob() {
    return new Promise((resolve, reject) => {
      let done = false; const owner = {}; nativePNG = owner;
      const release = () => { if (nativePNG === owner) nativePNG = null; };
      const timer = setTimeout(() => { if (!done) { done = true; reject(new Error('PNG 编码超时；原生编码返回前不会重用画布，请稍后重试')); } }, 6000);
      try {
        canvas.toBlob(blob => {
          release(); if (done) { schedulePaint(); return; }
          done = true; clearTimeout(timer);
          if (!blob || blob.type !== 'image/png') reject(new Error('PNG 编码失败')); else resolve(blob);
        }, 'image/png');
      } catch (error) { release(); done = true; clearTimeout(timer); reject(error); }
    });
  }
  function artifactFilename(snapshot) { return (snapshot.kind === 'focus' ? '专注记录-' + dayKey(snapshot.record.endedAt) : (snapshot.artwork.title || '作品').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 64)) + '.png'; }
  function clearPreparedShare() { shareEpoch++; preparedShare = null; $('#studio-share-ready').hidden = true; }
  function releaseDownloads() { downloadURLs.forEach(url => URL.revokeObjectURL(url)); downloadURLs.clear(); }
  function downloadPNG(blob, filename) {
    const url = URL.createObjectURL(blob), link = document.createElement('a'); downloadURLs.add(url);
    try { link.href = url; link.download = filename; document.body.appendChild(link); link.click(); }
    catch (error) { URL.revokeObjectURL(url); downloadURLs.delete(url); throw error; }
    finally { link.remove(); }
    setTimeout(() => { if (downloadURLs.delete(url)) URL.revokeObjectURL(url); }, 30000);
  }
  function canShareFile(file) {
    try { return !!file && typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] }) === true; }
    catch (_) { return false; }
  }
  function presentPrepared(prepared, message, native = canShareFile(prepared.file)) {
    if (preparedShare !== prepared || !prepared.live()) return;
    $('#studio-share-message').textContent = '「' + prepared.label + '」：' + message;
    $('[data-action="share-ready"]').hidden = !native;
    $('#studio-share-ready').hidden = false;
    status(message);
  }
  // A fresh button gesture is used for retry. No await precedes navigator.share.
  // All tests mock this API; native invocation exists only on these user actions.
  async function openPreparedShare() {
    const prepared = preparedShare;
    if (!prepared || exporting || saving || !prepared.live()) { if (prepared) clearPreparedShare(); return false; }
    if (!canShareFile(prepared.file)) { presentPrepared(prepared, '此浏览器不支持文件分享；可下载 PNG 后自行发送。', false); return false; }
    exporting = true; const unlock = busyControls(true, false);
    try {
      const promise = navigator.share({ files: [prepared.file] });
      await promise;
      if (preparedShare === prepared && prepared.live()) { clearPreparedShare(); status('已交给系统分享；不代表收件人已收到。'); }
      return true;
    } catch (error) {
      if (preparedShare !== prepared || !prepared.live()) return false;
      if (error && error.name === 'AbortError') { clearPreparedShare(); status('已取消分享；未下载，也未保存或清空作品。'); }
      else presentPrepared(prepared, error && error.name === 'NotAllowedError' ? '分享未获允许或点击授权已过期；请点「打开分享」重试，或下载 PNG。' : '系统分享未完成；可重试「打开分享」，或下载 PNG。');
      return false;
    } finally { exporting = false; unlock(); schedulePaint(); }
  }
  function downloadPreparedShare() {
    const prepared = preparedShare;
    if (!prepared || exporting || saving || !prepared.live()) { if (prepared) clearPreparedShare(); return false; }
    try { downloadPNG(prepared.blob, prepared.filename); clearPreparedShare(); status('PNG 已生成，请确认下载；尚未分享。'); return true; }
    catch (_) { presentPrepared(prepared, 'PNG 下载未完成；文件仍保留，可重试。'); return false; }
  }
  // Freeze saved object identity AND exact vectors/source before any async boundary.
  // Draft source candidates are not accepted mid-share; an explicit new gesture can retry.
  function frozenOutput(artifact) {
    const saved = artifact && artifact.id ? items.find(item => item.id === artifact.id) : null;
    const original = saved || artwork, snapshot = clone(saved || artifact);
    const epoch = generation, view = viewEpoch, originalPage = page, rev = revision, source = captureEpoch;
    return { snapshot, live: () => opened && epoch === generation && view === viewEpoch && page === originalPage && (saved ? items.find(item => item.id === saved.id) === saved : artwork === original && revision === rev && captureEpoch === source) };
  }
  async function outputBlob(frozen) {
    const { snapshot, live } = frozen;
    if (!await fonts.ensure(artifactFonts(snapshot))) throw new Error('作品字体加载失败，请在文字或时间面板重试');
    if (!live()) throw new Error('作品视图已改变，操作已取消');
    if (snapshot.kind === 'diy' && !await loadImage(snapshot.artwork)) throw new Error('此作品的背景尚未就绪或不可用；未改用其他画面。请重试，或在「背景」明确选择海报');
    if (!live()) throw new Error('作品视图已改变，操作已取消');
    return serializeRender(async () => {
      if (!live()) throw new Error('作品视图已改变，操作已取消');
      if (!paintArtifact(snapshot, { output: true })) throw new Error('原背景未能绘制，未替换作品');
      const blob = await pngBlob();
      if (!live()) throw new Error('作品视图已改变，操作已取消');
      return blob;
    });
  }
  async function shareArtifact(artifact) {
    if (!artifact || exporting || saving || !opened || !context || !fogContext) return false;
    finishStroke(); clearPreparedShare();
    invalidateSource(); const frozen = frozenOutput(artifact), token = shareEpoch;
    exporting = true; const unlock = busyControls(true, false); root.classList.add('studio-exporting'); $('#studio-text-selection').hidden = true;
    try {
      status('准备分享 PNG…'); const blob = await outputBlob(frozen);
      if (token !== shareEpoch || !frozen.live()) throw new Error('作品视图已改变，分享已取消');
      const filename = artifactFilename(frozen.snapshot); let file = null;
      try { file = new File([blob], filename, { type: 'image/png', lastModified: Date.now() }); } catch (_) { /* Explicit PNG fallback remains available. */ }
      preparedShare = { file, blob, filename, live: frozen.live, label: frozen.snapshot.kind === 'focus' ? itemTitle(frozen.snapshot) : frozen.snapshot.artwork.title || '当前作品' };
      // PNG preparation can consume transient activation. Never pretend unsupported
      // sharing succeeded, and never auto-download after cancellation/failure.
      if (!canShareFile(file)) presentPrepared(preparedShare, '此浏览器不支持文件分享；可下载 PNG 后自行发送。', false);
      else if (navigator.userActivation && navigator.userActivation.isActive === false) presentPrepared(preparedShare, 'PNG 已就绪；请点「打开分享」选择去向。');
      else {
        exporting = false; unlock();
        return await openPreparedShare();
      }
      return true;
    } catch (error) { clearPreparedShare(); status('分享准备失败：' + (error.message || '浏览器无法生成 PNG') + '。原作品未修改，可重试。'); return false; }
    finally { exporting = false; root.classList.remove('studio-exporting'); unlock(); schedulePaint(); }
  }
  async function exportArtifact(artifact) {
    if (!artifact || exporting || saving || !opened || !context || !fogContext) { status('无法导出：未选作品或 Canvas 不可用。'); return false; }
    finishStroke(); invalidateSource(); const frozen = frozenOutput(artifact);
    exporting = true; const unlock = busyControls(true, false); root.classList.add('studio-exporting'); $('#studio-text-selection').hidden = true;
    try {
      status('准备 PNG…'); const blob = await outputBlob(frozen);
      downloadPNG(blob, artifactFilename(frozen.snapshot)); status('PNG 已生成，请确认下载'); return true;
    } catch (error) { status('PNG 导出失败：' + (error.name === 'SecurityError' ? '所选背景受浏览器跨源限制；未改用其他背景' : error.message || '浏览器不支持或空间不足') + '。原作品未修改，可重试。'); return false; }
    finally { exporting = false; root.classList.remove('studio-exporting'); unlock(); schedulePaint(); }
  }
  async function setPreferences(change) { try { await serial(async () => { const snapshot = Object.assign({}, preferences, change); await transaction(['meta'], 'readwrite', (tx, set) => { tx.objectStore('meta').put(snapshot, 'preferences'); set(true); }); preferences = snapshot; }); $('#studio-invitations').checked = preferences.invitations; warning('', 'preferences'); return true; } catch (error) { warning(errorText(error) + ' 邀请偏好未持久保存。', 'preferences'); $('#studio-invitations').checked = preferences.invitations; return false; } }
  async function archive(record) {
    if (!validRecord(record)) return false; const copied = clone(record), id = 'focus:' + copied.id, item = { version: VERSION, id, kind: 'focus', source: 'core-settlement', createdAt: copied.endedAt, updatedAt: copied.endedAt, record: copied };
    try { const stored = await serial(() => transaction(['items', 'drafts', 'meta'], 'readwrite', (tx, set, abort) => { requestResult(tx, 'meta', 'deleted-focus-ids', deleted => { if (deleted !== undefined && (!Array.isArray(deleted) || deleted.length > 256 || !deleted.every(value => validString(value, 180)))) { abort(new Error('corrupt deletion metadata')); return; } if (deleted && deleted.includes(id)) { set(null); return; } requestResult(tx, 'items', id, existing => { if (existing) { if (validItem(existing)) set(existing); else abort(new Error('corrupt existing receipt')); return; } cappedWrite(tx, item, undefined, set, abort); }); }); })); if (!stored) return false; items = items.filter(value => value.id !== id).concat([clone(stored)]); failedArchives.delete(copied.id); if (!failedArchives.size && !archiveOverflow) warning('', 'archive'); if (opened && page === 'collection') renderCollection(); return true; }
    catch (error) { if (failedArchives.size < 128) failedArchives.add(copied.id); else archiveOverflow = true; warning('专注累计已由核心结算，但本页仍有记录卡未归档（' + failedArchives.size + (archiveOverflow ? '+' : '') + '）。' + errorText(error) + ' 不会伪称已保存；本页后续重复结算通知可重试，离页后不保证补齐。', 'archive'); return false; }
  }
  window.addEventListener('lockin:session-settled', event => { if (window.LockInRecords) return; /* v60 ledger owns new records; old gallery entries stay readable. */ try { const record = event.detail; if (!validRecord(record)) return; const job = archive(clone(record)); archiveJobs.set(record.id, job); if (archiveJobs.size > 128) archiveJobs.delete(archiveJobs.keys().next().value); } catch (_) { warning('专注核心不受影响；创作归档通知未能处理。'); } });
  window.addEventListener('lockin:session-ended', event => {
    if (window.LockInRecords) return; // New records/awards use their own lightweight UI, no per-session image card.
    const detail = event.detail; if (!detail || !detail.committed || typeof detail.id !== 'string') return;
    const token = ++ending, epoch = generation, background = JSON.stringify(app.getBackground()), job = archiveJobs.get(detail.id); if (!job) return;
    (async () => { await ready; if (!await job) return; const today = dayKey(Date.now()); const available = () => { const f = app.getFocus(); return token === ending && epoch === generation && !opened && !document.hidden && f.state === 'clock' && !f.recovery && !f.editing && background === JSON.stringify(app.getBackground()); }; if (!available() || !preferences.invitations || preferences.lastDay === today) return; if (!await setPreferences({ lastDay: today }) || !available() || !preferences.invitations) return; const item = items.find(value => value.id === 'focus:' + detail.id); if (!item) return; receiptId = item.id; receipt.querySelector('#studio-receipt-text').textContent = '已结束 ' + duration(item.record.elapsedMs) + ' · 本次专注记录卡已本地归档（非正式成就规则）。'; receipt.hidden = false; })().catch(() => { warning('记录卡已尝试归档，邀请未能显示；可从仓库查看实际已存记录。'); });
  });
  receipt.addEventListener('click', event => { event.stopPropagation(); const button = event.target.closest('[data-receipt]'); if (!button) return; const action = button.dataset.receipt; hideReceipt(); if (action === 'disable') setPreferences({ invitations: false }).then(ok => { if (ok) transient('已永久关闭创作邀请；可在创作 / 仓库的偏好页重新开启。归档与 DIY 不受影响。'); }); if (action === 'create') open('editor'); if (action === 'view') open('collection').then(ok => { if (ok) inspect(receiptId); }); });
  nav.addEventListener('click', event => { event.stopPropagation(); const button = event.target.closest('[data-studio-open]'); if (button) open(button.dataset.studioOpen); });
  root.addEventListener('click', event => { event.stopPropagation(); const button = event.target.closest('button'); if (!button || exporting || saving) return;
    if (button.hasAttribute('data-panel-close')) { closePanel(); const trigger = root.querySelector(page === 'editor' ? '[data-tool="' + tool + '"]' : '[data-panel-toggle="menu"]'); if (restorableFocus(trigger)) trigger.focus(); else root.focus(); return; }
    if (button.dataset.textId) { finishStroke(); actionGroup = ''; selectedTextId = button.dataset.textId; syncTextControls(); changed(); if (panel !== 'text') showPanel('text'); $('#studio-phrase').focus({ preventScroll: true }); schedulePaint(); return; }
    if (button.dataset.panelToggle) { showPanel(button.dataset.panelToggle); return; }
    if (button.dataset.page) { switchPage(button.dataset.page); return; }
    if (button.dataset.tool) { finishStroke(); const same = tool === button.dataset.tool; tool = button.dataset.tool; root.querySelectorAll('[data-tool]').forEach(b => b.setAttribute('aria-pressed', String(b === button))); $('#studio-brush-name').textContent = tool === 'scratch' ? '擦雾' : tool === 'erase' ? '橡皮' : '墨迹'; $('#studio-ink-color').hidden = ['scratch', 'erase'].includes(tool); $('#studio-brush-kind-label').hidden = tool === 'scratch'; $('#studio-opacity-label').hidden = tool === 'scratch'; $('#studio-fog-label').hidden = tool !== 'scratch'; $('#studio-width').max = tool === 'scratch' ? 48 : 96; for (const option of $('#studio-brush-kind').options) option.disabled = tool === 'erase' && !['round', 'soft'].includes(option.value); if (tool === 'erase' && !['round', 'soft'].includes($('#studio-brush-kind').value)) $('#studio-brush-kind').value = 'round'; if (tool === 'scratch' && Number($('#studio-width').value) > 48) $('#studio-width').value = 48; if (tool === 'scratch' && !fogAmount(artwork)) { checkpoint(); artwork.fog = .08; $('#studio-fog').value = 8; changed(); } if (!same) closePanel(); if (tool === 'text') focusOwnText(); else showPanel(tool === 'local' ? 'local' : 'brush'); canvas.dataset.tool = tool; syncEditorHint(); return; }
    if (button.dataset.filter) { selectCollectionFilter(button.dataset.filter); return; }
    const actions = { 'share-draft': () => shareArtifact({ kind: 'diy', artwork }), 'share-item': () => shareArtifact(selected), 'share-card': () => shareArtifact(items.find(item => item.id === button.dataset.cardId)), 'delete-card': () => deleteItem(button.dataset.cardId), 'share-ready': openPreparedShare, 'share-download': downloadPreparedShare, 'share-cancel': () => { clearPreparedShare(); status('已取消分享；未下载或发送。'); }, 'gallery-more': () => { const session = gallerySession, focused = document.activeElement === button; if (session) { appendGallery(session); refreshGalleryMedia(session); if (focused && button.hidden) { const target = $('#studio-list').lastElementChild?.querySelector('.studio-thumbnail, button[data-award-id]') || $('[data-filter="' + filter + '"]'); target.focus({ preventScroll: true }); } } }, 'font-retry': () => { syncFontSample(true); syncTimeSample(true); const current = currentArtifact(); if (current) fonts.ensure(artifactFonts(current)).then(() => schedulePaint()); }, 'time-font-retry': () => syncTimeSample(true), close, save: saveArtwork, new: newArtwork, undo, redo: redoStroke, clear: resetArtwork, reset: resetArtwork, 'add-text': addText, 'delete-text': deleteText, 'import-image': () => $('#studio-image-file').click(), back: () => switchPage('collection'), edit: editSelected, delete: deleteSelected, 'use-current': () => useCurrentBackground(true), 'use-poster': usePoster, 'use-solid': () => useFlatBackground('solid'), 'use-transparent': () => useFlatBackground('transparent'), 'refresh-time': refreshTime, 'export-draft': () => exportArtifact({ kind: 'diy', artwork }), 'export-item': () => exportArtifact(selected) }; const action = actions[button.dataset.action]; if (action) Promise.resolve(action()).catch(error => { warning('创作操作失败：' + (error.message || '请重试') + '。原记录未声称保存成功。'); }); });
  ['pointerdown', 'pointermove', 'touchstart', 'touchend'].forEach(type => root.addEventListener(type, event => event.stopPropagation()));
  // Bubble boundary: target listeners and native editing receive every ordinary key first; core document timer shortcuts do not.
  root.addEventListener('keydown', event => { if (!opened) return; event.stopPropagation(); if (event.isComposing || event.keyCode === 229 || composingText) return; if (event.key === 'Escape' && !event.isComposing) { event.preventDefault(); if (panel) { closePanel(); (['editor', 'inspect'].includes(page) ? canvas : $('[data-panel-toggle="menu"]')).focus(); } else close(); return; } if (event.key === 'Delete' && page === 'editor' && tool === 'text' && !event.target.closest('input,textarea,select,[contenteditable]')) { event.preventDefault(); deleteText(); return; } if (event.key !== 'Tab') return; const controls = Array.from(root.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], summary, [tabindex="0"]')).filter(focusable); if (!controls.length) { event.preventDefault(); root.focus(); return; } const first = controls[0], last = controls[controls.length - 1]; if (event.shiftKey && (document.activeElement === first || document.activeElement === root)) { event.preventDefault(); last.focus(); } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === root)) { event.preventDefault(); first.focus(); } });
  document.addEventListener('focusin', event => { if (opened && !root.contains(event.target)) root.focus({ preventScroll: true }); }, true);
  function focusable(element) { if (element.closest('[hidden], [inert]') || element.disabled || element.type === 'hidden') return false; for (let parent = element.parentElement; parent && parent !== root; parent = parent.parentElement) if (parent.tagName === 'DETAILS' && !parent.open && !parent.querySelector('summary')?.contains(element)) return false; const style = getComputedStyle(element); return style.display !== 'none' && style.visibility !== 'hidden'; }
  let composingText = false;
  root.addEventListener('compositionstart', () => { composingText = true; });
  root.addEventListener('compositionend', () => { composingText = false; });
  root.addEventListener('focusout', () => { actionGroup = ''; });
  root.addEventListener('change', () => { actionGroup = ''; });
  function disableBrushes() { rendererFailed = true; root.querySelectorAll('[data-tool="ink"], [data-tool="erase"], [data-tool="local"]').forEach(button => { button.disabled = true; }); warning('笔刷模块不可用，原笔迹数据保留；文字与仓库仍可使用。', 'brush'); }
  if (rendererFailed) disableBrushes();
  function refreshTime() { if (!artwork || exporting || saving || !artwork.time || !artwork.time.enabled) return; const next = currentTimeStyle(); if (JSON.stringify(next) === JSON.stringify(timeStyle(artwork))) return; checkpoint(); artwork.time = next; changed(); syncTimeControls(); }
  $('#studio-time-enabled').addEventListener('change', event => { if (!artwork || exporting || saving || event.target.checked === !!artwork.time?.enabled) return; checkpoint(); artwork.time = Object.assign({}, event.target.checked ? currentTimeStyle() : artwork.time, { enabled: event.target.checked }); changed(); syncTimeControls(); });
  for (const key of ['x', 'y', 'size', 'color', 'font', 'format']) $('#studio-time-' + key).addEventListener(['font', 'format'].includes(key) ? 'change' : 'input', event => { if (!artwork || exporting || saving) return; const value = ['color', 'font', 'format'].includes(key) ? event.target.value : Number(event.target.value) / (['x', 'y'].includes(key) ? 100 : 1), prior = timeStyle(artwork); if (value === prior[key]) return; const next = Object.assign({}, prior, { [key]: value }); if (!validTime(next) || key === 'font' && !fonts.has(value)) { status('旧版时间还没有日期；先点「更新为此刻」。'); syncTimeControls(); return; } checkpoint('time-' + key); artwork.time = next; changed(); syncTimeControls(); });
  $('#studio-local-kind').addEventListener('change', event => { $('#studio-local-opacity').value = event.target.value === 'dim' ? 18 : 15; });
  $('#studio-title').addEventListener('input', event => { if (!artwork || exporting || saving) return; checkpoint('title'); artwork.title = event.target.value; changed(); });
  $('#studio-phrase').addEventListener('input', event => { if (!artwork || exporting || saving) return; checkpoint('phrase-' + (selectedTextId || 'new')); const text = editableText(); if (!text) return; text.phrase = event.target.value.slice(0, 240); text.quoteSource = 'own'; actionGroup = 'phrase-' + selectedTextId; $('#studio-quote').value = 'own'; quoteGuidance(); changed(); syncTextList(); });
  $('#studio-quote').addEventListener('change', event => { if (!artwork || exporting || saving) return; checkpoint('quote'); const text = editableText(); if (text) text.quoteSource = event.target.value; quoteGuidance(); changed(); syncTextList(); });
  for (const key of ['x', 'y', 'size', 'color', 'font']) $('#studio-text-' + key).addEventListener(key === 'font' ? 'change' : 'input', event => { if (!artwork || exporting || saving) return; const value = ['color', 'font'].includes(key) ? event.target.value : Number(event.target.value) / (['x', 'y'].includes(key) ? 100 : 1), next = Object.assign({}, selectedText() || textStyle(artwork), { [key]: value }); if (!validText(next) || key === 'font' && !fonts.has(value)) return; checkpoint('text-' + selectedTextId + '-' + key); const text = editableText(); if (text) text[key] = value; changed(); syncTextList(); if (key === 'font') syncFontSample(true); });
  $('#studio-fog').addEventListener('input', event => { if (!artwork || exporting || saving) return; checkpoint('fog'); artwork.fog = Math.max(0, Math.min(.15, Number(event.target.value) / 100)); changed(); });
  $('#studio-invitations').addEventListener('change', event => { const checked = event.target.checked; setPreferences({ invitations: checked }).then(ok => { if (ok) status(checked ? '已重新开启将来的创作邀请（仍每天最多一次）。' : '已关闭将来的创作邀请；专注记录继续自动归档。'); }); });
  THEMES.forEach((theme, i) => { const option = document.createElement('option'); option.value = theme; option.textContent = LABELS[i]; $('#studio-scene').appendChild(option); });
  function syncNavigation() { const focus = app.getFocus(); nav.classList.toggle('studio-faded', focus.state === 'focus' && !document.getElementById('app').classList.contains('focus-ui-visible')); if (focus.state !== 'clock' || focus.recovery || focus.editing) hideReceipt(); }
  const observer = new MutationObserver(syncNavigation); observer.observe(document.getElementById('app'), { attributes: true, attributeFilter: ['class'] }); syncNavigation();
  window.addEventListener('resize', schedulePaint);
  // Layout/panel/orientation and monitor changes are event-driven, never a continuous RAF loop.
  if (typeof ResizeObserver === 'function') { const previewObserver = new ResizeObserver(schedulePaint); previewObserver.observe(canvas); }
  if (window.visualViewport) window.visualViewport.addEventListener('resize', schedulePaint);
  let resolutionQuery = null;
  function watchResolution() {
    if (resolutionQuery) { if (resolutionQuery.removeEventListener) resolutionQuery.removeEventListener('change', resolutionChanged); else if (resolutionQuery.removeListener) resolutionQuery.removeListener(resolutionChanged); }
    if (typeof window.matchMedia !== 'function') return;
    resolutionQuery = window.matchMedia('(resolution: ' + (finite(window.devicePixelRatio) && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1) + 'dppx)');
    if (resolutionQuery.addEventListener) resolutionQuery.addEventListener('change', resolutionChanged); else if (resolutionQuery.addListener) resolutionQuery.addListener(resolutionChanged);
  }
  function resolutionChanged() { watchResolution(); schedulePaint(); }
  watchResolution();
  window.addEventListener('beforeunload', event => { if (dirty || pendingDraft) { event.preventDefault(); event.returnValue = ''; } });
  window.addEventListener('pagehide', () => { suspended = true; unmountCards(); finishStroke(); if (dirty) flushDraft().catch(() => {}); hideReceipt(); invalidateSource(); clearPreparedShare(); releaseDownloads(); cancelGallery(); stopGalleryTheme(); presentation(false); restoreInert(); generation++; });
  window.addEventListener('pageshow', () => { suspended = false; restoreInert(); if (opened) { setInert(); presentation(true); if (page === 'collection') renderCollection(); } schedulePaint(); });
  const ready = serial(async () => {
    try { const loaded = await transaction(['items', 'drafts', 'meta'], 'readonly', (tx, set) => { const result = {}; set(result); requestResult(tx, 'items', undefined, value => { result.items = value; }); requestResult(tx, 'drafts', 'current', value => { result.draft = value; }); requestResult(tx, 'meta', 'preferences', value => { result.preferences = value; }); }); let corrupt = false; items = (loaded.items || []).filter(value => { const valid = validItem(value); if (!valid) corrupt = true; return valid; }).map(clone); if (loaded.draft) { if (validDraft(loaded.draft)) draft = clone(loaded.draft); else { corrupt = true; corruptDraft = true; } } if (loaded.preferences) { const pref = loaded.preferences; if (typeof pref.invitations === 'boolean' && validString(pref.lastDay, 10) && (!pref.lastDay || /^\d{4}-\d{2}-\d{2}$/.test(pref.lastDay))) preferences = clone(pref); else corrupt = true; } $('#studio-invitations').checked = preferences.invitations; if (corrupt) warning('检测到损坏的创作数据：已隔离、不执行、不展示，原数据仍保留。保存仍受原始数据容量限制。', 'data'); if ((loaded.items || []).length > MAX_ITEMS || byteSize(loaded.items || []) > MAX_BYTES) warning('已有创作数据超出基础版容量；请先删除不需要的有效卡片，再保存。'); }
    catch (error) { warning(errorText(error) + ' 可临时创作和导出，但未提交的作品刷新后会丢失。'); } return true;
  });
  // UI-only bridge: the warehouse owns modal/inert/presentation; cards own their designs.
  function isCollectionHost(host) { return opened && !closing && !suspended && page === 'collection' && ['all', 'achievements'].includes(filter) && host === $('#studio-achievement-host') && !host.closest('[hidden]'); }
  function mountCards() {
    const host = $('#studio-achievement-host'), cards = window.LockInAchievementCards;
    cardsMount = cards && isCollectionHost(host) ? cards.mountWarehouse(host) : Promise.resolve(false);
    return cardsMount;
  }
  function unmountCards() { window.LockInAchievementCards?.unmountWarehouse(); gallery.dataset.cardsPage = 'gallery'; $('.studio-gallery-heading').hidden = false; $('#studio-legacy-section').hidden = false; }
  async function selectCollectionFilter(value) {
    if (value === 'focus') value = 'achievements'; // Read-only UI alias for existing callers.
    if (!opened || closing || suspended || page !== 'collection' || saving || exporting || !['all', 'diy', 'achievements'].includes(value)) return false;
    unmountCards();
    clearPreparedShare(); filter = value; gallery.scrollTop = 0; renderCollection();
    await cardsMount;
    return opened && !suspended && page === 'collection' && filter === value;
  }
  root.addEventListener('lockin-warehouse-cards-view', event => {
    if (!isCollectionHost(event.target)) return;
    const next = event.detail.page, previous = gallery.dataset.cardsPage;
    if (next !== 'gallery') {
      galleryReturnPosition = rememberGalleryPosition();
      if (galleryReturnPosition && event.detail.awardId) galleryReturnPosition.focusId = 'award:' + event.detail.awardId;
      cancelGallery();
    }
    gallery.dataset.cardsPage = next;
    $('.studio-gallery-heading').hidden = next !== 'gallery';
    $('#studio-legacy-section').hidden = next !== 'gallery';
    if (next === 'gallery' && previous && previous !== 'gallery') { const saved = galleryReturnPosition; galleryReturnPosition = null; renderCollection(saved); }
  });
  root.addEventListener('lockin-warehouse-cards-change', event => {
    if (isCollectionHost(event.target) && gallery.dataset.cardsPage === 'gallery') renderCollection(rememberGalleryPosition());
  });
  root.addEventListener('lockin-warehouse-cards-media', event => { if (isCollectionHost(event.target)) refreshGalleryMedia(gallerySession); });
  window.LockInStudio = Object.freeze({ ready, open, close, selectCollectionFilter, isCollectionHost, getItems: () => clone(items) });
})();
