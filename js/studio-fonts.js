/* LockIn Studio local fonts, v58. All faces are defined by studio-fonts.css.
 * No runtime CDN, system installation, user text collection, or UI side effects.
 * Full font provenance, licenses and coverage: assets/fonts/SOURCES.html.
 */
(function () {
  'use strict';
  var entries = [
    { id: 'sans', label: '无衬线', family: 'sans-serif', local: false },
    { id: 'serif', label: '衬线', family: 'serif', local: false },
    { id: 'mono', label: '等宽', family: 'monospace', local: false },
    { id: 'xiaowei', label: '宋韵', family: '"LockIn XiaoWei", serif', local: true },
    { id: 'mashan', label: '毛笔', family: '"LockIn MaShan", cursive', local: true },
    { id: 'zhimang', label: '行草', family: '"LockIn ZhiMang", cursive', local: true },
    { id: 'caveat', label: '英文手写', family: '"LockIn Caveat", cursive', local: true },
    { id: 'noto-serif', label: '雅宋', family: '"LockIn NotoSerif", serif', local: true },
    { id: 'chenyuluoyan', label: '细手写·繁体', family: '"LockIn ThinHand", cursive', local: true },
    { id: 'yozai', label: '悠哉·细手写', family: '"LockIn YozaiLight", cursive', local: true }
  ];
  var faces = Object.freeze({
    xiaowei: '"LockIn XiaoWei"', mashan: '"LockIn MaShan"',
    zhimang: '"LockIn ZhiMang"', caveat: '"LockIn Caveat"',
    'noto-serif': '"LockIn NotoSerif"', chenyuluoyan: '"LockIn ThinHand"', yozai: '"LockIn YozaiLight"'
  });
  var byId = Object.create(null), states = Object.create(null), pending = Object.create(null);
  var TIMEOUT_MS = 12000;
  entries.forEach(function (entry) {
    Object.freeze(entry); byId[entry.id] = entry;
    states[entry.id] = entry.local ? 'idle' : 'system';
  });
  Object.freeze(entries);

  function has(id) {
    return typeof id === 'string' && Object.prototype.hasOwnProperty.call(byId, id);
  }
  function family(id) { return has(id) ? byId[id].family : byId.sans.family; }
  function state(id) { return has(id) ? states[id] : 'error'; }

  function ensureOne(id) {
    if (!byId[id].local) return Promise.resolve(true);
    if (pending[id]) return pending[id];
    var fonts;
    try { fonts = typeof document !== 'undefined' && document.fonts; } catch (_) { fonts = null; }
    if (!fonts || typeof fonts.load !== 'function' || typeof fonts.check !== 'function') {
      states[id] = 'error'; return Promise.resolve(false);
    }
    var descriptor = '400 16px ' + faces[id];
    // Fixed probes only. A successful FontFaceSet.check alone can mean fallback;
    // load must also return an actual, loaded face with this exact family.
    var probe = id === 'caveat' ? 'LockIn' : '山水';
    if (states[id] === 'ready') {
      try { if (fonts.check(descriptor, probe)) return Promise.resolve(true); } catch (_) { /* retry below */ }
    }
    states[id] = 'loading';
    var job = new Promise(function (resolve) {
      var finished = false;
      var timer = setTimeout(function () { finish(false); }, TIMEOUT_MS);
      function finish(ok) {
        if (finished) return;
        finished = true; clearTimeout(timer);
        states[id] = ok ? 'ready' : 'error'; resolve(ok);
      }
      function validFace(face) {
        if (!face || face.status !== 'loaded' || typeof face.family !== 'string') return false;
        return face.family.replace(/^["']|["']$/g, '') === faces[id].replace(/"/g, '');
      }
      try {
        Promise.resolve(fonts.load(descriptor, probe)).then(function (loaded) {
          if (finished) return; // Late resolution after timeout must not change state.
          try {
            var actual = loaded && typeof loaded.length === 'number' && loaded.length > 0 &&
              Array.prototype.some.call(loaded, validFace);
            finish(!!actual && !!fonts.check(descriptor, probe));
          } catch (_) { finish(false); }
        }, function () { finish(false); });
      } catch (_) { finish(false); }
    });
    pending[id] = job;
    // Clear failed/finished attempts so a later explicit ensure can retry. No
    // automatic timers/retries and no unbounded background polling.
    job.then(function () { if (pending[id] === job) delete pending[id]; });
    return job;
  }

  function ensure(ids) {
    var requested;
    try {
      // Strings are iterable, but accepting one as individual IDs is ambiguous.
      if (ids == null || typeof ids === 'string' || typeof ids[Symbol.iterator] !== 'function') {
        return Promise.resolve(false);
      }
      requested = Array.from(ids);
    } catch (_) { return Promise.resolve(false); }
    // Validate everything before initiating any face load (no partial acceptance).
    if (!requested.every(has)) return Promise.resolve(false);
    var unique = Array.from(new Set(requested));
    return Promise.all(unique.map(ensureOne)).then(function (results) {
      return results.every(function (ok) { return ok === true; });
    }, function () { return false; });
  }
  window.LockInStudioFonts = Object.freeze({
    list: entries, has: has, family: family, ensure: ensure, state: state
  });
})();
