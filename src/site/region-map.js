import { registrations, parseFocus } from './region-keys.js';
import { colors } from './colors.js';
import { element } from './controls.js';
import { defaultValue } from './route.js';
import { schoolColor, districtColors } from './district-style.js';
export { schoolColor } from './district-style.js';
const geometryCache = new WeakMap();
const neighborhoodPalette = [
  '#83acc7',
  '#81b4a4',
  '#b49ac7',
  '#c993a4',
  '#a9b880',
  '#9ca9cc',
  '#c4a48f',
];
let previousView,
  tgosFailed = false;
function polygonPath(rings) {
  const path = new Path2D();
  for (const ring of rings) {
    path.moveTo(...ring[0]);
    for (const point of ring.slice(1)) path.lineTo(...point);
    path.closePath();
  }
  return path;
}
function paths(data) {
  if (geometryCache.has(data)) return geometryCache.get(data);
  const villages = new Map();
  for (const village of Object.values(data.villages)) {
    const polygons =
      village.geometry.type === 'Polygon'
        ? [village.geometry.coordinates]
        : village.geometry.coordinates;
    villages.set(village.code, {
      village,
      outline: polygonPath(polygons.flat()),
      cells: [],
    });
  }
  for (const { positionKey, site, registration, villageCode, neighborhood: n } of registrations(data)) {
    const [x, y] = positionKey.split('_').map(Number);
      if (!registration.cell) continue;
      const ring = [];
      for (let i = 0; i < registration.cell.length; i += 2)
        ring.push([
          x + registration.cell[i] / 100,
          y + registration.cell[i + 1] / 100,
        ]);
      villages
        .get(villageCode)
        .cells.push({ site, n: +n, path: polygonPath([ring]), registration });
  }
  geometryCache.set(data, villages);
  return villages;
}
/** Draws only the loaded region. Selection callbacks carry public route keys.
 * dispose releases its observer, frame, timers and window listener on navigation.
 */
