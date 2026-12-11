import { regionKeys, auditFlags } from './query-state.js';
import { parseFocus } from './region-keys.js';
const defaults = {
  lens: 'school', color: 'primary', layers: 'area,dots,marks,pins,use',
  ledger: 'primary', audit: '0', status: 'all', sort: 'code', list: 'towns',
};
export function readRoute() {
  const raw = location.hash.slice(1) || '/';
  const separator = raw.indexOf('?');
  const path = separator < 0 ? raw : raw.slice(0, separator);
  const params = new URLSearchParams(separator < 0 ? '' : raw.slice(separator + 1));
  return { path, params };
}
export function routeURL({ path, params }) {
  const allowed = path.startsWith('/r/') ? regionKeys : path === '/search' ? ['q'] : ['status', 'sort', 'county', 'town', 'list'];
  const out = new URLSearchParams();
  for (const key of allowed) {
    const value = params.get(key);
    if (value !== null && (value !== defaults[key] || (key === 'color' && params.has('school'))) && (value || key === 'layers')) out.set(key, value);
  }
  return '#' + path + (out.size ? '?' + out.toString() : '');
}
export function defaultValue(key) { return defaults[key] || ''; }
export function invalidRegionSelection(data, params) {
  const values = { lens: ['school', 'address', 'area', 'audit'], color: ['primary', 'junior', 'nei'], ledger: ['primary', 'junior'], audit: ['0', ...auditFlags.map(([flag]) => String(flag))] };
  for (const [key, choices] of Object.entries(values)) if (params.has(key) && !choices.includes(params.get(key))) return true;
  if (params.has('layers') && params.get('layers') && !params.get('layers').split(',').every(key => defaults.layers.split(',').includes(key))) return true;
  const village = params.get('v');
  const neighborhood = params.get('n');
  const contains = (code, number) => Object.hasOwn(data.villages, code) && data.villages[code].neighborhoods.some(n => String(n.number) === number);
  if (village && !Object.hasOwn(data.villages, village)) return true;
  if (neighborhood && !contains(village, neighborhood)) return true;
  const site = params.get('site');
  const address = params.get('addr');
  if (site) {
    const position = site.split('~')[0];
    const registration = data.positions[position]?.registrations[site];
    if (!registration || (address && !Object.hasOwn(registration.addresses, `${site}~${address}`))) return true;
  } else if (address) return true;
  if (params.has('focus')) {
    const focus = parseFocus(params.get('focus'));
    if (!focus || !focus.neighborhoods.every(n => contains(focus.villageCode, n))) return true;
  }
  return false;
}

// Selection changes add a visit; presentation-only changes replace the current visit.
export function updateRoute(patch, onChange) {
  const route = readRoute();
  if (route.path.startsWith('/r/') && ['v', 'n', 'q', 'school', 'audit'].some(key => Object.hasOwn(patch, key))) {
    for (const key of ['site', 'addr', 'focus']) route.params.delete(key);
  }
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) route.params.delete(key); else route.params.set(key, value);
  }
  const replaceKeys = new Set(['color', 'layers', 'ledger', 'audit', 'status', 'sort', 'list']);
  const url = routeURL(route);
  if (url === location.hash) return;
  const replace = Object.keys(patch).every(key => replaceKeys.has(key));
  history[replace ? 'replaceState' : 'pushState'](null, '', url);
  onChange();
}
