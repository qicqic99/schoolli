import { registrations, parseFocus } from './region-keys.js';
import { colors } from './colors.js';
import { element } from './controls.js';
import { membership } from './district-results.js';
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
  for (const {
    positionKey,
    site,
    registration,
    villageCode,
    neighborhood: n,
  } of registrations(data)) {
    const [x, y] = positionKey.split('_').map(Number);
    if (!registration.cell) continue;
    const ring = [];
    for (let i = 0; i < registration.cell.length; i += 2)
      ring.push([
        x + registration.cell[i] / 100,
        y + registration.cell[i + 1] / 100,
      ]);
    villages.get(villageCode).cells.push({
      site,
      n: +n,
      path: polygonPath([ring]),
      ring,
      registration,
    });
  }
  geometryCache.set(data, villages);
  return villages;
}
/** Draws the loaded region and any resolved selected school site, including cross-town sites. Selection callbacks carry public route keys.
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
  const selectedSchool = schools.find((s) => s.code === params.get('school'));
  const schoolSites = schools.filter(
    (s) =>
      s.site && (s.regionCode === data.region.code || s === selectedSchool),
  );
  if (selectedSchool)
    levels.append(
      element('span', '選定學校校址', { class: 'selected-school-pin' }),
      element('span', '學區外（淡化）', { class: 'outside-district' }),
      element('span', '選定學區外框（非官方界線）', {
        class: 'selected-district-boundary',
      }),
    );
  const grouped = new Map();
  for (const row of rows) {
    if (!grouped.has(row.site)) grouped.set(row.site, []);
    grouped.get(row.site).push(row);
  }
  const outsidePositions = [];
  const outsideSites = new Set();
  if (selectedSchool)
    for (const row of registrations(data)) {
      const belongs = Object.keys(row.registration.addresses).some((key) =>
        membership(
          resultFor({ ...row, key }, selectedSchool.level),
          selectedSchool.code,
        ),
      );
      if (!belongs) {
        outsideSites.add(row.site);
        outsidePositions.push({
          site: row.site,
          xy: row.positionKey.split('_').map(Number),
          members: [row],
          outside: true,
        });
      }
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
  function screenUnit() {
    return width / (canvas.getBoundingClientRect().width || width);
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
        (right - left) /
          (width - 2 * Math.max(40 * screenUnit(), width * 0.06)),
        (top - bottom) /
          (height - 2 * Math.max(40 * screenUnit(), height * 0.06)),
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
    const points = positions.map((p) => p.xy);
    if (selectedSchool)
      for (const { cells } of paths(data).values())
        for (const cell of cells)
          if (grouped.has(cell.site)) points.push(...cell.ring);
    if (selectedSchool?.site)
      points.push([selectedSchool.site.x, selectedSchool.site.y]);
    return points;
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
  let cachedLayers;
  // Group equal fills and dashed boundaries once per fixed map scope. Gestures
  // continue to move the last bitmap; they never compile geometry or decisions.
  function paintLayers() {
    if (cachedLayers) return cachedLayers;
    cachedLayers = [];
    for (const { village, outline, cells } of paths(data).values()) {
      const layer = {
        village,
        outline,
        fills: new Map(),
        edges: new Path2D(),
        outside: new Path2D(),
        selected: false,
        selectedPath: new Path2D(),
        focus: new Path2D(),
        neighborhoods: new Set(),
      };
      for (const cell of cells) {
        if (outsideSites.has(cell.site)) layer.outside.addPath(cell.path);
        const members = grouped.get(cell.site);
        if (!members) continue;
        let style;
        if (mode === 'nei')
          style = neighborhoodPalette[cell.n % neighborhoodPalette.length];
        else {
          const level = mode === 'junior' ? 'junior' : 'primary';
          const result = resultFor(members[0], level);
          const decisions = Object.keys(cell.registration.addresses).map(
            (key) => resultFor({ ...members[0], key }, level),
          );
          const mixed = decisions.some(
            (decision) => decision.label !== result.label,
          );
          style = fill(
            mixed
              ? {
                  kind: 'pending',
                  schools: [
                    ...new Set(
                      decisions.flatMap((decision) => decision.schools),
                    ),
                  ],
                }
              : result,
          );
        }
        if (!layer.fills.has(style)) layer.fills.set(style, new Path2D());
        layer.fills.get(style).addPath(cell.path);
        if (selectedSchool) {
          layer.selected = true;
          layer.selectedPath.addPath(cell.path);
        }
        layer.neighborhoods.add(cell.n);
        for (const edge of cell.registration.edges || []) {
          layer.edges.moveTo(edge[1], edge[2]);
          layer.edges.lineTo(edge[3], edge[4]);
        }
        if (
          focus?.villageCode === village.code &&
          focus.neighborhoods.includes(String(cell.n))
        )
          layer.focus.addPath(cell.path);
      }
      cachedLayers.push(layer);
    }
    return cachedLayers;
  }
  const districtMask = document.createElement('canvas');
  districtMask.width = width;
  districtMask.height = height;
  const maskContext = districtMask.getContext('2d');
  const districtBorder = document.createElement('canvas');
  districtBorder.width = width;
  districtBorder.height = height;
  const borderContext = districtBorder.getContext('2d');
  let borderView;
  function drawDistrictOutline() {
    const scale = (bounds[2] - bounds[0]) / width;
    const unit = screenUnit();
    if (
      borderView &&
      Math.abs(borderView.scale - scale) < 1e-8 &&
      borderView.unit === unit &&
      (borderView.complete ||
        borderView.bounds.every((value, i) => value === bounds[i]))
    ) {
      context.save();
      context.resetTransform();
      context.drawImage(
        districtBorder,
        (borderView.bounds[0] - bounds[0]) / scale,
        (bounds[1] - borderView.bounds[1]) / scale,
      );
      context.restore();
      return;
    }
    // The fitted view contains the complete selected geometry. Its outline bitmap
    // can be translated for subsequent pans at this scale, with no mask rebuild.
    let complete = true;
    for (const { cells } of paths(data).values())
      for (const cell of cells) {
        if (!grouped.has(cell.site)) continue;
        for (const [x, y] of cell.ring)
          if (
            x < bounds[0] + scale * unit * 4 ||
            x > bounds[2] - scale * unit * 4 ||
            y > bounds[1] - scale * unit * 4 ||
            y < bounds[3] + scale * unit * 4
          )
            complete = false;
      }
    borderView = { scale, unit, bounds: [...bounds], complete };
    maskContext.resetTransform();
    maskContext.clearRect(0, 0, width, height);
    maskContext.setTransform(context.getTransform());
    maskContext.fillStyle = colors['selected'];
    for (const layer of paintLayers()) {
      if (!layer.selected) continue;
      maskContext.save();
      maskContext.clip(layer.outline, 'evenodd');
      maskContext.fill(layer.selectedPath);
      maskContext.restore();
    }
    borderContext.clearRect(0, 0, width, height);
    for (let i = 0; i < 16; i++) {
      const angle = (i * Math.PI) / 8;
      borderContext.drawImage(
        districtMask,
        Math.cos(angle) * 2.5 * screenUnit(),
        Math.sin(angle) * 2.5 * screenUnit(),
      );
    }
    borderContext.globalCompositeOperation = 'destination-out';
    borderContext.drawImage(districtMask, 0, 0);
    borderContext.globalCompositeOperation = 'source-over';
    context.save();
    context.resetTransform();
    context.drawImage(districtBorder, 0, 0);
    context.restore();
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
    const unit = screenUnit();
    const showNeighborhoods = scale * unit <= 4;
    for (const layer of paintLayers()) {
      const { village, outline, fills, edges, outside, selected } = layer;
      if (
        village.box[0] > bounds[2] ||
        village.box[2] < bounds[0] ||
        village.box[3] > bounds[1] ||
        village.box[1] < bounds[3]
      )
        continue;
      context.save();
      context.clip(outline, 'evenodd');
      if (layers.has('area')) {
        context.fillStyle = colors['outside'];
        context.globalAlpha = 0.24;
        context.fill(outside);
        context.globalAlpha = 0.55;
        for (const [style, path] of fills) {
          context.fillStyle = style;
          context.fill(path);
        }
        context.globalAlpha = 0.2;
        context.fillStyle = colors['ink'];
        context.fill(layer.focus);
        context.globalAlpha = 1;
        if (showNeighborhoods) {
          context.lineWidth = scale * unit;
          context.strokeStyle = colors['muted'];
          context.setLineDash([scale * unit * 5, scale * unit * 3]);
          context.stroke(edges);
          context.setLineDash([]);
        }
      }
      context.restore();
      context.strokeStyle = colors['plate-deep'];
      context.lineWidth =
        scale * unit * (selectedSchool ? (selected ? 2.25 : 1.25) : 1.75);
      context.globalAlpha = selectedSchool && !selected ? 0.35 : 1;
      context.stroke(outline);
      context.globalAlpha = 1;
    }
    if (selectedSchool && layers.has('area')) drawDistrictOutline();
    context.resetTransform();
    const detailed = scale < 4 || positions.length <= 3000;
    if (detailed)
      for (const [points, outside] of [
        [outsidePositions, true],
        [positions, false],
      ]) {
        const dots = new Path2D(),
          marks = new Path2D();
        const radius = scale < 1 ? 3 : scale < 2.5 ? 1.7 : 1.25;
        for (const p of points) {
          if (
            p.xy[0] < bounds[0] ||
            p.xy[0] > bounds[2] ||
            p.xy[1] > bounds[1] ||
            p.xy[1] < bounds[3]
          )
            continue;
          const x = (p.xy[0] - bounds[0]) / scale,
            y = (bounds[1] - p.xy[1]) / scale;
          if (layers.has('dots')) {
            dots.moveTo(x + radius, y);
            dots.arc(x, y, radius, 0, Math.PI * 2);
          }
          if (
            layers.has('marks') &&
            (+params.get('audit') || scale < 2) &&
            p.members[0].registration.flags
          ) {
            marks.moveTo(x + 6, y);
            marks.arc(x, y, 6, 0, Math.PI * 2);
          }
        }
        context.globalAlpha = outside ? 0.3 : 1;
        context.fillStyle = colors[outside ? 'outside' : 'plate-blue'];
        context.fill(dots);
        context.strokeStyle = colors[outside ? 'outside' : 'audit'];
        context.lineWidth = 2;
        context.stroke(marks);
      }
    context.globalAlpha = 1;
    context.textAlign = 'center';
    const placed = [];
    if (selectedSchool?.site && layers.has('pins')) {
      const [x, y] = screen([selectedSchool.site.x, selectedSchool.site.y]);
      context.font = `700 ${14 * unit}px "Noto Sans TC", system-ui, sans-serif`;
      const w = context.measureText(selectedSchool.shortName).width + 16 * unit;
      const left =
        x + 22 * unit + w > width ? x - 22 * unit - w : x + 22 * unit;
      placed.push(
        [x - 20 * unit, y - 44 * unit, x + 20 * unit, y + 5 * unit],
        [left - 3, y - 38 * unit, left + w + 3, y - 4 * unit],
      );
    }
    function label(text, position, size, color, movable = false) {
      if (!position) return;
      const [x, y] = screen(position.split('_').map(Number));
      if (x < 0 || x > width || y < 0 || y > height) return;
      context.font = `${size === 13 ? 700 : 600} ${size * unit}px "Noto Sans TC", system-ui, sans-serif`;
      const half = context.measureText(text).width / 2;
      for (const offset of movable ? [0, -20, 20, -40, 40] : [0]) {
        const dy = offset * unit;
        const box = [
          x - half - 3,
          y + dy - size * unit - 4,
          x + half + 3,
          y + dy + 4,
        ];
        if (
          box[0] < 0 ||
          box[2] > width ||
          box[1] < 0 ||
          box[3] > height ||
          placed.some(
            (b) =>
              box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1],
          )
        )
          continue;
        placed.push(box);
        context.lineWidth = 3 * unit;
        context.strokeStyle = '#fff';
        context.strokeText(text, x, y + dy);
        context.fillStyle = color;
        context.fillText(text, x, y + dy);
        break;
      }
    }
    for (const { village } of paintLayers()) {
      const locations = Object.values(village.labels);
      label(
        village.name,
        locations[Math.floor(locations.length / 2)],
        13,
        colors['plate-deep'],
        true,
      );
    }
    if (showNeighborhoods && layers.has('area'))
      for (const layer of paintLayers()) {
        if (!selectedSchool && params.get('v') !== layer.village.code) continue;
        for (const [n, position] of Object.entries(layer.village.labels))
          if (layer.neighborhoods.has(+n))
            label(n + ' 鄰', position, 11, colors['ink']);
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
    if (layers.has('pins')) {
      context.textAlign = 'left';
      for (const school of schoolSites) {
        if (school === selectedSchool) continue;
        const [x, y] = screen([school.site.x, school.site.y]);
        context.fillStyle = schoolColor(school.code);
        context.strokeStyle = '#fff';
        context.lineWidth = 1.5;
        context.beginPath();
        context.arc(x, y, 4, 0, Math.PI * 2);
        context.fill();
        context.stroke();
        if (!selectedSchool && showNeighborhoods) {
          context.textAlign = 'center';
          label(
            school.shortName,
            `${school.site.x}_${school.site.y}`,
            11,
            colors['ink'],
            true,
          );
          context.textAlign = 'left';
        }
      }
      if (selectedSchool?.site)
        drawSchoolPin(
          ...screen([selectedSchool.site.x, selectedSchool.site.y]),
        );
    }
    performance.mark('region-map:paint:end');
    performance.measure(
      'region-map:paint',
      'region-map:paint:start',
      'region-map:paint:end',
    );
  }
  function drawSchoolPin(x, y) {
    context.save();
    context.translate(x, y);
    const unit = screenUnit();
    context.scale(unit, unit);
    const pin = new Path2D(
      'M0 0 C-4 -6 -13 -12 -13 -20 A13 13 0 1 1 13 -20 C13 -12 4 -6 0 0 Z',
    );
    context.strokeStyle = colors['selected'];
    context.lineWidth = 8;
    context.shadowColor = colors['muted'];
    context.shadowBlur = 6;
    context.shadowOffsetY = 2;
    context.stroke(pin);
    context.shadowColor = 'transparent';
    context.fillStyle = colors['plate-deep'];
    context.fill(pin);
    context.strokeStyle = '#fff';
    context.lineWidth = 2;
    context.stroke(pin);
    // Authored school building: roof, walls, door and two windows.
    context.stroke(
      new Path2D(
        'M-8 -21 L0 -26 L8 -21 M-6 -21 V-14 H6 V-21 M-2 -14 V-19 H2 V-14 M-4 -20 V-18 M4 -20 V-18',
      ),
    );
    context.font = '700 14px "Noto Sans TC", system-ui, sans-serif';
    const w = context.measureText(selectedSchool.shortName).width + 16;
    const left = x + (22 + w) * unit > width ? -22 - w : 22;
    context.fillStyle = '#fff';
    context.fillRect(left, -35, w, 28);
    context.strokeStyle = colors['line'];
    context.lineWidth = 1;
    context.strokeRect(left, -35, w, 28);
    context.fillStyle = colors['ink'];
    context.fillText(selectedSchool.shortName, left + 8, -15);
    context.restore();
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
      for (const school of schoolSites) {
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
  const restoreView = previousView?.signature === signature;
  if (restoreView) {
    bounds = previousView.bounds;
    paint();
  } else fitPoints(scopePoints());
  let observedWidth;
  const resizeObserver = new ResizeObserver(() => {
    const nextWidth = canvas.getBoundingClientRect().width;
    if (nextWidth === observedWidth) return;
    const firstLayout = observedWidth === undefined;
    observedWidth = nextWidth;
    if (snapshotBounds) return;
    if (firstLayout && !restoreView) fitPoints(scopePoints());
    else paint();
  });
  resizeObserver.observe(canvas);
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
    fit: () => fitPoints(scopePoints()),
    dispose() {
      disposed = true;
      resizeObserver.disconnect();
      clearTimeout(timer);
      clearTimeout(gestureTimer);
      cancelAnimationFrame(animationFrame);
      cancelAnimationFrame(fitFrame);
      removeEventListener('message', message);
      frame?.remove();
    },
  };
}
