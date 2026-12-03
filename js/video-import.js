/* LockIn — 仅超限新视频的本地、有界、需手动确认的静音副本流程。
 * Mediabunny 1.65.1 (MPL-2.0) 负责容器与原生 WebCodecs；不上传、不播放源片。
 */
(function () {
  'use strict';
  const MAX_BYTES = 100 * 1024 * 1024, MAX_SECONDS = 180;
  const MAX_SOURCE_BYTES = 1024 * 1024 * 1024, MAX_SOURCE_SECONDS = 1200;
  const FALLBACK = '此设备不支持本地视频优化，请在系统照片/视频编辑器中裁剪并导出 SDR H.264 MP4（≤180秒、≤100MiB）后重新导入。';
  const panel = document.getElementById('video-import-panel');
  let libraryPromise = null, active = null;
  function abortError() { const error = new Error('视频优化已取消，原文件与已有素材保留'); error.name = 'AbortError'; return error; }
  function check(job) {
    if (job.cancelled || (job.signal && job.signal.aborted)) throw abortError();
    if (job.outputOverflow) throw job.outputOverflow;
  }
  function loadLibrary() {
    if (window.Mediabunny) return Promise.resolve(window.Mediabunny);
    if (libraryPromise) return libraryPromise;
    libraryPromise = new Promise(function (resolve, reject) {
      const script = document.createElement('script'); let done = false;
      const timer = setTimeout(function () { finish(new Error('本地优化组件加载超时，请重试')); }, 15000);
      function finish(error) {
        if (done) return; done = true; clearTimeout(timer); script.onload = script.onerror = null;
        if (error) { script.remove(); libraryPromise = null; reject(error); } else resolve(window.Mediabunny);
      }
      script.src = 'vendor/mediabunny-1.65.1.min.js'; script.async = true;
      script.onload = function () { finish(window.Mediabunny ? null : new Error('本地优化组件不可用')); };
      script.onerror = function () { finish(new Error('本地优化组件加载失败，请检查 vendor 文件是否齐全')); };
      document.head.appendChild(script);
    }); return libraryPromise;
  }
  function dimensions(width, height) {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width < 2 || height < 2 || width > 8192 || height > 8192 || width * height > 34000000) throw new Error('源视频尺寸超出本地安全范围（最多8192边长/3400万像素），请先在系统编辑器导出');
    const landscape = width >= height;
    const scale = Math.min(1, (landscape ? 1920 : 1080) / width, (landscape ? 1080 : 1920) / height);
    // 偶数边长适配 H.264；contain 保持画面比例，不拉伸、不放大、不裁边。
    return { width: Math.max(2, Math.floor(width * scale / 2) * 2), height: Math.max(2, Math.floor(height * scale / 2) * 2) };
  }
  function plan(meta, start, end) {
    if (typeof start !== 'number' || typeof end !== 'number' || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end > meta.duration || end - start > MAX_SECONDS) throw new Error('请输入有效起止秒数：0≤开始<结束≤源时长，片段最多180秒；不会自动截断');
    const size = dimensions(meta.width, meta.height), fps = meta.fps;
    if (!Number.isFinite(fps) || fps <= 0 || fps > 240) throw new Error('无法可靠估计源帧率，请先在系统编辑器导出');
    const rate = Math.min(60, fps), pixels = size.width * size.height / (1920 * 1080);
    // 这是保守工程预算，不是主观画质保证。1080p30 6Mbps、1080p60 10Mbps；按像素/帧率缩放。
    const floor = Math.ceil(Math.max(1000000, (rate <= 30 ? 6000000 * rate / 30 : 6000000 + 4000000 * (rate - 30) / 30) * pixels));
    const duration = end - start, budget = Math.floor(MAX_BYTES * 8 * 0.90 / duration);
    const maxDuration = Math.floor(Math.min(MAX_SECONDS, meta.duration, MAX_BYTES * 8 * 0.90 / floor) * 10) / 10;
    if (budget < floor) throw new Error('按当前分辨率/帧率预算，片段需缩短至最多 ' + maxDuration + ' 秒；请自行修改起止时间，不会降至720p/30fps或静默截短');
    return { width: size.width, height: size.height, frameRate: fps > 60 ? rate : undefined, rate: rate, bitrate: Math.min(Math.ceil(floor * 1.25), budget), floor: floor, maxDuration: maxDuration, duration: duration, start: start, end: end };
  }
  // 分块随机写入容器（非自制复用器）；写前双重边界，至多100MiB存活输出块。
  function boundedSink(signal) {
    const blocks = new Map(), blockSize = 1024 * 1024; let length = 0;
    function write(chunk) {
      if (signal && signal.aborted) throw abortError();
      const position = chunk.position, data = chunk.data, end = position + (data && data.byteLength);
      if (chunk.type !== 'write' || !Number.isSafeInteger(position) || position < 0 || !data || !Number.isSafeInteger(end) || end > MAX_BYTES) throw new Error('优化结果超出100MiB，已停止；请缩短片段后重试');
      for (let offset = 0; offset < data.byteLength;) {
        const at = position + offset, key = Math.floor(at / blockSize), inner = at % blockSize;
        let block = blocks.get(key); if (!block) { block = new Uint8Array(Math.min(blockSize, MAX_BYTES - key * blockSize)); blocks.set(key, block); }
        const count = Math.min(data.byteLength - offset, block.length - inner); block.set(data.subarray(offset, offset + count), inner); offset += count;
      }
      length = Math.max(length, end);
    }
    return { write: write, clear: function () { blocks.clear(); length = 0; }, blob: function () {
      const parts = []; for (let at = 0; at < length; at += blockSize) { const block = blocks.get(at / blockSize); parts.push(block ? block.subarray(0, Math.min(blockSize, length - at)) : new Uint8Array(Math.min(blockSize, length - at))); }
      return new Blob(parts, { type: 'video/mp4' });
    } };
  }
  function text(id, value) { document.getElementById(id).textContent = value; }
  function progress(job, value, message) {
    if (active !== job || job.cancelled) return;
    const node = document.getElementById('video-import-progress'); node.hidden = false;
    if (Number.isFinite(value)) node.value = value; else node.removeAttribute('value');
    text('video-import-status', message);
  }
  function settle(job, error, value) {
    if (job.settled) return; job.settled = true;
    if (job.signal) job.signal.removeEventListener('abort', job.abort);
    if (active === job) { active = null; panel.hidden = true; }
    // 清源文件引用；释放输入由当前异步工作的 finally 负责（不能启动第二个解码任务）。
    job.file = null; if (error) job.reject(error); else job.resolve(value);
  }
  function release(job) {
    if (job.input) { try { job.input.dispose(); } catch (ignored) {} job.input = null; }
  }
  // 固定版 Conversion 的重复 cancel 可提前返回；内部 execute 失败也会主动 cancel。
  // 在对象交给库之前捕获第一次释放 Promise，外部取消、内部取消和 finally 必须等同一份。
  function protectCancellation(resource) {
    const original = resource.cancel.bind(resource); let promise = null;
    resource.cancel = function () {
      if (!promise) promise = Promise.resolve().then(original);
      return promise;
    };
    return resource;
  }
  function stopConversion(job) {
    if (!job.cleanupPromise) {
      const conversion = job.conversion, output = job.output;
      job.cleanupPromise = Promise.resolve().then(async function () {
        let failure = null;
        try { if (conversion) await conversion.cancel(); } catch (error) { failure = error; }
        // 即使 Conversion.cancel 已被库内部调用，也须等原始 Output.cancel 的完整释放。
        try { if (output && output.state !== 'finalized') await output.cancel(); } catch (error) { failure = failure || error; }
        if (failure) throw failure;
        if (job.conversion === conversion) job.conversion = null;
        if (job.output === output) job.output = null;
      });
    }
    return job.cleanupPromise;
  }
  function cancelledError(job, inspecting) {
    return job.timeout ? new Error(inspecting ? '视频信息读取超时，已取消；请先在系统编辑器裁剪后重试' : '本地优化超过10分钟已停止；请缩短片段后重试') : abortError();
  }
  function cleanupBlocked(job) {
    // 原生关闭拒绝时无法证实资源已释放，保留并发闸门，不谎报完成或开始第二个编解码任务。
    const message = '视频资源释放失败，请关闭本页面后重开再试；原文件和已有素材保留。';
    job.busy = true; job.cleanupFailed = true; text('video-import-status', message);
    document.getElementById('video-import-start').disabled = true;
    if (!job.settled) {
      job.settled = true;
      if (job.signal) job.signal.removeEventListener('abort', job.abort);
      // 明确返回失败而非永远挂起；active/输入仍保留闸门，未证实释放前绝不启动第二项。
      job.reject(new Error(message));
    }
  }
  function cancel() {
    const job = active; if (!job) return;
    if (job.cleanupFailed) { cleanupBlocked(job); return; }
    job.cancelled = true;
    if (job.controller) job.controller.abort();
    text('video-import-status', '正在取消并释放视频资源…'); document.getElementById('video-import-start').disabled = true;
    if (job.busy) {
      // init 尚未返回时不得提前关闭输入/输出；返回后由统一 finally 清理所有已创建资源。
      if (job.conversion) void stopConversion(job).catch(function () { /* finally 显示释放失败 */ });
      return;
    }
    job.busy = true;
    void stopConversion(job).then(function () {
      release(job); job.busy = false; settle(job, cancelledError(job, false));
    }, function () { cleanupBlocked(job); });
  }
  async function inspect(job) {
    job.busy = true; progress(job, NaN, '正在本地读取视频信息（不播放、不上传）…');
    let timer;
    try {
      if (!window.VideoDecoder || !window.VideoEncoder || !window.WritableStream) throw new Error(FALLBACK);
      if (!job.file.size || job.file.size > MAX_SOURCE_BYTES) throw new Error('本地优化源文件最多1GiB，请先在系统编辑器裁剪；原件不变');
      timer = setTimeout(function () { job.timeout = true; cancel(); }, 20000);
      const M = await loadLibrary(); check(job); job.M = M;
      job.input = new M.Input({ source: new M.BlobSource(job.file, { maxCacheSize: 8 * 1024 * 1024 }), formats: M.ALL_FORMATS });
      const track = await job.input.getPrimaryVideoTrack(); check(job);
      if (!track) throw new Error('未找到可读取的视频轨道。' + FALLBACK);
      const rawFirst = await track.getFirstTimestamp(); check(job);
      if (!Number.isFinite(rawFirst)) throw new Error('源视频起始时间戳无效，请先在系统编辑器导出');
      const first = Math.max(0, rawFirst);
      const metadataEnd = await track.getDurationFromMetadata({ skipLiveWait: true }); check(job);
      // 上游两种 duration API 返回的是绝对结束时间戳，不是经过时长；先扣除可见起点。
      const metadataDuration = metadataEnd - first;
      if (!Number.isFinite(metadataEnd) || !Number.isFinite(metadataDuration) || metadataDuration <= 0 || metadataDuration > MAX_SOURCE_SECONDS) throw new Error('源视频需有可读取的有限时长且≤20分钟，请先在系统编辑器裁剪');
      const last = await track.computeDuration({ skipLiveWait: true }); check(job);
      const duration = last - first;
      if (!Number.isFinite(duration) || duration <= 0 || duration > MAX_SOURCE_SECONDS) throw new Error('源视频时长超出本地安全范围（最多20分钟）');
      const width = await track.getDisplayWidth(); check(job);
      const height = await track.getDisplayHeight(); check(job); dimensions(width, height);
      const config = await track.getDecoderConfig(); check(job);
      const internalCodec = typeof track.getInternalCodecId === 'function' ? await track.getInternalCodecId() : ''; check(job);
      const hdr = await track.hasHighDynamicRange(); check(job);
      if (hdr || /^(?:dvh|dvhe|dva)/i.test(config && config.codec || '') || (typeof internalCodec === 'string' && /^(?:dvh|dvhe|dva)/i.test(internalCodec))) throw new Error('HDR/杜比视界不在本地优化支持范围：未实现可靠色调映射，请先导出SDR副本；不会把HDR强行转成偏色视频');
      if (!config) throw new Error(FALLBACK);
      const decoderSupport = await window.VideoDecoder.isConfigSupported(config); check(job);
      if (!decoderSupport.supported) throw new Error(FALLBACK);
      // 只读压缩包时间戳、不解码。扫完整个有界源，不能用开头256帧冒充全片恒定30fps。
      // 20分钟×240fps上限；达到界限意味着未证实完整，明确拒绝而非强制降帧。
      const metrics = await track.computeFrameRateMetrics({ targetPacketCount: 288001 }); check(job);
      const fps = metrics.frameRateIsConstant ? metrics.bestGuessFrameRate : metrics.maxFrameRate;
      if (metrics.probedPacketCount < 2 || metrics.probedPacketCount >= 288001 || !Number.isFinite(fps) || fps <= 0 || fps > 240) throw new Error('无法在有界时间戳范围内确认全片帧率（最多288000帧/240fps），请先在系统编辑器导出');
      job.meta = { duration: duration, first: first, width: width, height: height, fps: fps, constant: metrics.frameRateIsConstant }; job.track = track;
      text('video-import-info', (job.sourceName || '视频') + ' · ' + duration.toFixed(2) + '秒 · ' + Math.round(width) + '×' + Math.round(height) + ' · ' + (metrics.frameRateIsConstant ? '约' + fps.toFixed(2) + 'fps' : '可变帧率（全轨上限约' + fps.toFixed(2) + 'fps）') + (job.remaining ? ' · 后面还有' + job.remaining + '个文件' : ''));
      const start = document.getElementById('video-import-from'), end = document.getElementById('video-import-to');
      start.value = '0'; end.value = String(Math.min(duration, MAX_SECONDS)); start.max = end.max = String(duration);
      document.getElementById('video-import-fields').hidden = false;
      document.getElementById('video-import-start').disabled = false;
      document.getElementById('video-import-progress').hidden = true;
      text('video-import-status', '请确认片段，再点“生成静音副本”。原文件不修改；超出码率预算时需自行缩短。');
    } catch (error) {
      release(job);
      if (!job.cancelled) {
        text('video-import-status', error.message || FALLBACK);
        document.getElementById('video-import-start').disabled = true;
      }
    } finally {
      clearTimeout(timer); job.busy = false;
      if (job.cancelled || (job.signal && job.signal.aborted)) { release(job); settle(job, cancelledError(job, true)); }
    }
  }
  function humanError(error) {
    if (error && (error.name === 'QuotaExceededError' || /memory|allocation|out of|quota/i.test(error.message || ''))) return '视频优化内存/空间不足，请关闭其他应用并缩短片段；原件和已有素材未删除';
    return '未生成副本：' + (error && error.message || '原生编解码器失败') + '。请缩短片段重试，或使用系统编辑器导出SDR H.264 MP4。';
  }
  async function convert(job) {
    if (job.busy || !job.meta || job.cancelled) return;
    let p;
    try {
      const from = document.getElementById('video-import-from').value, to = document.getElementById('video-import-to').value;
      if (!from.trim() || !to.trim()) throw new Error('请输入开始和结束秒数');
      p = plan(job.meta, Number(from), Number(to));
    } catch (error) { text('video-import-status', error.message); return; }
    job.busy = true; job.timeout = false; job.cleanupPromise = null; job.outputOverflow = null; job.controller = new AbortController();
    const startButton = document.getElementById('video-import-start'); startButton.disabled = true;
    const fields = document.getElementById('video-import-fields'); fields.disabled = true;
    let sink, verification, timer, result = null, failure = null;
    try {
      check(job); const M = job.M;
      timer = setTimeout(function () { job.timeout = true; cancel(); }, 600000);
      progress(job, NaN, '正在检查原生H.264编码器…');
      const encoderSupport = await M.canEncodeVideo('avc', { width: p.width, height: p.height, bitrate: p.bitrate, frameRate: p.rate }); check(job);
      if (!encoderSupport) throw new Error(FALLBACK);
      sink = boundedSink(job.controller.signal);
      const target = new M.StreamTarget(new WritableStream({ write: sink.write }), { chunked: true, chunkSize: 1024 * 1024 });
      // 写事件是建议性通知：上游会吞掉监听器异常，且事件前已复制内部块，不能冒称同步分配屏障。
      // 只记录并经自有取消路径中止；真正的100MiB写入硬限制仍在 boundedSink.write 中。
      target.on('write', function (range) {
        if (range.end > MAX_BYTES && !job.outputOverflow) {
          job.outputOverflow = new Error('优化结果超出100MiB，请缩短片段');
          job.controller.abort();
          if (job.conversion) void stopConversion(job).catch(function () { /* finally 处理释放失败 */ });
        }
      });
      job.output = protectCancellation(new M.Output({ format: new M.Mp4OutputFormat({ fastStart: 'fragmented', minimumFragmentDuration: 1 }), target: target }));
      const conversion = await M.Conversion.init({ input: job.input, output: job.output, tracks: 'primary', copy: false, tags: {}, showWarnings: false,
        video: { codec: 'avc', width: p.width, height: p.height, fit: 'contain', frameRate: p.frameRate, bitrate: p.bitrate, forceTranscode: true, allowTransformationMetadata: false },
        audio: { discard: true }, trim: { start: job.meta.first + p.start, end: job.meta.first + p.end } });
      job.conversion = protectCancellation(conversion);
      check(job);
      if (!conversion.isValid || !conversion.utilizedTracks.includes(job.track)) throw new Error('原生视频编解码器无法处理此轨道');
      conversion.onProgress = function (value) { progress(job, Math.max(0, Math.min(1, value)), '正在本地生成 ' + p.width + '×' + p.height + ' 静音副本… ' + Math.round(value * 100) + '%'); };
      await conversion.execute(); check(job);
      const blob = sink.blob(); sink.clear(); // Blob已持有结果；不在复验阶段再保留整套输出块。
      if (!blob.size || blob.size > MAX_BYTES || blob.type !== 'video/mp4') throw new Error('输出为空或超出100MiB');
      progress(job, NaN, '正在重新验证输出文件…');
      verification = new M.Input({ source: new M.BlobSource(blob, { maxCacheSize: 8 * 1024 * 1024 }), formats: M.ALL_FORMATS });
      const track = await verification.getPrimaryVideoTrack(); check(job);
      if (!track) throw new Error('输出轨道验证失败');
      const codec = await track.getCodec(); check(job);
      const audioTracks = await verification.getAudioTracks(); check(job);
      if (codec !== 'avc' || audioTracks.length) throw new Error('输出轨道验证失败');
      const first = await track.getFirstTimestamp(); check(job);
      const end = await track.computeDuration({ skipLiveWait: true }); check(job);
      const duration = end - first;
      const width = await track.getDisplayWidth(); check(job);
      const height = await track.getDisplayHeight(); check(job);
      // 输出必须从近零开始且实际经过时长完整；不能把 first=2/end=5 的3秒文件冒充5秒。
      const tolerance = Math.max(0.08, 1.5 / p.rate), startTolerance = Math.min(0.08, 1.5 / p.rate);
      if (!Number.isFinite(first) || Math.abs(first) > startTolerance || !Number.isFinite(end) || !Number.isFinite(duration) || duration <= 0 || duration > MAX_SECONDS || Math.abs(duration - p.duration) > tolerance || width !== p.width || height !== p.height) throw new Error('输出时长、起点或尺寸与所选片段不符，未保存');
      const metrics = await track.computeFrameRateMetrics({ targetPacketCount: 11000 }); check(job);
      if (metrics.probedPacketCount < 1 || metrics.probedPacketCount >= 11000 || !Number.isFinite(metrics.averageFrameRate) || !Number.isFinite(metrics.maxFrameRate) || metrics.maxFrameRate > 60.5 || ((p.frameRate || job.meta.constant) && p.duration > 1 && Math.abs(metrics.averageFrameRate - p.rate) > Math.max(1, p.rate * 0.05))) throw new Error('输出帧率验证失败，未保存');
      const base = String(job.sourceName || '视频').replace(/\.[^.]*$/, '').replace(/[\x00-\x1f<>:"/\\|?*]/g, '_').trim().slice(0, 49) || '视频';
      result = { blob: blob, name: base + '-optimized.mp4', sourceName: job.sourceName, plan: p };
    } catch (error) { failure = job.outputOverflow || error; }
    finally {
      // 统一出口：成功、错误、取消都先等同一份完整释放 Promise，再决定返回/重试。
      // 此 await 期间仍可取消，释放完成之后必须重新检查，不得交付迟到成功结果。
      let cleanupFailure = null;
      try { await stopConversion(job); } catch (error) { cleanupFailure = error; }
      clearTimeout(timer);
      if (verification) { try { verification.dispose(); } catch (ignored) {} }
      if (sink) sink.clear();
      if (cleanupFailure) { cleanupBlocked(job); return; }
      if (job.outputOverflow) { result = null; failure = job.outputOverflow; }
      job.busy = false; fields.disabled = false;
      if (job.cancelled || (job.signal && job.signal.aborted)) {
        release(job); settle(job, cancelledError(job, false));
      } else if (result) {
        release(job);
        try { check(job); settle(job, null, result); } catch (error) { settle(job, error); }
      } else if (!job.settled) {
        text('video-import-status', humanError(failure));
        startButton.disabled = false; startButton.textContent = '重试生成静音副本'; document.getElementById('video-import-progress').hidden = true;
      }
    }
  }
  function offer(file, options) {
    options = options || {};
    if (!panel) return Promise.reject(new Error('视频限3分钟/100MB；本地优化界面不可用'));
    if (active) return Promise.reject(new Error(active.cleanupFailed ? '上一项视频资源释放失败，请关闭本页面后重开再试' : '上一项视频仍在处理或释放，请稍后重新导入'));
    return new Promise(function (resolve, reject) {
      const job = { file: file, sourceName: typeof options.name === 'string' ? options.name : file.name || '视频', remaining: options.remaining || 0, signal: options.signal, resolve: resolve, reject: reject, busy: false, cancelled: false };
      active = job; job.abort = cancel;
      if (job.signal) { job.signal.addEventListener('abort', job.abort, { once: true }); if (job.signal.aborted) { cancel(); return; } }
      panel.hidden = false; document.getElementById('video-import-fields').hidden = true;
      document.getElementById('video-import-start').disabled = true; document.getElementById('video-import-start').textContent = '生成静音副本';
      document.getElementById('video-import-cancel').textContent = job.remaining ? '跳过此视频，继续余下' + job.remaining + '项' : '取消';
      text('video-import-info', job.sourceName + (job.remaining ? ' · 后面还有' + job.remaining + '个文件' : ''));
      void inspect(job);
    });
  }
  if (panel) {
    document.getElementById('video-import-start').addEventListener('click', function () { if (active) void convert(active); });
    document.getElementById('video-import-cancel').addEventListener('click', cancel);
  }
  window.addEventListener('pagehide', cancel);
  window.LockInVideoImport = Object.freeze({ offer: offer, cancel: cancel, limits: Object.freeze({ bytes: MAX_BYTES, seconds: MAX_SECONDS, sourceBytes: MAX_SOURCE_BYTES, sourceSeconds: MAX_SOURCE_SECONDS }), plan: plan, dimensions: dimensions, boundedSink: boundedSink });
}());
