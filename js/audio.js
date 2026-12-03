/* LockIn — 设置内的独立音景。无自动播放、网络音频流或计时器耦合。 */
(function () {
  'use strict';

  const panel = document.getElementById('audio-panel');
  const playButton = document.getElementById('audio-play');
  const volumeInput = document.getElementById('audio-volume');
  const volumeValue = document.getElementById('audio-volume-value');
  const statusElement = document.getElementById('audio-status');
  if (!panel || !playButton || !volumeInput || !volumeValue || !statusElement) return;

  const TRACKS = { rain: '雨声', white: '白噪声', cafe: '学习空间', waves: '海浪声' };
  const STORE = 'lockin.audio';
  const ASSET_REVISION = '20261102-v2';
  const FADE = 0.22;
  const LOAD_TIMEOUT = 20000;
  const buttons = Array.from(panel.querySelectorAll('[data-sound]'));
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  const buffers = new Map(); // 最多两个解码后的自然音景；白噪音另存一份。
  const customTracks = new Map(); // 导入文件只保留 Blob 引用；播放手势后才读取 / 解码
  const MAX_BUFFER_BYTES = 32 * 1024 * 1024;
  const MAX_CACHE_BYTES = 64 * 1024 * 1024;
  const pendingBuffers = new Map();
  const pendingScripts = new Map();
  const voices = new Set();
  let track = 'rain';
  let volume = 0.25;
  let context = null;
  let whiteBuffer = null;
  let currentVoice = null;
  let desired = false;
  let loading = false;
  let playing = false;
  let status = '';
  let requestId = 0;
  let runningRequest = 0; // 当前请求已完成手势解锁；之后的挂起即使仍加载也要取消
  let destroyed = false;
  let idleTimer = null;
  let lifecycle = 0;
  let customDecoding = 0; // 原生 decode 无法真正取消；超时后也占位到原生回调结束

  function validTrack(value) {
    return Object.prototype.hasOwnProperty.call(TRACKS, value) || customTracks.has(value);
  }

  function trackLabel(value) {
    return customTracks.has(value) ? customTracks.get(value).name : TRACKS[value] || '自定义音频（待素材库读取）';
  }

  function isCustomKey(value) { return typeof value === 'string' && /^custom:[a-z0-9-]{1,90}$/.test(value); }

  function readPreferences() {
    try {
      const saved = JSON.parse(window.localStorage.getItem(STORE));
      if (!saved || typeof saved !== 'object') return;
      if (validTrack(saved.track) || isCustomKey(saved.track)) track = saved.track;
      if (typeof saved.volume === 'number' && Number.isFinite(saved.volume)) {
        volume = Math.min(1, Math.max(0, saved.volume));
      }
    } catch (error) { /* 禁用存储、损坏 JSON 均不影响手动播放。 */ }
  }

  function persistPreferences() {
    try { window.localStorage.setItem(STORE, JSON.stringify({ track: track, volume: volume })); }
    catch (error) { /* 不保存播放标记，也不要求存储权限。 */ }
  }

  function render(message, error) {
    if (destroyed) return;
    if (message !== undefined) status = message;
    buttons.forEach(function (button) {
      button.setAttribute('aria-pressed', button.dataset.sound === track ? 'true' : 'false');
    });
    playButton.textContent = loading ? '取消加载' : playing ? '暂停' : '播放';
    playButton.setAttribute('aria-label', loading ? '取消加载音景' : playing ? '暂停音景' : '播放音景');
    playButton.setAttribute('aria-pressed', playing ? 'true' : 'false');
    panel.setAttribute('aria-busy', loading ? 'true' : 'false');
    panel.setAttribute('data-error', error ? 'true' : 'false');
    volumeInput.value = String(Math.round(volume * 100));
    volumeInput.setAttribute('aria-valuetext', Math.round(volume * 100) + '%');
    volumeValue.textContent = Math.round(volume * 100) + '%';
    statusElement.textContent = status;
    window.dispatchEvent(new window.Event('lockin-audio-change'));
  }

  function clearIdleTimer() {
    if (idleTimer !== null) window.clearTimeout(idleTimer);
    idleTimer = null;
  }

  function suspendWhenIdle(immediate) {
    clearIdleTimer();
    const ctx = context;
    if (!ctx || typeof ctx.suspend !== 'function') return;
    function suspend() {
      idleTimer = null;
      if (desired || destroyed || ctx !== context || ctx.state === 'closed') return;
      try { Promise.resolve(ctx.suspend()).catch(function () {}); }
      catch (error) { /* 系统已挂起/关闭时不向全局抛错。 */ }
    }
    if (immediate) suspend();
    else idleTimer = window.setTimeout(suspend, Math.ceil(FADE * 1000) + 40);
  }

  function disconnectVoice(voice) {
    if (!voice || voice.disconnected) return;
    voice.disconnected = true;
    if (voice.timer !== null) window.clearTimeout(voice.timer);
    voice.source.onended = null;
    try { voice.source.disconnect(); } catch (error) { /* 已断开 */ }
    try { voice.gain.disconnect(); } catch (error) { /* 已断开 */ }
    try { voice.source.buffer = null; } catch (error) { /* 某些引擎不允许重设已启动声源。 */ }
    voices.delete(voice);
    if (currentVoice === voice) currentVoice = null;
  }

  // 用自己记录的包络求当前增益；AudioParam.value 在排队的自动化期间不一定是瞬时值。
  function gainAt(voice, now) {
    const envelope = voice.envelope;
    if (now >= envelope.end) return envelope.to;
    if (now <= envelope.start) return envelope.from;
    return envelope.from + (envelope.to - envelope.from) * (now - envelope.start) / (envelope.end - envelope.start);
  }

  function rampVoice(voice, target, seconds) {
    if (!voice || voice.disconnected) return;
    const now = context.currentTime;
    const from = gainAt(voice, now);
    const param = voice.gain.gain;
    param.cancelScheduledValues(now);
    param.setValueAtTime(from, now);
    param.linearRampToValueAtTime(target, now + seconds);
    voice.envelope = { from: from, to: target, start: now, end: now + seconds };
  }

  function stopVoice(voice, immediate) {
    if (!voice || voice.disconnected) return;
    if (voice.stopping) {
      if (immediate) {
        try { voice.source.stop(); } catch (error) { /* 已停止 */ }
        disconnectVoice(voice);
      }
      return;
    }
    voice.stopping = true;
    try {
      if (!immediate && context && context.state === 'running') {
        rampVoice(voice, 0, FADE);
        voice.source.stop(context.currentTime + FADE);
        voice.timer = window.setTimeout(function () { disconnectVoice(voice); }, Math.ceil(FADE * 1000) + 50);
      } else {
        voice.source.stop();
        disconnectVoice(voice);
      }
    } catch (error) { disconnectVoice(voice); }
  }

  function stopAll(immediate) {
    currentVoice = null;
    Array.from(voices).forEach(function (voice) { stopVoice(voice, immediate); });
  }

  function pause(message, immediate) {
    requestId += 1;
    desired = false;
    loading = false;
    playing = false;
    stopAll(!!immediate);
    render(message || '已暂停 · ' + trackLabel(track));
    suspendWhenIdle(!!immediate);
  }

  function onContextStateChange() {
    if (!context || destroyed) return;
    if (context.state === 'running') {
      if (desired) runningRequest = requestId;
      else if (!playing && !loading) suspendWhenIdle(true); // 迟到的系统恢复不能留下空转上下文
      return;
    }
    if (playing) {
      // 被系统挂起后不自动恢复发声；下一次需要明确的播放手势。
      pause(context.state === 'closed' ? '音频已关闭，请重新播放' : '音频被系统暂停，请点播放继续', true);
    } else if (desired && (runningRequest === requestId || !loading || context.state === 'interrupted' || context.state === 'closed')) {
      pause('音频被系统暂停，请点播放继续', true);
    }
  }

  function ensureContext() {
    if (!AudioContextClass) throw new Error('当前浏览器不支持 Web Audio，请换用较新的浏览器');
    if (!context || context.state === 'closed') {
      if (context && typeof context.removeEventListener === 'function') context.removeEventListener('statechange', onContextStateChange);
      context = new AudioContextClass();
      if (typeof context.addEventListener === 'function') context.addEventListener('statechange', onContextStateChange);
    }
    return context;
  }

  function withTimeout(promise, message) {
    return new Promise(function (resolve, reject) {
      const timer = window.setTimeout(function () { reject(new Error(message)); }, LOAD_TIMEOUT);
      Promise.resolve(promise).then(function (value) {
        window.clearTimeout(timer);
        resolve(value);
      }, function (error) {
        window.clearTimeout(timer);
        reject(error);
      });
    });
  }

  function dataArrayBuffer(name) {
    const data = window.__lockinSoundData && window.__lockinSoundData[name];
    if (typeof data !== 'string' || !data.length) throw new Error('本地音频数据缺失，请检查音频文件是否完整');
    const binary = window.atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
  }

  function loadLocalData(name) {
    if (window.__lockinSoundData && typeof window.__lockinSoundData[name] === 'string') {
      try { return Promise.resolve(dataArrayBuffer(name)); }
      catch (error) { return Promise.reject(error); }
    }
    if (pendingScripts.has(name)) return pendingScripts.get(name);
    const promise = new Promise(function (resolve, reject) {
      const script = document.createElement('script');
      let settled = false;
      const timer = window.setTimeout(function () { finish(new Error('本地音频加载超时，请检查 assets/audio 文件')); }, LOAD_TIMEOUT);
      function finish(error) {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        script.onload = null;
        script.onerror = null;
        script.remove();
        if (error) { reject(error); return; }
        try { resolve(dataArrayBuffer(name)); }
        catch (decodeError) { reject(decodeError); }
      }
      script.src = 'assets/audio/' + name + '.data.js?rev=' + ASSET_REVISION;
      script.async = true;
      script.onload = function () { finish(); };
      script.onerror = function () { finish(new Error('本地音频加载失败，请检查 assets/audio/' + name + '.data.js')); };
      document.head.appendChild(script);
    });
    pendingScripts.set(name, promise);
    promise.then(function () { pendingScripts.delete(name); }, function () { pendingScripts.delete(name); });
    return promise;
  }

  async function loadBytes(name) {
    // 双击 index.html 直接用本地 script，完全不尝试 file:// fetch/XHR。
    if (window.location.protocol === 'file:') return loadLocalData(name);
    let response;
    const controller = typeof window.AbortController === 'function' ? new window.AbortController() : null;
    const timer = controller ? window.setTimeout(function () { controller.abort(); }, LOAD_TIMEOUT) : null;
    try {
      response = await withTimeout(window.fetch('assets/audio/' + name + '.mp3?rev=' + ASSET_REVISION, {
        credentials: 'same-origin',
        signal: controller ? controller.signal : undefined
      }), '音频加载超时，请检查网络或离线资源');
      if (!response.ok) throw new Error('音频文件加载失败（HTTP ' + response.status + '），请检查离线资源');
      return await withTimeout(response.arrayBuffer(), '音频读取超时，请重试');
    } catch (error) {
      if (error && error.name === 'AbortError') throw new Error('音频加载超时，请重试');
      throw error;
    } finally {
      if (timer !== null) window.clearTimeout(timer);
    }
  }

  function decode(ctx, bytes, custom) {
    return withTimeout(new Promise(function (resolve, reject) {
      // 同时兼容旧 Safari 与 Promise；取消/超时不代表原生解码已释放，防重复分配。
      let settled = false;
      if (custom) customDecoding += 1;
      function finish(error, buffer) {
        if (settled) return;
        settled = true;
        if (custom) customDecoding -= 1;
        if (error) reject(error); else resolve(buffer);
      }
      try {
        const result = ctx.decodeAudioData(bytes, function (buffer) { finish(null, buffer); }, function (error) { finish(error || new Error('解码失败')); });
        if (result && typeof result.then === 'function') result.then(function (buffer) { finish(null, buffer); }, function (error) { finish(error || new Error('解码失败')); });
      } catch (error) { finish(error); }
    }), '音频解码超时，请重新播放');
  }

  function rememberBuffer(name, buffer) {
    buffers.delete(name);
    buffers.set(name, buffer);
    function cacheBytes() { let total = 0; buffers.forEach(function (item) { total += item.length * (item.numberOfChannels || 1) * 4; }); return total; }
    while (buffers.size > 2 || cacheBytes() > MAX_CACHE_BYTES) buffers.delete(buffers.keys().next().value);
  }

  function makeWhiteNoise(ctx) {
    if (whiteBuffer) return whiteBuffer;
    const sampleRate = ctx.sampleRate || 44100;
    const buffer = ctx.createBuffer(1, sampleRate * 10, sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i += 1) samples[i] = (Math.random() * 2 - 1) * 0.18;
    whiteBuffer = buffer;
    return buffer;
  }

  function getBuffer(name, ctx) {
    if (name === 'white') {
      try { return Promise.resolve(makeWhiteNoise(ctx)); }
      catch (error) { return Promise.reject(error); }
    }
    if (buffers.has(name)) {
      const buffer = buffers.get(name);
      rememberBuffer(name, buffer);
      return Promise.resolve(buffer);
    }
    if (pendingBuffers.has(name)) return pendingBuffers.get(name);
    const generation = lifecycle;
    const custom = customTracks.get(name);
    if (isCustomKey(name) && !custom) return Promise.reject(new Error('自定义音频已丢失，请在我的素材重新选择'));
    if (custom && (customDecoding > 0 || Array.from(pendingBuffers.keys()).some(isCustomKey))) return Promise.reject(new Error('上一段自定义音频仍在解码，请稍后点播放重试'));
    const bytesPromise = custom ? new Promise(function (resolve, reject) {
      const reader = new FileReader();
      reader.onload = function () { resolve(reader.result); };
      reader.onerror = function () { reject(new Error('自定义音频读取失败')); };
      try { reader.readAsArrayBuffer(custom.blob); } catch (error) { reject(error); }
    }) : loadBytes(name);
    const promise = withTimeout(bytesPromise, '音频读取超时，请重试').then(function (bytes) { return decode(ctx, bytes, !!custom); }).then(function (buffer) {
      if (!buffer || !buffer.length) throw new Error('音频解码失败，请检查音频资源');
      if (custom && (buffer.duration > 180 || buffer.length * (buffer.numberOfChannels || 1) * 4 > MAX_BUFFER_BYTES)) throw new Error('自定义音频解码后过大（最多 180 秒 / 32MB），请选择更短音频');
      if (!destroyed && generation === lifecycle && (!custom || customTracks.get(name) === custom)) rememberBuffer(name, buffer);
      return buffer;
    });
    pendingBuffers.set(name, promise);
    promise.then(function () { pendingBuffers.delete(name); }, function () { pendingBuffers.delete(name); });
    return promise;
  }

  function startVoice(buffer, name) {
    const source = context.createBufferSource();
    let gain;
    let voice;
    try {
      gain = context.createGain();
      source.buffer = buffer;
      source.loop = true;
      source.connect(gain);
      gain.connect(context.destination);
      gain.gain.setValueAtTime(0, context.currentTime);
      voice = {
        source: source, gain: gain, track: name, timer: null, stopping: false, disconnected: false,
        envelope: { from: 0, to: 0, start: context.currentTime, end: context.currentTime }
      };
      voices.add(voice);
      source.onended = function () {
        const unexpected = currentVoice === voice && !voice.stopping;
        disconnectVoice(voice);
        if (unexpected && !destroyed) pause('音景已停止，请重新播放', true);
      };
      source.start(0);
      rampVoice(voice, volume, FADE);
      return voice;
    } catch (error) {
      if (voice) stopVoice(voice, true);
      else {
        try { source.disconnect(); } catch (ignored) { /* 未连接 */ }
        if (gain) { try { gain.disconnect(); } catch (ignored) { /* 未连接 */ } }
      }
      throw error;
    }
  }

  function failRequest(id, error) {
    if (id !== requestId || destroyed || !desired) return;
    requestId += 1;
    desired = false;
    loading = false;
    playing = false;
    stopAll(false);
    const detail = error && error.message ? error.message : '音频加载或解码失败';
    render(detail + ' · 点播放可重试', true);
    suspendWhenIdle(false);
  }

  async function finishPlay(id, name, ctx, resumed) {
    try {
      await withTimeout(resumed, '音频启动超时，请再次点播放');
      if (id !== requestId || !desired || destroyed) {
        if (!desired) suspendWhenIdle(true);
        return;
      }
      if (ctx.state !== 'running') throw new Error('浏览器尚未允许播放，请再次点播放');
      runningRequest = id;
      const buffer = await getBuffer(name, ctx);
      if (id !== requestId || !desired || destroyed) return;
      if (ctx.state !== 'running') throw new Error('音频被系统暂停，请再次点播放');
      const previous = currentVoice;
      // 同一首在切换加载期间重新选回，保留原声源，不叠加同一音轨。
      if (!previous || previous.track !== name || previous.stopping) {
        // 快速连点也最多保留一对交叉淡化声源，不叠加多个尚未淡出的旧音景。
        Array.from(voices).forEach(function (voice) { if (voice !== previous) stopVoice(voice, true); });
        const next = startVoice(buffer, name);
        currentVoice = next;
        if (previous) stopVoice(previous, false);
      }
      loading = false;
      playing = ctx.state === 'running' && !!currentVoice;
      if (!playing) throw new Error('音频未能启动，请再次点播放');
      render('正在播放 · ' + trackLabel(name));
    } catch (error) { failRequest(id, error); }
  }

  function playFromGesture() {
    if (destroyed) return;
    clearIdleTimer();
    const id = ++requestId;
    runningRequest = 0;
    const name = track;
    desired = true;
    loading = true;
    // loading 与 playing 分开：换曲时旧声源仍然可听，但未把待加载的新声源标为播放。
    playing = !!currentVoice && !!context && context.state === 'running';
    render('正在加载 · ' + trackLabel(name));
    try {
      const ctx = ensureContext();
      // 必须在 click 调用栈内创建/resume，早于 await、fetch 或 decode，才能解锁 iOS Web Audio。
      if (ctx.state === 'running') runningRequest = id;
      const resumed = ctx.state === 'running' ? Promise.resolve() : ctx.resume();
      // 超时包装结束后，原 resume 仍可能迟到；独立收尾，但不能挂起新的有效播放。
      Promise.resolve(resumed).then(function () {
        if (ctx.state === 'running' && (ctx !== context || destroyed || !desired)) {
          try { Promise.resolve(ctx.suspend()).catch(function () {}); } catch (error) { /* 尽力释放 */ }
        }
      }, function () {});
      finishPlay(id, name, ctx, resumed);
    } catch (error) { failRequest(id, error); }
  }

  function selectTrack(name) {
    if (!validTrack(name) || destroyed) return;
    if (name === track) return;
    track = name;
    persistPreferences();
    if (desired) {
      // 点击选曲本身也是用户手势；只在原来已请求播放时继续，不从暂停状态启动。
      playFromGesture();
    } else render((status.indexOf('已暂停') === 0 ? '已暂停 · ' : '未播放 · ') + trackLabel(track));
  }

  function onPlayClick() {
    if (desired || loading || playing) pause();
    else playFromGesture();
  }

  function onVolumeInput() {
    const parsed = Number(volumeInput.value);
    if (!Number.isFinite(parsed)) return;
    volume = Math.min(1, Math.max(0, parsed / 100));
    persistPreferences();
    if (currentVoice && !currentVoice.stopping) {
      try { rampVoice(currentVoice, volume, 0.16); }
      catch (error) { pause('音量调整失败，请重新播放', true); }
    }
    render();
  }

  function onKeyDown(event) {
    if (event.repeat && (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar' || event.code === 'Space') &&
        event.target && event.target.closest && event.target.closest('button')) {
      event.preventDefault();
    }
  }

  function onPageHide() {
    pause('已暂停 · ' + trackLabel(track), true);
  }

  readPreferences();
  buttons.forEach(function (button) {
    button.addEventListener('click', function () { selectTrack(button.dataset.sound); });
  });
  playButton.addEventListener('click', onPlayClick);
  volumeInput.addEventListener('input', onVolumeInput);
  panel.addEventListener('keydown', onKeyDown);
  window.addEventListener('pagehide', onPageHide);
  render(AudioContextClass ? '未播放 · ' + trackLabel(track) : '当前浏览器不支持 Web Audio', !AudioContextClass);
  if (!AudioContextClass) playButton.disabled = true;

  // 设置素材库 / 预设共用的生产接口。程序化应用始终暂停，不解锁 Web Audio。
  window.LockInAudio = Object.freeze({
    getSelection: function () { return { track: track, volume: volume, playing: playing, loading: loading }; },
    hasTrack: validTrack,
    setAssets: function (assets) {
      const previous = new Map(customTracks);
      customTracks.clear();
      assets.forEach(function (asset) { if (asset.kind === 'audio') customTracks.set('custom:' + asset.id, asset); });
      previous.forEach(function (_asset, key) { if (!customTracks.has(key)) buffers.delete(key); }); // 在途解码保留占位直到完成，删除也不能绕过并发上限
      if (!validTrack(track)) {
        pause('自定义音频已丢失 / 删除，已暂停；请重新选声音', true);
        track = 'rain';
        persistPreferences();
        render();
      } else if (!playing && !loading) render('未播放 · ' + trackLabel(track));
    },
    selectFromGesture: function (name) { selectTrack(name); },
    applySelection: function (name, level) {
      if (!validTrack(name) || !Number.isFinite(level) || level < 0 || level > 1) return false;
      pause('预设已应用 · 请点播放开始音景');
      track = name;
      volume = level;
      persistPreferences();
      render('预设已应用 · ' + trackLabel(track) + ' · 请点播放');
      return true;
    }
  });

  // 只读测试观测面；没有计时器钩子、强制播放或伪造状态入口。
  window.__lockinAudioTest = {
    getState: function () {
      return {
        track: track, volume: volume,
        playing: playing && !!context && context.state === 'running' && !!currentVoice,
        loading: loading, status: status,
        contextState: context ? context.state : 'uninitialized'
      };
    }
  };
}());
