// Local, north-polar tiles. The caller supplies the visible disk in CSS pixels.
function createPyramid(invalidate, options) {
  'use strict';
  const {size, pad, base, ext, embedded} = ATLAS_TILES;
  const {prefix = '', max = ATLAS_TILES.max, coverage = ATLAS_TILES.coverage,
    inner = 0, hole = 0, residentLevel = -1} = options || {};
  const sidecars = base != null && ATLAS_TILES.sidecars && location.protocol === 'file:';
  if (sidecars) {
    // Restrict data callbacks to the matching active script element. A stale
    // file finishing after a camera move cannot complete a newer request.
    window.terrainData = (id, uri) => document.currentScript?.atlasTile?.(id, uri);
  }
  const small = typeof navigator !== 'undefined' && navigator.deviceMemory <= 4 ||
    typeof innerWidth !== 'undefined' && innerWidth < 700;
  const capacity = Math.floor((small ? 24 : 40) * 1024 ** 2 / (4 * (size + 2 * pad) ** 2));
  const budget = Math.floor(capacity * 0.63);
  // Keep failed IDs separate. A missing branch must not evict its last
  // usable ancestor or trigger a decode loop when many files are absent.
  const cache = new Map(), pending = new Map(), missing = new Set();
  let level = 0, visible = [], queue = [], waitingForArchive = false;
  let wanted = new Map(), predicted = new Map(), painting = new Set();

  function tile(z, x, y) {
    return {z, x, y, id: prefix + z + '/' + x + '/' + y};
  }
  const root = tile(0, 0, 0);
  function available(z, x, y) {
    while (z && coverage?.[z]) {
      const [x0, y0, x1, y1] = coverage[z];
      if (x >= x0 && x < x1 && y >= y0 && y < y1) break;
      x >>= 1;
      y >>= 1;
      z--;
    }
    return tile(z, x, y);
  }
  const parent = t => available(t.z - 1, t.x >> 1, t.y >> 1);
  function releaseScript(request) {
    const script = request.script;
    if (!script) return;
    script.onload = script.onerror = script.atlasTile = null;
    script.remove();
    request.script = null;
  }
  function discard(request) {
    releaseScript(request);
    request.controller?.abort();
    const img = request.img;
    img.onload = img.onerror = null;
    img.removeAttribute('src');
  }
  function free(image) {
    if (image.close) image.close();
    else image.removeAttribute('src');
  }
  function trim(reserve=0) {
    // Keep a few neighbours for short pans, not a complete previous flight.
    // Forecasts and decodes use the very same slots as on-screen tiles.
    const limit = Math.min(capacity - pending.size - reserve, 4 + wanted.size + predicted.size + painting.size);
    for (const [id, image] of cache) {
      if (cache.size <= limit) break;
      if (wanted.has(id) || predicted.has(id) || painting.has(id)) continue;
      free(image);
      cache.delete(id);
    }
  }
  function clear() {
    pending.forEach(discard);
    pending.clear();
    cache.forEach(free);
    cache.clear();
    wanted.clear();
    predicted.clear();
    painting.clear();
    missing.clear();
    queue = [];
    visible = [];
    level = 0;
  }
  function status() {
    let loaded = 0, errors = 0;
    for (const t of visible) {
      if (cache.get(t.id)) loaded++;
      else if (missing.has(t.id)) errors++;
    }
    return {level, loaded, total: visible.length, errors};
  }
  function pump() {
    while (pending.size < 3 && queue.length) {
      // The single-file edition starts rendering before the detailed tile
      // archive finishes parsing. Resume the current queue, not an obsolete
      // request from a previous camera position, after the last data block.
      if (embedded && queue[0].z > 2 && typeof document !== 'undefined' && document.readyState === 'loading') {
        if (!waitingForArchive) {
          waitingForArchive = true;
          document.addEventListener('DOMContentLoaded', () => {
            waitingForArchive = false;
            pump();
          }, {once: true});
        }
        return;
      }
      trim(1);
      // A visible ancestor may still be in use by this draw. Wait for its
      // replacement to paint before recycling the slot.
      if (cache.size + pending.size >= capacity) return;
      const next = queue.shift(), {id} = next;
      if (cache.has(id) || pending.has(id) || missing.has(id)) continue;
      // Logical IDs stay independent of packaging. Only the central disk
      // has a second set, and only its nonidentical tiles need another URL.
      const key = !prefix && typeof surfacePrefix !== 'undefined' && surfacePrefix && !sharedChartTiles.has(id)
        ? surfacePrefix + id : id;
      const data = embedded?.[key];
      if (!data && base == null) {
        if (wanted.has(id)) {missing.add(id); invalidate();}
        continue;
      }
      const img = new Image();
      const request = {img};
      pending.set(id, request);
      img.decoding = 'async';
      img.fetchPriority = wanted.has(id) ? 'auto' : 'low';
      function settle(value) {
        if (pending.get(id) !== request) {value?.close?.();return}
        releaseScript(request);
        pending.delete(id);
        img.onload = img.onerror = null;
        if (value) cache.set(id, value);
        else if (wanted.has(id)) missing.add(id);
        else predicted.delete(id); // speculative failures must not poison a retry
        trim();
        if (wanted.has(id)) invalidate(value ? next : null);
        pump();
      }
      // A bitmap is explicitly releasable on eviction. Keep the image path
      // for local sidecars, older engines, and decoders lacking WebP support.
      if (!data && !sidecars && typeof createImageBitmap === 'function') {
        const controller = request.controller = new AbortController();
        const url = base + key + '.' + ext;
        fetch(url, {signal:controller.signal, priority:img.fetchPriority}).then(response=>{
          if (!response.ok) throw Error(String(response.status));
          return response.blob();
        }).then(blob=>controller.signal.aborted ? null : createImageBitmap(blob).catch(()=>null)).then(bitmap=>{
          if (bitmap || controller.signal.aborted) settle(bitmap);
          else {
            img.onload=()=>settle(img);img.onerror=()=>settle(null);
            img.src=url;
          }
        },()=>settle(null));
        continue;
      }
      // onload only means the compressed data is available. Prepare pixels
      // before invalidating the composite, away from the next WebGL upload.
      img.onload = () => {
        if (!img.decode) return settle(img);
        img.decode().then(() => settle(img), () => settle(img.naturalWidth ? img : null));
      };
      img.onerror = () => settle(null);
      if (sidecars && !data) {
        // A file:// image in a canvas can prevent PNG export. Local sidecars
        // deliver a data URL for just this tile without reading arbitrary files.
        const script = request.script = document.createElement('script');
        let received = false;
        script.atlasTile = (loaded, uri) => {
          if (received || loaded !== key || typeof uri !== 'string' || !uri.startsWith('data:image/webp;base64,')) return;
          received = true;
          img.src = uri;
        };
        script.onerror = () => settle(null);
        script.onload = () => {
          releaseScript(request);
          if (!received) settle(null);
        };
        script.src = base + key + '.js';
        document.head.appendChild(script);
      } else {
        img.src = data || base + key + '.' + ext;
      }
    }
  }

  // Undo the viewport's orthographic squash, then test the viewport against
  // each candidate tile on both pairs of separating axes. AABB-only culling
  // badly overestimates the area during oblique, high-magnification views.
  function select(ctx, v) {
    level = 0;
    const dpr = ctx.getTransform().a;
    const unit = v.r * dpr;
    if (!(unit > 0 && v.s > 0)) return [];
    const hx = ctx.canvas.width / (2 * unit), hy = ctx.canvas.height / (2 * unit * v.s);
    const cx = hx - v.x / v.r, cy = hy - v.y / (v.s * v.r);
    const nearX = Math.max(0, Math.abs(cx) - hx), nearY = Math.max(0, Math.abs(cy) - hy);
    if (nearX ** 2 + nearY ** 2 >= 1) return [];
    // Rotation does not change the radius of the farthest viewport corner.
    if (inner && (Math.abs(cx) + hx) ** 2 + (Math.abs(cy) + hy) ** 2 <= inner ** 2) return [];
    const c = Math.cos(v.a), s = Math.sin(v.a), C = Math.abs(c), S = Math.abs(s);
    const u = c * cx + s * cy, w = c * cy - s * cx;
    const dx = hx * C + hy * S, dy = hx * S + hy * C;
    level = Math.min(max, Math.max(0, Math.ceil(Math.log2(2 * unit / size))));
    for (;;) {
      const n = 2 ** level, h = 1 / n, reach = h * (C + S);
      const first = p => Math.max(0, Math.floor((1 + p) * n / 2));
      const end = p => Math.min(n, Math.ceil((1 + p) * n / 2));
      const list = new Map();
      for (let y = first(w - dy); y < end(w + dy); y++) {
        for (let x = first(u - dx); x < end(u + dx); x++) {
          // Use the same integer edge test as the packer. Ignore a tile in
          // the dummy center only if even its farthest corner is inside.
          const tx = 2*x + 1 - n, ty = 2*y + 1 - n;
          const ax = Math.abs(tx), ay = Math.abs(ty);
          if (Math.max(0, ax-1) ** 2 + Math.max(0, ay-1) ** 2 >= n*n) continue;
          if (hole && (ax+1) ** 2 + (ay+1) ** 2 <= (hole*n) ** 2) continue;
          const a = tx*h, b = ty*h;
          const X = c * a - s * b - cx, Y = s * a + c * b - cy;
          if (Math.abs(X) >= hx + reach || Math.abs(Y) >= hy + reach) continue;
          const t = available(level, x, y);
          const distance = X * X + (Y * v.s) ** 2;
          if (!list.has(t.id) || list.get(t.id).distance > distance) {
            list.set(t.id, {...t, distance});
          }
        }
      }
      if (list.size <= budget || !level) {
        const result = [...list.values()];
        level = Math.max(0, ...result.map(t => t.z));
        return result.sort((a, b) => a.distance - b.distance);
      }
      level--;
    }
  }

  function schedule() {
    for (const [id, request] of pending) {
      if (!wanted.has(id) && !predicted.has(id)) {
        discard(request);
        pending.delete(id);
      }
    }
    queue = [];
    for (const [id, t] of wanted) {
      if (!cache.has(id) && !pending.has(id) && !missing.has(id)) queue.push(t);
    }
    const ahead = [];
    for (const [id, t] of predicted) {
      if (!wanted.has(id) && !cache.has(id) && !pending.has(id) && !missing.has(id)) ahead.push(t);
    }
    // Keep the first two slots for the current view, then interleave the
    // four destination tiles. Otherwise the last three wait behind every
    // tile of a region the camera is already leaving.
    for (let i=0;i<ahead.length;i++) queue.splice(2+2*i,0,ahead[i]);
    trim();
    pump();
  }
  function prefetch(ctx, v) {
    const oldLevel=level;
    const next=v ? select(ctx, v).slice(0,4) : [];
    level=oldLevel;
    if (next.length===predicted.size && next.every(t=>predicted.has(t.id))) return;
    predicted=new Map(next.map(t=>[t.id,t]));
    schedule();
  }
  function draw(ctx, v, region) {
    visible = select(ctx, v);
    wanted = new Map();
    const paint = new Map();
    // The resident overview is already sharper than some parent tiles.
    // Never cover it with a low-resolution square while the children load.
    if (level <= residentLevel) visible = [];
    if (visible.length && residentLevel < 0) wanted.set(root.id, root);
    for (const t of visible) {
      wanted.set(t.id, t);
      // Reuse the sharpest resident ancestor while the requested tile loads.
      // A broken tile falls back one level at a time, without a retry loop.
      let candidate = t;
      while (candidate.z > Math.max(0,residentLevel+1) && !cache.get(candidate.id)) {
        const failed = missing.has(candidate.id);
        candidate = parent(candidate);
        if (failed) wanted.set(candidate.id, candidate);
      }
      if (cache.get(candidate.id)) paint.set(candidate.id, candidate);
    }
    painting = new Set(paint.keys());
    // Refresh LRU entries before asynchronous decodes insert newly visible tiles.
    for (const id of new Set([...wanted.keys(), ...paint.keys()])) {
      if (!cache.has(id)) continue;
      const value = cache.get(id);
      cache.delete(id);
      cache.set(id, value);
    }
    schedule();
    if (!paint.size) return;
    ctx.save();
    ctx.translate(v.x, v.y);
    ctx.scale(1, v.s);
    ctx.rotate(v.a);
    ctx.beginPath();
    ctx.arc(0, 0, v.r, 0, 2 * Math.PI);
    if (inner) {
      ctx.moveTo(v.r * inner, 0);
      ctx.arc(0, 0, v.r * inner, 0, 2 * Math.PI);
      ctx.clip('evenodd');
    } else ctx.clip();
    ctx.imageSmoothingEnabled = true;
    // Coarser parents go first, sharp children cover them. Overlap the shared
    // padding, but limit its screen width during extreme magnification.
    for (const t of [...paint.values()].sort((a, b) => a.z - b.z)) {
      const span = 2 * v.r / 2 ** t.z, bleed = Math.min(span * pad / size, 2 / v.s);
      const x=t.x*span-v.r-bleed, y=t.y*span-v.r-bleed, extent=span+2*bleed;
      // Sub-uploads use an axis-aligned 1:1 canvas. Keep the full set of
      // visible tiles in the LRU, but only submit intersecting draws.
      if (region && !v.a && v.s===1 &&
          (v.x+x>=region.x+region.w || v.y+y>=region.y+region.h ||
           v.x+x+extent<=region.x || v.y+y+extent<=region.y)) continue;
      const extra = bleed * size / span;
      ctx.drawImage(cache.get(t.id), pad - extra, pad - extra, size + 2 * extra, size + 2 * extra,
        x, y, extent, extent);
    }
    ctx.restore();
  }
  return {draw, status, clear, prefetch, retry() { missing.clear(); }};
}
