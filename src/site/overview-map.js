import { coverageLabels as labels } from './query-state.js';
const NS = 'http://www.w3.org/2000/svg';
function svgNode(tag, attrs = {}, text) {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  if (text) node.textContent = text;
  return node;
}
function polygons(geometry) { return geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates; }
function bounds(parts) {
  const points = parts.flat(2);
  return points.reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [Infinity, Infinity, -Infinity, -Infinity]);
}
function projection(box, frame) {
  const k = Math.cos(23.7 * Math.PI / 180);
  const width = Math.max((box[2] - box[0]) * k, 0.00001), height = Math.max(box[3] - box[1], 0.00001);
  const scale = Math.min(frame.w / width, frame.h / height);
  return ([x, y]) => [frame.x + (frame.w - width * scale) / 2 + (x - box[0]) * k * scale,
    frame.y + (frame.h - height * scale) / 2 + (box[3] - y) * scale];
}
function pathData(parts, project) {
  return parts.map(polygon => polygon.map(ring => 'M' + ring.map(point => project(point).map(n => n.toFixed(2)).join(',')).join('L') + 'Z').join('')).join('');
}
function anchor(parts, project) {
  // Place labels on the largest polygon, avoiding remote island components.
  let largest = parts[0][0], area = 0;
  for (const [ring] of parts) {
    const a = Math.abs(ring.reduce((sum, p, i) => { const q = ring[(i + 1) % ring.length]; return sum + p[0] * q[1] - q[0] * p[1]; }, 0));
    if (a > area) { area = a; largest = ring; }
  }
  const box = bounds([[largest]]);
  return project([(box[0] + box[2]) / 2, (box[1] + box[3]) / 2]);
}
/** SVG coverage map. Coordinates are display-only; all polygons and holes are preserved.
 * County/town activation is delegated to URL selection, with Enter/Space keyboard parity.
 */
export function overviewMap(coverage, counties, regions, params, update) {
  const svg = svgNode('svg', { viewBox: '0 0 640 780', role: 'group', 'aria-label': '收錄地圖', class: 'overview-map' });
  const county = params.get('county');
  const activeCounty = coverage.counties.find(c => c.code === county);
  const items = county ? regions.regions.filter(r => r.countyCode === county) : counties.counties;
  const records = county ? coverage.regions : coverage.counties;
  const shapes = items.map(item => ({ ...item, parts: polygons(item.geometry), record: records.find(r => r.code === item.code) }));
  // Main Taiwan and nearby islands share a scale. Remote components receive labeled insets;
  // this retains every source component without reducing Taiwan to a tiny mark.
  const remote = part => part[0].some(([x, y]) => x < 119.25 || x > 122.2 || y < 21.7 || y > 25.7);
  const insets = [];
  for (const shape of shapes) {
    const wholeInset = !county && ['09007', '09020'].includes(shape.code);
    shape.main = shape.parts.filter(p => !wholeInset && !remote(p));
    shape.remote = shape.parts.filter(p => wholeInset || remote(p));
    if (shape.remote.length) insets.push(shape);
  }
  const mainParts = shapes.flatMap(s => s.main);
  const allRemote = !mainParts.length || ['09007', '09020'].includes(county);
  if (allRemote) { for (const shape of shapes) shape.main = shape.parts; insets.length = 0; }
  const mainBox = county ? bounds(shapes.flatMap(s => s.main)) : [119.25, 21.7, 122.2, 25.7];
  const project = projection(mainBox, { x: insets.length ? 135 : 30, y: 35, w: insets.length ? 480 : 580, h: params.has('town') ? 390 : 700 });
  function draw(shape, parts, projectPart, inset = false) {
    if (!parts.length) return;
    const selected = shape.code === params.get(county ? 'town' : 'county');
    const status = shape.record?.status || 'uncollected';
    const group = svgNode('g', { role: 'button', tabindex: '0', 'aria-label': `${shape.name}${inset && shape.main.length ? '離島' : ''}，${labels[status]}`,
      'aria-pressed': String(selected), 'data-region-focus': 'map-' + shape.code + (inset ? '-inset' : ''),
      'data-region-code': shape.code, class: 'map-choice ' + status + (selected ? ' is-selected' : '') });
    const activate = () => update(county ? { town: shape.code } : { county: shape.code, town: null });
    group.onclick = activate;
    group.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activate(); } };
    group.append(svgNode('title', {}, `${shape.name} · ${labels[status]}`));
    group.append(svgNode('path', { d: pathData(parts, projectPart), 'fill-rule': 'evenodd', class: 'coverage-shape' }));
    // Collected towns remain visible within partially collected county outlines.
    if (!county && !inset) {
      for (const town of regions.regions.filter(r => r.countyCode === shape.code && coverage.regions.some(c => c.code === r.code && c.package))) {
        const visible = polygons(town.geometry).filter(p => !remote(p));
        group.append(svgNode('path', { d: pathData(visible, projectPart), 'fill-rule': 'evenodd', class: 'collected-town' }));
      }
    }
    if (!inset) {
      const [x, y] = anchor(parts, projectPart);
      group.append(svgNode('text', { x, y, 'text-anchor': 'middle', class: 'map-label' }, (selected ? '✓ ' : '') + shape.name));
    }
    svg.append(group);
  }
  for (const shape of shapes) draw(shape, shape.main, project);
  if (county) {
    const boundary = counties.counties.find(c => c.code === county);
    const parts = polygons(boundary.geometry).filter(p => allRemote || !remote(p));
    svg.append(svgNode('path', { d: pathData(parts, project), 'fill-rule': 'evenodd', class: 'selected-county', 'aria-hidden': 'true' }));
  }
  insets.forEach((shape, i) => {
    const frame = { x: 10, y: 30 + i * 155, w: 112, h: 140 };
    svg.append(svgNode('rect', { ...{ x: frame.x, y: frame.y, width: frame.w, height: frame.h }, rx: 6, class: 'map-inset' }));
    svg.append(svgNode('text', { x: frame.x + frame.w / 2, y: frame.y + 20, 'text-anchor': 'middle', class: 'inset-label' }, shape.name + (shape.main.length ? '離島' : '')));
    draw(shape, shape.remote, projection(bounds(shape.remote), { x: frame.x + 9, y: frame.y + 30, w: frame.w - 18, h: frame.h - 42 }), true);
  });
  svg.append(svgNode('text', { x: 20, y: 767, class: 'inset-label' }, activeCounty ? `${activeCounty.name} · 點選鄉鎮市區查看收錄資料` : '點選縣市查看鄉鎮市區 · 離島另框，比例不同'));
  return svg;
}
