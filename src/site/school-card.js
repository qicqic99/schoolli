import { element, regionButton as button } from './controls.js';
import { doorplate } from './doorplate.js';
import { versions } from './versions.js';
const number = value => value.toLocaleString('zh-TW');
export function schoolCard({ data, summaries, school, district, optionalSchools, params, update, fit }) {
    const card = element('section', '', {
      role: 'region',
      'aria-label': '學校卡',
    });
    card.append(element('h3', school.shortName));
    if (school.site?.address && school.site.villageName)
      card.append(
        doorplate(
          `${school.site.villageName}第 ${school.site.neighborhood} 鄰`,
          school.site.address,
        ),
      );
    card.append(element('p', school.address));
    if (school.siteStatus?.status === 'unmatched')
      card.append(
        element('p', `校址未對應：${school.siteStatus.reason || ''}`),
      );
    else if (!school.site)
      card.append(element('p', `校址位於${school.regionName}（尚未收錄）`));
    else
      for (const site of school.site.registrations || [school.site])
        card.append(
          element(
            'p',
            `門牌登記：${site.villageName}第 ${site.neighborhood} 鄰`,
          ),
        );
    if (school.branchNames?.length)
      card.append(element('p', `分校：${school.branchNames.join('、')}`));
    const notesSection = element('div');
    const notes = summaries
      .flatMap((summary) => summary.schoolNotes || [])
      .filter(
        (note) =>
          note.schoolCode === school.code && note.level === school.level,
      );
    for (const note of notes)
      notesSection.append(
        element('p', `${note.tags.join('、')} · ${note.sourceText}`),
      );
    for (const s of optionalSchools.values())
      if (s.schoolCode === school.code && s.level === school.level)
        card.append(element('p', `全縣可自由轉入 · ${s.sourceText}`));
    for (const item of district?.unmappedLocalities || [])
      card.append(element('p', `對不到村里的範圍：${item.sourceText}`));
    card.append(versions(data, summaries));
    const completeness = district?.completeness || school.completeness;
    card.append(
      element('p', completeness.label + (completeness.reasons.length ? '：' + completeness.reasons.join('、') : '')),
    );
    const counts = (district?.rows || []).reduce(
      (sum, row) => ({
        belonging: sum.belonging + row.records.belonging,
        pending: sum.pending + row.records.pending,
      }),
      { belonging: 0, pending: 0 },
    );
    card.append(
      element(
        'p',
        `屬於 ${number(counts.belonging)} 筆 · 待核對 ${number(counts.pending)} 筆`,
      ),
    );
    const coverageGroups = new Map();
    for (const row of district?.rows || []) {
      const key = `${row.regionCode}/${row.villageCode}`;
      if (!coverageGroups.has(key)) coverageGroups.set(key, []);
      coverageGroups.get(key).push(row);
    }
    card.append(
      element(
        'p',
        `學區村里數 ${coverageGroups.size} · 學區鄰數 ${district?.rows.length || 0}`,
      ),
    );
    for (const group of coverageGroups.values()) {
      const row = group[0];
      if (row.regionCode !== data.region.code) continue;
      const numbers = group
        .map((item) => item.neighborhood)
        .sort((a, b) => a - b);
      card.append(
        button(`${row.villageName} · ${neighborhoodRanges(numbers)} 鄰`, () =>
          update({
            site: null,
            addr: null,
            focus: `${row.villageCode}:${numbers.join(',')}`,
          }),
        ),
      );
    }
    card.append(notesSection);
    for (const row of district?.rows || []) {
      const coverage = element(
        'p',
        `${row.villageName}第 ${row.neighborhood} 鄰 · ${row.result.label} · 屬於 ${row.records.belonging} · 待核對 ${row.records.pending} `,
      );
      coverage.append(coverageLink(data, row, school, update));
      card.append(coverage);
    }
    card.append(
      button('查看學區地圖範圍', () => {
        if (
          ['v', 'n', 'q', 'audit', 'site', 'addr', 'focus'].some((key) =>
            params.has(key),
          )
        )
          update({
            v: null,
            n: null,
            q: null,
            audit: null,
            site: null,
            addr: null,
            focus: null,
          });
        else fit();
      }),
    );
  return card;
}
export function coverageLink(data, row, school, update) {
  if (row.regionCode !== data.region.code)
    return element('a', '到該區地圖', {
      href: `#/r/${row.regionCode}?school=${school.code}`,
      title: `${row.villageName}第 ${row.neighborhood} 鄰`,
    });
  return button(`${row.villageName}第 ${row.neighborhood} 鄰`, () =>
    update({
      site: null,
      addr: null,
      focus: `${row.villageCode}:${row.neighborhood}`,
    }),
  );
}
function neighborhoodRanges(numbers) {
  const result = [];
  for (let i = 0; i < numbers.length; i++) {
    let end = i;
    while (end + 1 < numbers.length && numbers[end + 1] === numbers[end] + 1)
      end++;
    result.push(end > i ? `${numbers[i]}–${numbers[end]}` : String(numbers[i]));
    i = end;
  }
  return result.join('、');
}
