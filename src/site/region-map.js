import { campusLabel, campusStatusLabel, schoolCampuses } from './campuses.js';
import { registrations, parseFocus, neighborhoodRanges } from './region-keys.js';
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
      cells: (village.officialUnits || []).map(unit => {
        const { type, coordinates } = unit.geometry;
        const rings = type === 'Polygon' ? coordinates : coordinates.flat();
        return { unit, n: unit.numbers[0], path: polygonPath(rings), ring: rings.flat() };
      }),
    });
  }
  if (data.neighborhoodSource === 'official') {
    geometryCache.set(data, villages);
    return villages;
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
export function regionMap(data, rows, params, schools, selectedSchool, resultFor, update, schoolScope) {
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
  const source = data.sources.neighborhoods;
  const audit = +params.get('audit');
  if (source) levels.append(
    element('span', `官方里界 ${data.sources.villages.date}`, { class: 'official-boundary' }),
    element('span', `門牌登記 ${data.sources.addresses.date}`, { class: 'registered-point' }),
    element('span', `${source.agency}官方鄰界 ${source.date}`, { class: 'official-neighborhood' }),
  );
  else levels.append(
    element('span', '官方里界', { class: 'official-boundary' }),
    element('span', '門牌登記', { class: 'registered-point' }),
    element('span', '推估鄰界，非官方界線', { class: 'estimated-boundary' }),
  );
  const choices = element('div', '', { role: 'group', 'aria-label': '地圖點選候選' });
  choices.hidden = true;
  node.append(stage, choices, levels, status);
  const context = canvas.getContext('2d'),
    width = 900,
    height = 520;
  const layers = new Set(
    (params.get('layers') ?? defaultValue('layers')).split(','),
  );
  if (document.documentElement.hasAttribute('data-offline-map')) layers.delete('use');
  const mode = params.get('color') || 'primary';
  const selectedCampusId = params.get('campus') || 'main';
  const sameSchool = school => school.code === selectedSchool?.code && school.level === selectedSchool?.level;
  const schoolCampusesOnMap = schools.flatMap(school => schoolCampuses(school).map(campus => ({
    school, campus, selected: sameSchool(school) && campus.id === selectedCampusId,
    pending: campus.reviewStatus === 'pending',
    name: campus.id === 'main' ? school.shortName : campusLabel(campus) + ' · ' + school.shortName,
  })));
  const selectedPin = schoolCampusesOnMap.find(pin => pin.selected);
  const visibleTowns = new Set(schoolScope && !schoolScope.selected
    ? schoolScope.regions.map(region => region.code) : [data.region.code]);
  const schoolSites = schoolCampusesOnMap.filter(({ school, campus, selected }) =>
    campus.site && (visibleTowns.has(school.regionCode) || selected));
  if (schoolSites.some(({ campus, selected, pending }) => campus.id !== 'main' && !selected && !pending))
    levels.append(element('span', '分校校址（菱形）', { class: 'branch-school-pin' }));
  if (schoolSites.some(({ pending, selected }) => pending && !selected))
    levels.append(element('span', '校址位置待確認（三角形）', { class: 'pending-school-pin' }));
  if (selectedPin)
    levels.append(
      element('span', `選定學校校址 · ${campusLabel(selectedPin.campus)} · ${campusStatusLabel(selectedPin.campus)}`, {
        class: !selectedPin.campus.site ? '' : selectedPin.pending ? 'pending-school-pin' : 'selected-school-pin',
      }),
      element('span', '學區外（淡化）', { class: 'outside-district' }),
      element('span', source ? '選定外框由官方鄰界組成，學區界線未經官方公布' : '選定學區外框（非官方界線）', {
        class: 'selected-district-boundary',
      }),
    );
  const grouped = new Map();
  for (const row of rows) {
    if (!grouped.has(row.site)) grouped.set(row.site, []);
    grouped.get(row.site).push(row);
  }
  const active = new Set(), located = new Set();
  if (source && (audit || params.get('q') || params.has('site')))
    for (const [site, members] of grouped) {
      const row = members[0];
      active.add(row.villageCode + '/' + row.neighborhood);
      if (!selectedSchool && (!params.has('site') || params.get('site') === site))
        for (const key of row.registration.officialAtPoint || []) located.add(key);
    }
  const overlaps = source ? data.audit.overlaps : [];
  const overlapMembers = new Set(overlaps.flatMap(o => o.members));
  function visible(cell) {
    if (!cell.unit) return grouped.has(cell.site);
    const { villageCode: code, numbers } = cell.unit;
    if (located.has(code + ':' + numbers.join(','))) return true;
    if (params.has('v') && code !== params.get('v')) return false;
    if (params.has('n') && !numbers.includes(+params.get('n'))) return false;
    if (audit === 256) return numbers.some(n => overlapMembers.has(code + ':' + n));
    if (audit === 128) return numbers.some(n => !data.districts[code + '/' + n]);
    if (audit || params.get('q')) return numbers.some(n => active.has(code + '/' + n));
    return !selectedSchool || numbers.some(n =>
      membership(data.districts[code + '/' + n]?.[selectedSchool.level], selectedSchool.code));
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
    ...['scope', 'q', 'v', 'n', 'school', 'campus', 'audit', 'focus', 'site'].map((key) =>
      params.get(key),
    ),
  ]);
  let bounds,
    frame,
    timer,
    online = false,
    fitId = 0,
    synchronized = false,
    disposed = false,
    drag,
    gestureTimer,
    animationFrame,
    fitFrame,
    snapshotBounds,
    automaticFit = false,
    corrections = 0,
    originalFit,
    fittedExtent;
  let schoolHits = [];
  const pendingPinPath = new Path2D('M0 0 L-16 -30 Q-17 -34 -13 -34 H13 Q17 -34 16 -30 Z');
  const pinPath = new Path2D('M0 0 C-4 -6 -13 -12 -13 -20 A13 13 0 1 1 13 -20 C13 -12 4 -6 0 0 Z');
  const snapshot = document.createElement('canvas');
  snapshot.width = width;
  snapshot.height = height;
  const snapshotContext = snapshot.getContext('2d');
  const send = (type, payload = {}) =>
    frame?.contentWindow?.postMessage(
      { channel: 'wenhua-map', type, ...payload },
      '*',
    );
  function sendFit() {
    synchronized = false;
    frame.style.opacity = '0';
    canvas.style.pointerEvents = 'auto';
    status.textContent = '正在連線至 TGOS…';
    clearTimeout(timer);
    timer = setTimeout(offline, 20000);
    send('fit', { id: ++fitId, bounds });
  }
  function requestFit() {
    if (!online || fitFrame || disposed) return;
    fitFrame = requestAnimationFrame(() => {
      fitFrame = null;
      if (online && !disposed) sendFit();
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
    automaticFit = true;
    corrections = 0;
    originalFit = null;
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
    fittedExtent = [left, top, right, bottom];
    const x = (left + right) / 2,
      y = (top + bottom) / 2,
      padding = (selectedPin?.campus.site && layers.has('pins') ? 46 : 40) * screenUnit(),
      scale = Math.max(
        (right - left) /
          (width - 2 * Math.max(padding, width * 0.06)),
        (top - bottom) /
          (height - 2 * Math.max(padding, height * 0.06)),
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
      const focused = positions
        .filter((p) => {
          const [, code, n] = p.site.split('~');
          return code === v && neighborhoods.includes(n);
        })
        .map((p) => p.xy);
      if (source) for (const cell of paths(data).get(v).cells)
        if (cell.unit.numbers.some(n => neighborhoods.includes(String(n)))) focused.push(...cell.ring);
      return focused;
    }
    if (params.has('campus') && selectedPin?.campus.site && layers.has('pins'))
      return [[selectedPin.campus.site.x, selectedPin.campus.site.y]];
    const points = positions.map((p) => p.xy);
    if (source && audit === 256) return overlaps.flatMap(o => o.geometry.coordinates.flat());
    if (selectedSchool || source) {
      const extent = districtExtent();
      if (extent) points.push([extent[0], extent[1]], [extent[2], extent[3]]);
    }
    if (selectedPin?.campus.site)
      points.push([selectedPin.campus.site.x, selectedPin.campus.site.y]);
    return points;
  }
  function save() {
    previousView = { signature, bounds: [...bounds], automaticFit, fittedExtent };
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
  let selectedExtent;
  function districtExtent() {
    if (selectedExtent !== undefined) return selectedExtent;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const { cells } of paths(data).values()) {
      for (const cell of cells) {
        if (!visible(cell)) continue;
        for (const [x, y] of cell.ring) {
          minX = Math.min(minX, x);
          minY = Math.min(minY, y);
          maxX = Math.max(maxX, x);
          maxY = Math.max(maxY, y);
        }
      }
    }
    selectedExtent = minX === Infinity ? null : [minX, minY, maxX, maxY];
    return selectedExtent;
  }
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
        if (!visible(cell)) {
          if (outsideSites.has(cell.site) || (cell.unit && selectedSchool)) layer.outside.addPath(cell.path);
          continue;
        }
        const members = grouped.get(cell.site);
        let style;
        if (mode === 'nei')
          style = neighborhoodPalette[cell.n % neighborhoodPalette.length];
        else if (cell.unit) {
          const decisions = cell.unit.numbers.map(n => data.districts[village.code + '/' + n]?.[mode]);
          const first = decisions[0];
          const mixed = decisions.some(d => d?.kind !== first?.kind || d?.label !== first?.label);
          style = !decisions.some(Boolean) ? colors['panel'] : fill(
            mixed || first?.kind === 'byAddress'
              ? { kind: 'pending', schools: [...new Set(decisions.flatMap(d => d?.schools || []))] }
              : first);
        } else {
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
        if (cell.unit) layer.edges.addPath(cell.path);
        for (const edge of cell.registration?.edges || []) {
          layer.edges.moveTo(edge[1], edge[2]);
          layer.edges.lineTo(edge[3], edge[4]);
        }
        if (
          focus?.villageCode === village.code &&
          (cell.unit?.numbers || [cell.n]).some(n => focus.neighborhoods.includes(String(n)))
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
    const extent = districtExtent();
    const margin = scale * unit * 4;
    const complete = !extent || (extent[0] >= bounds[0] + margin &&
      extent[1] >= bounds[3] + margin && extent[2] <= bounds[2] - margin &&
      extent[3] <= bounds[1] - margin);
    borderView = { scale, unit, bounds: [...bounds], complete };
    maskContext.resetTransform();
    maskContext.clearRect(0, 0, width, height);
    maskContext.setTransform(context.getTransform());
    maskContext.fillStyle = colors['selected'];
    for (const layer of paintLayers()) {
      if (!layer.selected) continue;
      maskContext.save();
      if (!source) maskContext.clip(layer.outline, 'evenodd');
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
    const paintStart = performance.now();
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
        !source && (village.box[0] > bounds[2] ||
        village.box[2] < bounds[0] ||
        village.box[3] > bounds[1] ||
        village.box[1] < bounds[3])
      )
        continue;
      context.save();
      if (!source) context.clip(outline, 'evenodd');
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
        if (showNeighborhoods && (source || layer.selected || village.code === params.get('v'))) {
          context.lineWidth = scale * unit;
          context.strokeStyle = colors['muted'];
          if (!source) context.setLineDash([scale * unit * 5, scale * unit * 3]);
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
    if (audit === 256 && layers.has('area')) {
      context.strokeStyle = colors['audit'];
      context.lineWidth = 2 * scale * unit;
      for (const o of overlaps) {
        context.stroke(polygonPath(o.geometry.coordinates));
        // Many intersections are subpixel slivers. The ring locates, never enlarges the geometry.
        context.beginPath();
        context.arc(...o.geometry.coordinates[0][0], 7 * scale * unit, 0, Math.PI * 2);
        context.stroke();
      }
    }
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
    schoolHits = [];
    const pinLayout = selectedPinLayout();
    if (pinLayout) placed.push(pinLayout.pinBox, pinLayout.labelBox);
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
        return box;
      }
    }
    for (const { village } of paintLayers()) {
      const locations = source ? village.officialUnits.map(u => u.label.join('_')) : Object.values(village.labels);
      const middle = Math.floor(locations.length / 2);
      for (let i = 0; i < locations.length; i++) {
        const position = locations[(middle + i) % locations.length];
        if (label(village.name, position, 13, colors['plate-deep'], true)) break;
      }
    }
    if (showNeighborhoods && layers.has('area'))
      for (const layer of paintLayers()) {
        if (!selectedSchool && params.get('v') !== layer.village.code && !(source && (focus || audit))) continue;
        if (source) for (const u of layer.village.officialUnits)
          if (layer.neighborhoods.has(u.numbers[0]))
            label(neighborhoodRanges(u.numbers) + ' 鄰', u.label.join('_'), 11, colors['ink']);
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
      for (const pin of schoolSites) {
        const { school, campus, selected, pending } = pin;
        if (selected) continue;
        const [x, y] = screen([campus.site.x, campus.site.y]);
        context.fillStyle = schoolColor(school.code);
        context.strokeStyle = '#fff';
        context.lineWidth = 1.5;
        context.beginPath();
        const radius = (pending ? 7 : 4) * unit;
        schoolHits.push({ pin, x, y, radius });
        if (pending) {
          context.moveTo(x, y - radius);
          context.lineTo(x + radius * 0.866, y + radius / 2);
          context.lineTo(x - radius * 0.866, y + radius / 2);
          context.closePath();
        } else if (campus.id === 'main') context.arc(x, y, radius, 0, Math.PI * 2);
        else {
          context.moveTo(x, y - radius);
          context.lineTo(x + radius, y);
          context.lineTo(x, y + radius);
          context.lineTo(x - radius, y);
          context.closePath();
        }
        context.fill();
        context.stroke();
        if (!selectedSchool && showNeighborhoods) {
          context.textAlign = 'center';
          schoolHits.at(-1).labelBox = label(
            mapPinName(pin),
            `${campus.site.x}_${campus.site.y}`,
            11,
            colors['ink'],
            true,
          );
          context.textAlign = 'left';
        }
      }
      if (pinLayout) {
        schoolHits.push({ pin: selectedPin, ...pinLayout });
        drawSchoolPin(pinLayout);
      }
    }
    if (performance.getEntriesByName('region-map:paint', 'measure').length >= 64)
      performance.clearMeasures('region-map:paint');
    performance.measure('region-map:paint', { start: paintStart });
  }
  function selectedPinLayout() {
    if (!selectedPin?.campus.site || !layers.has('pins')) return;
    const [x, y] = screen([selectedPin.campus.site.x, selectedPin.campus.site.y]);
    const unit = screenUnit();
    const font = '700 14px "Noto Sans TC", system-ui, sans-serif';
    context.font = font;
    const name = mapPinName(selectedPin);
    const w = Math.min(context.measureText(name).width + 16, width / unit - 8);
    const left = x + (22 + w) * unit <= width ? 22 : -22 - w;
    // A long name can extend to both edges on mobile. Use the row below the
    // pin when neither side fits and keep the entire label inside the canvas.
    const below = x + left * unit < 0;
    const labelLeft = below ? Math.max(4, Math.min(x / unit - w / 2, width / unit - w - 4)) - x / unit : left;
    const top = below ? 8 : -35;
    return {
      x, y, unit, font, w, name, left: labelLeft, top,
      path: selectedPin.pending ? pendingPinPath : pinPath,
      pinBox: [x - 20 * unit, y - 42 * unit, x + 20 * unit, y + 5 * unit],
      labelBox: [x + labelLeft * unit, y + top * unit, x + (labelLeft + w) * unit, y + (top + 28) * unit],
    };
  }
  function pinFitsViewport() {
    const layout = selectedPinLayout();
    return !layout || [layout.pinBox, layout.labelBox].every(([l, t, r, b]) =>
      l >= 0 && t >= 0 && r <= width && b <= height);
  }
  function mapPinName(pin) {
    return pin.pending ? pin.name + ' · ' + campusStatusLabel(pin.campus) : pin.name;
  }
  function drawSchoolPin({ x, y, unit, font, w, name, left, top, path }) {
    context.save();
    context.translate(x, y);
    context.scale(unit, unit);
    context.strokeStyle = colors['selected'];
    context.lineWidth = 8;
    context.shadowColor = colors['muted'];
    context.shadowBlur = 6;
    context.shadowOffsetY = 2;
    context.stroke(path);
    context.shadowColor = 'transparent';
    context.fillStyle = colors['plate-deep'];
    context.fill(path);
    context.strokeStyle = '#fff';
    context.lineWidth = 2;
    context.stroke(path);
    context.stroke(new Path2D(selectedPin.pending ? 'M0 -28 V-18 M0 -14 V-12' :
        'M-8 -21 L0 -26 L8 -21 M-6 -21 V-14 H6 V-21 M-2 -14 V-19 H2 V-14 M-4 -20 V-18 M4 -20 V-18'));
    context.font = font;
    context.fillStyle = '#fff';
    context.fillRect(left, top, w, 28);
    context.strokeStyle = colors['line'];
    context.lineWidth = 1;
    context.strokeRect(left, top, w, 28);
    context.fillStyle = colors['ink'];
    context.fillText(name, left + 8, top + 20, w - 16);
    context.restore();
  }
  function pick(x, y) {
    if (snapshotBounds && !drag) finishGesture();
    choices.hidden = true;
    choices.replaceChildren();
    context.resetTransform();
    const hits = schoolHits.filter(hit => {
      const box = hit.labelBox;
      if (box && x >= box[0] && y >= box[1] && x <= box[2] && y <= box[3]) return true;
      if (!hit.pinBox) return Math.hypot(x - hit.x, y - hit.y) <= hit.radius + 2 * screenUnit();
      const px = (x - hit.x) / hit.unit, py = (y - hit.y) / hit.unit;
      context.lineWidth = 8;
      return context.isPointInPath(hit.path, px, py) || context.isPointInStroke(hit.path, px, py);
    });
    const candidates = hits.map(({ pin }) => ({
      name: mapPinName(pin),
      patch: { school: pin.school.code, campus: pin.campus.id === 'main' ? null : pin.campus.id,
        color: pin.school.level, site: null, addr: null, focus: null },
    }));
    const scale = (bounds[2] - bounds[0]) / width,
      [wx, wy] = world(x, y);
    if (
      (layers.has('dots') ||
        (layers.has('marks') && (+params.get('audit') || scale < 2))) &&
      (scale < 4 || positions.length <= 3000)
    ) {
      let point, nearestDistance = Infinity;
      for (const position of positions) {
        if (!layers.has('dots') && !position.members[0].registration.flags) continue;
        const dx = position.xy[0] - wx, dy = position.xy[1] - wy;
        const distance = dx * dx + dy * dy;
        if (distance < nearestDistance) {
          nearestDistance = distance;
          point = position;
        }
      }
      if (point && nearestDistance <= (9 * scale) ** 2) {
        candidates.push({ name: '門牌 · ' + point.members[0].address,
          patch: { site: point.site, addr: null, focus: null } });
      }
    }
    if (source && layers.has('area') && !candidates.length)
      for (const { village, cells } of paths(data).values())
        for (const cell of cells)
          if (visible(cell) && context.isPointInPath(cell.path, wx, wy, 'evenodd'))
            candidates.push({ name: village.name + neighborhoodRanges(cell.unit.numbers) + ' 鄰',
              patch: { site: null, addr: null, focus: village.code + ':' + cell.unit.numbers.join(',') } });
    if (candidates.length === 1) {
      update(candidates[0].patch);
      return;
    }
    if (candidates.length) {
      choices.append(element('span', source ? '請選擇地圖項目' : '請選擇學校或門牌'));
      for (const { name, patch } of candidates) {
        const button = element('button', name, { type: 'button' });
        button.onclick = () => {
          choices.hidden = true;
          update(patch);
        };
        choices.append(button);
      }
      choices.hidden = false;
      choices.querySelector('button').focus({ preventScroll: false });
      return;
    }
    context.resetTransform();
    if (!source && layers.has('area'))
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
    automaticFit = false;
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
  const controls = element('div', '', { class: 'map-view-controls', role: 'group', 'aria-label': '地圖縮放' });
  for (const [label, action] of [
    ['放大', () => zoom(1)],
    ['縮小', () => zoom(-1)],
    ['符合目前範圍', () => fitPoints(scopePoints())],
  ]) {
    const b = element('button', label, { type: 'button' });
    b.onclick = action;
    controls.append(b);
  }
  stage.before(controls);
  canvas.onpointerdown = (event) => {
    canvas.setPointerCapture(event.pointerId);
    beginGesture();
    drag = { x: event.clientX, y: event.clientY, bounds: [...bounds] };
  };
  canvas.onpointermove = (event) => {
    if (!drag) return;
    automaticFit = false;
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
    if (m.type === 'interact') automaticFit = false;
    if (m.type === 'failed') offline();
    if (m.type === 'ready') {
      online = true;
      sendFit();
    }
    if (
      (m.type === 'tiles' || (m.type === 'bounds' && synchronized)) &&
      online &&
      m.id === fitId &&
      !fitFrame &&
      Array.isArray(m.bounds) &&
      m.bounds.length === 4 &&
      m.bounds.every(Number.isFinite) &&
      m.bounds[2] > m.bounds[0] &&
      m.bounds[1] > m.bounds[3]
    ) {
      if (m.type === 'tiles' && automaticFit && selectedSchool && fittedExtent &&
          !params.has('site') && !params.has('focus')) {
        const wanted = bounds;
        bounds = m.bounds;
        const [left, top, right, bottom] = fittedExtent;
        const clippedScope = schoolScope && (left < bounds[0] || top > bounds[1] ||
          right > bounds[2] || bottom < bounds[3]);
        if (clippedScope || !pinFitsViewport()) {
          // The SDK rounded inward. Request the next wider scale, centred on
          // the intended district. Manual navigation always cancels this.
          originalFit ??= [...wanted];
          if (corrections === 2) {
            offline();
            status.textContent = 'TGOS 視窗無法完整顯示學區範圍，已顯示離線圖層。';
            bounds = originalFit;
            finishGesture();
            return;
          }
          corrections++;
          bounds = wanted.map((value, i) => value + (value - wanted[(i + 2) % 4]) / 2);
          sendFit();
          return;
        }
        bounds = wanted;
      }
      if (m.type === 'tiles') {
        clearTimeout(timer);
        synchronized = true;
        frame.style.opacity = '1';
        canvas.style.pointerEvents = 'none';
        status.textContent = 'TGOS 街道底圖 · TWD97 / TM2 121';
      }
      beginGesture();
      bounds = m.bounds;
      previewGesture();
      settleGesture();
    }
    if (m.type === 'pick' && synchronized && !fitFrame) {
      const [x, y] = screen([m.x, m.y]);
      pick(x, y);
    }
  }
  const restoreView = previousView?.signature === signature;
  if (restoreView) {
    automaticFit = previousView.automaticFit;
    bounds = previousView.bounds;
    fittedExtent = previousView.fittedExtent;
    paint();
  } else fitPoints(scopePoints());
  let observedWidth;
  const resizeObserver = new ResizeObserver(() => {
    const nextWidth = canvas.getBoundingClientRect().width;
    if (nextWidth === observedWidth) return;
    const firstLayout = observedWidth === undefined;
    observedWidth = nextWidth;
    if ((firstLayout && !restoreView) || (!firstLayout && automaticFit)) fitPoints(scopePoints());
    else if (snapshotBounds) return;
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
    frame.style.opacity = '0';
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
    focusSite: () => fitPoints([[selectedPin.campus.site.x, selectedPin.campus.site.y]]),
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
