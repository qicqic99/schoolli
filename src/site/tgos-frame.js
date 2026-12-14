// The regional overlay owns the starting extent. TGOS can emit resize, tile
// and idle events for its default viewport before the first fit takes effect.
let map;
let request;
let synchronized = false;
let loadedView;
let scheduled = false;
function send(type, payload = {}) {
  parent.postMessage({ channel: 'wenhua-tgos', type, ...payload }, '*');
}
function readBounds() {
  const env = map.getBounds();
  if (env && env.right > env.left && env.top > env.bottom)
    return [env.left, env.top, env.right, env.bottom];
}
function report() {
  scheduled = false;
  const bounds = readBounds();
  if (bounds && synchronized) send('bounds', { id: request.id, bounds });
}
function schedule() {
  if (!synchronized) {
    confirmTiles();
    return;
  }
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(report);
}
function matchesCenterAndScale(bounds, target) {
  if (!bounds) return false;
  // fitBounds rounds to a discrete zoom level. Its center must still
  // agree to two screen pixels, regardless of that scale choice.
  for (const [start, end, pixels] of [[0, 2, innerWidth], [3, 1, innerHeight]]) {
    const span = bounds[end] - bounds[start];
    const wanted = target[end] - target[start];
    const tolerance = 2 * span / Math.max(1, pixels);
    if (Math.abs((bounds[start] + bounds[end] - target[start] - target[end]) / 2) > tolerance ||
        span < 0.55 * wanted - tolerance || span > 1.8 * wanted + tolerance) return false;
  }
  return true;
}
function matchesTarget(bounds) {
  const target = request.bounds;
  if (!matchesCenterAndScale(bounds, target)) return false;
  // A small adjustment can legitimately resolve to the same zoom step.
  // A full button zoom changes the requested span by a factor of two.
  return !request.before?.every((v, i) => v === bounds[i]) ||
    Math.abs(Math.log2((bounds[2] - bounds[0]) / (target[2] - target[0]))) < 0.5;
}
// The SDK event carries no request or tile id. Check the raster images used
// by its TGOS and WMTS layers after layout, ignoring off-screen tiles.
const tileSelector = 'img[src*="/GetCacheImage"], img[src*="/wmts/"]';
function visibleTileState() {
  const tiles = [];
  for (const image of document.getElementById('tg').querySelectorAll(tileSelector)) {
    const box = image.getBoundingClientRect();
    if (!box.width || !box.height || box.right <= 0 || box.bottom <= 0 ||
        box.left >= innerWidth || box.top >= innerHeight || image.checkVisibility?.() === false) continue;
    if (!image.complete || !image.naturalWidth) return null;
    tiles.push([image.currentSrc, box.x, box.y, box.width, box.height]);
  }
  return tiles;
}
function confirmTiles() {
  const pending = request;
  if (!pending || synchronized || pending.checkScheduled) return;
  pending.checkScheduled = true;
  requestAnimationFrame(() => {
    pending.checkScheduled = false;
    if (request !== pending || synchronized) return;
    const bounds = readBounds();
    if (!matchesTarget(bounds)) {
      pending.cacheState = null;
      return;
    }
    const tiles = visibleTileState();
    if (!tiles) {
      pending.cacheState = null;
      return;
    }
    const tileEventMatches = pending.tileBounds?.every((v, i) => v === bounds[i]);
    if (!tileEventMatches) {
      // Returning to a cached extent can produce no tilesloaded at all. After
      // initial sync, require visible loaded rasters and the same viewport,
      // tile URLs and screen positions in two consecutive animation frames.
      if (!loadedView || !tiles.length) {
        pending.cacheState = null;
        return;
      }
      const state = JSON.stringify([bounds, tiles]);
      if (state !== pending.cacheState) {
        pending.cacheState = state;
        confirmTiles();
        return;
      }
    }
    synchronized = true;
    loadedView = { bounds, target: request.bounds };
    send('tiles', { id: request.id, bounds });
    schedule();
  });
}
document.getElementById('tg').addEventListener('load', event => {
  if (event.target.matches?.(tileSelector)) confirmTiles();
}, true);
function tilesLoaded() {
  if (!request) return;
  const bounds = readBounds();
  if (synchronized) {
    if (!loadedView?.bounds?.every((v, i) => v === bounds?.[i]))
      loadedView = { bounds, target: bounds };
    return;
  }
  if (!matchesTarget(bounds)) return;
  request.tileBounds = bounds;
  confirmTiles();
}
addEventListener('message', event => {
  if (event.source !== parent || event.data?.channel !== 'wenhua-map' || !map) return;
  const message = event.data;
  if (message.type === 'fit') {
    const current = readBounds();
    const reuse = synchronized && loadedView?.bounds?.every((v, i) => v === current?.[i]) &&
      (loadedView.target.every((v, i) => v === message.bounds[i]) ||
       current.every((v, i) => v === message.bounds[i]));
    synchronized = false;
    request = { id: message.id, bounds: message.bounds, before: current };
    if (reuse && matchesCenterAndScale(current, request.bounds)) {
      synchronized = true;
      send('tiles', { id: request.id, bounds: current });
      return;
    }
    try {
      map.fitBounds(new TGOS.TGEnvelope(...message.bounds));
      confirmTiles();
    } catch {
      send('failed');
    }
  }
});
for (const name of ['pointerdown', 'wheel', 'keydown'])
  addEventListener(name, () => send('interact'), { capture: true, passive: true });
addEventListener('load', () => {
  try {
    map = new TGOS.TGOnlineMap(document.getElementById('tg'), TGOS.TGCoordSys.EPSG3826, {
      mapTypeControl: false, navigationControl: false, scaleControl: false, scrollwheel: true,
    });
    for (const name of ['bounds_changed', 'zoom_changed', 'center_changed', 'drag', 'dragend', 'idle', 'resize'])
      TGOS.TGEvent.addListener(map, name, schedule);
    TGOS.TGEvent.addListener(map, 'tilesloaded', tilesLoaded);
    TGOS.TGEvent.addListener(map, 'click', event => {
      if (event.point) send('pick', { x: event.point.x, y: event.point.y });
    });
    send('ready');
  } catch {
    send('failed');
  }
});
