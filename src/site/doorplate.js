import { element } from './controls.js';

/** Registered addresses supply a street; estimated areas supply only a boundary disclaimer. */
export function doorplate(neighborhood, street, label = '門牌登記') {
  const plate = element('div', '', {
    class: 'doorplate',
    role: 'group',
    'aria-label': label,
  });
  plate.append(
    element('div', neighborhood, { class: 'doorplate-neighborhood' }),
    element('h3', street),
  );
  return plate;
}