export function regionMap(data, rows, params, schools, resultFor, update) {
  const node = element('section', '', { class: 'map-section' });
  const status = element('p', '', { role: 'status' });
  const stage = element('div', '', { class: 'map-stage' });
  const canvas = element('canvas', '', {
    'aria-label': '區域地圖',
    width: '900',
    height: '520',
  });
  stage.append(canvas);
  const levels = element('div', '', {
    role: 'group',
    'aria-label': '資料等級圖例',
    class: 'data-legend',
  });
  levels.append(
    element('span', '官方里界', { class: 'official-boundary' }),
    element('span', '門牌登記', { class: 'registered-point' }),
    element('span', '推估鄰界，非官方界線', { class: 'estimated-boundary' }),
  );
  node.append(stage, levels, status);
  const context = canvas.getContext('2d'),
    width = 900,
    height = 520;
  const layers = new Set(
    (params.get('layers') ?? defaultValue('layers')).split(','),
  );
  const mode = params.get('color') || 'primary';
  const grouped = new Map();
  for (const row of rows) {
    if (!grouped.has(row.site)) grouped.set(row.site, []);
    grouped.get(row.site).push(row);
  }
  const positions = [...grouped].map(([site, members]) => ({
    site,
    members,
    xy: members[0].positionKey.split('_').map(Number),
  }));
  const signature = JSON.stringify([
    data.region.code,
    ...['q', 'v', 'n', 'school', 'audit', 'focus', 'site'].map((key) =>
      params.get(key),
    ),
  ]);
  let bounds,
    frame,
    timer,
    online = false,
    disposed = false,
    drag,
    gestureTimer,
    animationFrame,
    fitFrame,
    snapshotBounds;
  const snapshot = document.createElement('canvas');
  snapshot.width = width;
  snapshot.height = height;
  const snapshotContext = snapshot.getContext('2d');
  const send = (type, payload = {}) =>
    frame?.contentWindow?.postMessage(
      { channel: 'wenhua-map', type, ...payload },
      '*',
    );
  function requestFit() {
    if (!online || fitFrame || disposed) return;
    fitFrame = requestAnimationFrame(() => {
      fitFrame = null;
      if (online && !disposed) send('fit', { bounds });
    });
  }
  function beginGesture() {
    clearTimeout(gestureTimer);
    if (snapshotBounds) return;
    snapshotContext.clearRect(0, 0, width, height);
    snapshotContext.drawImage(canvas, 0, 0);
    snapshotBounds = [...bounds];
  }
  function previewGesture() {
    if (animationFrame || disposed) return;
    animationFrame = requestAnimationFrame(() => {
      animationFrame = null;
      if (!snapshotBounds || disposed) return;
      const scale = width / (bounds[2] - bounds[0]);
      context.resetTransform();
      context.clearRect(0, 0, width, height);
      context.drawImage(
        snapshot,
        (snapshotBounds[0] - bounds[0]) * scale,
        (bounds[1] - snapshotBounds[1]) * scale,
        (snapshotBounds[2] - snapshotBounds[0]) * scale,
        (snapshotBounds[1] - snapshotBounds[3]) * scale,
      );
    });
  }
  function finishGesture() {
    // Wheel input can arrive while dragging; pointer release owns that repaint.
    if (drag) return;
    clearTimeout(gestureTimer);
    cancelAnimationFrame(animationFrame);
    animationFrame = null;
    snapshotBounds = null;
    if (disposed) return;
    save();
    paint();
  }
  function settleGesture() {
    clearTimeout(gestureTimer);
    gestureTimer = setTimeout(finishGesture, 120);
  }
  function fitPoints(points) {
    clearTimeout(gestureTimer);
    cancelAnimationFrame(animationFrame);
    snapshotBounds = null;
    animationFrame = null;
    if (!points.length)
      points = Object.values(data.villages).flatMap((v) => [
        [v.box[0], v.box[1]],
        [v.box[2], v.box[3]],
      ]);
    let left = Infinity,
      right = -Infinity,
      top = -Infinity,
      bottom = Infinity;
    for (const [x, y] of points) {
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.max(top, y);
      bottom = Math.min(bottom, y);
    }
    const x = (left + right) / 2,
      y = (top + bottom) / 2,
      scale = Math.max(
        ((right - left) * 1.12) / width,
        ((top - bottom) * 1.12) / height,
        420 / height,
      );
    bounds = [
      x - (width * scale) / 2,
      y + (height * scale) / 2,
      x + (width * scale) / 2,
      y - (height * scale) / 2,
    ];
    save();
    requestFit();
    paint();
  }
  function scopePoints() {
    if (params.get('site'))
      return [params.get('site').split('~')[0].split('_').map(Number)];
    if (params.get('focus')) {
      const { villageCode: v, neighborhoods } = parseFocus(params.get('focus'));
      return positions
        .filter((p) => {
          const [, code, n] = p.site.split('~');
          return code === v && neighborhoods.includes(n);
        })
        .map((p) => p.xy);
    }
    return positions.map((p) => p.xy);
  }
  function save() {
    previousView = { signature, bounds: [...bounds] };
  }
  function screen([x, y]) {
    return [
      ((x - bounds[0]) * width) / (bounds[2] - bounds[0]),
      ((bounds[1] - y) * height) / (bounds[1] - bounds[3]),
    ];
  }
  function world(x, y) {
    return [
      bounds[0] + (x * (bounds[2] - bounds[0])) / width,
      bounds[1] - (y * (bounds[1] - bounds[3])) / height,
    ];
  }
  // This map instance owns fixed data, filtered rows, coloring and school selection.
  // Route/filter changes dispose it, so styles cannot leak into another scope.
  const styles = new Map();
  const focus = parseFocus(params.get('focus'));
  const patterns = new Map();
  function fill(result) {
    const colors = districtColors(result, params.get('school'));
    if (colors.length === 1) return colors[0];
    const rotation = result.kind === 'byStudent' ? 90 : 45;
    const key = rotation + ':' + colors.join('|');
    if (patterns.has(key)) {
      return patterns.get(key).pattern;
    }
    const tile = document.createElement('canvas');
    tile.width = tile.height = colors.length * 6;
    const c = tile.getContext('2d');
    colors.forEach((value, i) => {
      c.fillStyle = value;
      c.fillRect(i * 6, 0, 6, tile.height);
    });
    const pattern = context.createPattern(tile, 'repeat');
    pattern.setTransform(context.getTransform().inverse().rotate(rotation));
    patterns.set(key, { pattern, rotation });
    return pattern;
  }
  function paint() {
    if (!bounds || disposed) return;
    performance.mark('region-map:paint:start');
    context.resetTransform();
    context.clearRect(0, 0, width, height);
    const scale = (bounds[2] - bounds[0]) / width;
    context.setTransform(
      1 / scale,
      0,
      0,
      -1 / scale,
      -bounds[0] / scale,
      bounds[1] / scale,
    );
    const inverse = context.getTransform().inverse();
    for (const { pattern, rotation } of patterns.values())
      pattern.setTransform(inverse.rotate(rotation));
    for (const { village, outline, cells } of paths(data).values()) {
      if (
        village.box[0] > bounds[2] ||
        village.box[2] < bounds[0] ||
        village.box[3] > bounds[1] ||
        village.box[1] < bounds[3]
      )
        continue;
      context.save();
      context.clip(outline, 'evenodd');
      if (layers.has('area'))
        for (const cell of cells) {
          const members = grouped.get(cell.site);
          if (!members) continue;
          if (!styles.has(cell)) {
            if (mode === 'nei') {
              styles.set(
                cell,
                neighborhoodPalette[cell.n % neighborhoodPalette.length],
              );
            } else {
              const level = mode === 'junior' ? 'junior' : 'primary';
              const result = resultFor(members[0], level);
              const decisions = Object.keys(cell.registration.addresses).map(
                (key) => resultFor({ ...members[0], key }, level),
              );
              const mixed = decisions.some(
                (decision) => decision.label !== result.label,
              );
              const mixedSchools = [
                ...new Set(decisions.flatMap((decision) => decision.schools)),
              ];
              styles.set(
                cell,
                fill(mixed ? { kind: 'pending', schools: mixedSchools } : result),
              );
            }
          }
          context.fillStyle = styles.get(cell);
          context.globalAlpha = 0.55;
          context.fill(cell.path);
          context.globalAlpha = 1;
          if (
            focus?.villageCode === village.code &&
            focus.neighborhoods.includes(String(cell.n))
          ) {
            context.fillStyle = colors['ink'];
            context.globalAlpha = 0.2;
            context.fill(cell.path);
            context.globalAlpha = 1;
          }
          {
            context.lineWidth = scale;
            context.strokeStyle = colors['muted'];
            context.setLineDash([scale * 5, scale * 3]);
            for (const edge of cell.registration.edges || []) {
              context.beginPath();
              context.moveTo(edge[1], edge[2]);
              context.lineTo(edge[3], edge[4]);
              context.stroke();
            }
            context.setLineDash([]);
          }
        }
      context.restore();
      context.strokeStyle = colors['plate-deep'];
      context.lineWidth = scale * 1.2;
      context.stroke(outline);
    }
    context.resetTransform();
    const detailed = scale < 4 || positions.length <= 3000;
    if (detailed)
      for (const p of positions) {
        const [x, y] = screen(p.xy);
        if (x < 0 || x > width || y < 0 || y > height) continue;
        if (layers.has('dots')) {
          context.fillStyle = colors['plate-blue'];
          context.beginPath();
          context.arc(
            x,
            y,
            scale < 1 ? 3 : scale < 2.5 ? 1.7 : 1.25,
            0,
            Math.PI * 2,
          );
          context.fill();
        }
        if (
          layers.has('marks') &&
          (+params.get('audit') || scale < 2) &&
          p.members[0].registration.flags
        ) {
          context.strokeStyle = colors['audit'];
          context.lineWidth = 2;
          context.beginPath();
          context.arc(x, y, 6, 0, Math.PI * 2);
          context.stroke();
        }
      }
    if (layers.has('pins'))
      for (const school of schools.filter(
        (s) => s.site && s.regionCode === data.region.code,
      )) {
        const [x, y] = screen([school.site.x, school.site.y]);
        context.fillStyle = schoolColor(school.code);
        context.fillRect(x - 5, y - 5, 10, 10);
        context.fillStyle = colors['ink'];
        context.font = '12px "Noto Sans TC", system-ui, sans-serif';
        context.fillText(school.shortName, x + 7, y + 3);
      }
    context.font = '600 12px "Noto Sans TC", system-ui, sans-serif';
    context.textAlign = 'center';
    const placed = [];
    for (const { village } of paths(data).values()) {
      const labels =
        params.get('v') === village.code && layers.has('area')
          ? Object.entries(village.labels).map(([n, position]) => [
              position,
              n + '鄰 · 推估',
            ])
          : [
              [
                Object.values(village.labels)[
                  Math.floor(Object.values(village.labels).length / 2)
                ],
                village.name,
              ],
            ];
      for (const [position, label] of labels) {
        if (!position) continue;
        const [x, y] = screen(position.split('_').map(Number));
        if (
          x < 0 ||
          x > width ||
          y < 0 ||
          y > height ||
          placed.some(([a, b]) => Math.abs(a - x) < 42 && Math.abs(b - y) < 18)
        )
          continue;
        placed.push([x, y]);
        context.lineWidth = 3;
        context.strokeStyle = '#fff';
        context.strokeText(label, x, y);
        context.fillStyle = colors['ink'];
        context.fillText(label, x, y);
      }
    }
    if (params.get('site')) {
      const [x, y] = screen(
        params.get('site').split('~')[0].split('_').map(Number),
      );
      context.strokeStyle = colors['ink'];
      context.lineWidth = 3;
      context.beginPath();
      context.arc(x, y, 10, 0, Math.PI * 2);
      context.stroke();
    }
    performance.mark('region-map:paint:end');
    performance.measure(
      'region-map:paint',
      'region-map:paint:start',
      'region-map:paint:end',
    );
  }
  function pick(x, y) {
    const scale = (bounds[2] - bounds[0]) / width,
      [wx, wy] = world(x, y);
    if (
      (layers.has('dots') ||
        (layers.has('marks') && (+params.get('audit') || scale < 2))) &&
      (scale < 4 || positions.length <= 3000)
    ) {
      const nearest = positions
        .filter((p) => layers.has('dots') || p.members[0].registration.flags)
        .map((p) => [
          p,
          Math.hypot(...screen(p.xy).map((value, i) => value - [x, y][i])),
        ])
        .sort((a, b) => a[1] - b[1])[0];
      if (nearest?.[1] <= 9) {
        update({ site: nearest[0].site, addr: null, focus: null });
        return;
      }
    }
    if (layers.has('pins'))
      for (const school of schools.filter(
        (s) => s.site && s.regionCode === data.region.code,
      )) {
        if (Math.hypot(school.site.x - wx, school.site.y - wy) <= scale * 9) {
          update({ school: school.code });
          return;
        }
      }
    context.resetTransform();
    if (layers.has('area'))
      for (const { village, outline, cells } of paths(data).values()) {
        if (!context.isPointInPath(outline, wx, wy, 'evenodd')) continue;
        const cell = cells.find(
          (cell) =>
            grouped.has(cell.site) && context.isPointInPath(cell.path, wx, wy),
        );
        if (cell) {
          update({
            site: null,
            addr: null,
            focus: `${village.code}:${cell.n}`,
          });
          return;
        }
      }
    update({ site: null, addr: null, focus: null });
  }
  function zoom(delta, transient = false) {
    if (transient) beginGesture();
    else {
      clearTimeout(gestureTimer);
      cancelAnimationFrame(animationFrame);
      snapshotBounds = null;
      animationFrame = null;
    }
    const [l, t, r, b] = bounds,
      x = (l + r) / 2,
      y = (t + b) / 2,
      scale = 2 ** -delta;
    bounds = [
      x - ((r - l) * scale) / 2,
      y + ((t - b) * scale) / 2,
      x + ((r - l) * scale) / 2,
      y - ((t - b) * scale) / 2,
    ];
    requestFit();
    if (transient) {
      previewGesture();
      settleGesture();
    } else {
      save();
      paint();
    }
  }
  const controls = element('div');
  for (const [label, action] of [
    ['放大', () => zoom(1)],
    ['縮小', () => zoom(-1)],
    ['符合目前範圍', () => fitPoints(scopePoints())],
  ]) {
    const b = element('button', label, { type: 'button' });
    b.onclick = action;
    controls.append(b);
  }
  node.append(controls);
  canvas.onpointerdown = (event) => {
    canvas.setPointerCapture(event.pointerId);
    beginGesture();
    drag = { x: event.clientX, y: event.clientY, bounds: [...bounds] };
  };
  canvas.onpointermove = (event) => {
    if (!drag) return;
    const rect = canvas.getBoundingClientRect(),
      dx =
        ((event.clientX - drag.x) * (drag.bounds[2] - drag.bounds[0])) /
        rect.width,
      dy =
        ((event.clientY - drag.y) * (drag.bounds[1] - drag.bounds[3])) /
        rect.height;
    bounds = [
      drag.bounds[0] - dx,
      drag.bounds[1] + dy,
      drag.bounds[2] - dx,
      drag.bounds[3] + dy,
    ];
    previewGesture();
    requestFit();
  };
  canvas.onpointerup = (event) => {
    if (!drag) return;
    const moved = Math.hypot(event.clientX - drag.x, event.clientY - drag.y);
    drag = null;
    save();
    settleGesture();
    if (moved < 4) {
      const rect = canvas.getBoundingClientRect();
      pick(
        ((event.clientX - rect.left) * width) / rect.width,
        ((event.clientY - rect.top) * height) / rect.height,
      );
    }
  };
  canvas.onpointercancel = () => {
    if (!drag) return;
    drag = null;
    save();
    settleGesture();
  };
  canvas.onwheel = (event) => {
    event.preventDefault();
    zoom(event.deltaY < 0 ? 1 : -1, true);
  };
  function offline() {
    clearTimeout(timer);
    frame?.remove();
    frame = null;
    online = false;
    tgosFailed = true;
    canvas.style.pointerEvents = 'auto';
    status.textContent = 'TGOS 無法連線，已顯示離線圖層。';
  }
  function message(event) {
    if (
      !frame ||
      event.source !== frame.contentWindow ||
      event.data?.channel !== 'wenhua-tgos'
    )
      return;
    const m = event.data;
    if (m.type === 'failed') offline();
    if (m.type === 'ready') {
      online = true;
      canvas.style.pointerEvents = 'none';
      requestFit();
    }
    if (m.type === 'tiles') {
      clearTimeout(timer);
      status.textContent = 'TGOS 街道底圖 · TWD97 / TM2 121';
    }
    if (
      m.type === 'bounds' &&
      online &&
      Array.isArray(m.bounds) &&
      m.bounds.length === 4 &&
      m.bounds.every(Number.isFinite) &&
      m.bounds[2] > m.bounds[0] &&
      m.bounds[1] > m.bounds[3]
    ) {
      beginGesture();
      bounds = m.bounds;
      previewGesture();
      settleGesture();
    }
    if (m.type === 'pick' && online) {
      const [x, y] = screen([m.x, m.y]);
      pick(x, y);
    }
  }
  if (previousView?.signature === signature) {
    bounds = previousView.bounds;
    paint();
  } else fitPoints(scopePoints());
  // Repaint canvas labels after the stylesheet's on-demand font slices settle.
  document.fonts.ready.then(() => {
    if (snapshotBounds) return; // The settled repaint will use the loaded fonts.
    paint();
  });
  if (layers.has('use') && !tgosFailed) {
    frame = element('iframe', '', {
      title: 'TGOS 街道底圖',
      src: new URL('./tgos-frame.html', import.meta.url).href,
    });
    stage.prepend(frame);
    status.textContent = '正在連線至 TGOS…';
    timer = setTimeout(offline, 20000);
    addEventListener('message', message);
  } else
    status.textContent = layers.has('use')
      ? 'TGOS 無法連線，已顯示離線圖層。'
      : '離線圖層';
  if (!layers.has('use')) tgosFailed = false;
  return {
    node,
    fit: () => fitPoints(positions.map((p) => p.xy)),
    dispose() {
      disposed = true;
      clearTimeout(timer);
      clearTimeout(gestureTimer);
      cancelAnimationFrame(animationFrame);
      cancelAnimationFrame(fitFrame);
      removeEventListener('message', message);
      frame?.remove();
    },
  };
}
