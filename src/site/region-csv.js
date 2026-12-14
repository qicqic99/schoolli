import { element } from './controls.js';
import { districtKinds as kinds } from './district-style.js';
import { ledgerResult, conditions, sources } from './district-text.js';
const levels = [['primary', '國小'], ['junior', '國中']];
export function downloadCSV(data, summaries, rows, index, filename) {
  const header = [
    '區域代碼',
    '公告版本',
    '里',
    '鄰',
    '國小學區',
    '國小學區類型',
    '國小條件',
    '國小公告原文',
    '國小來源參照',
    '國中學區',
    '國中學區類型',
    '國中條件',
    '國中公告原文',
    '國中來源參照',
    '整鄰門牌筆數',
    '屬於',
    '待核對',
    '門牌位置數',
    data.neighborhoodSource === 'official' ? '官方鄰界' : '推估色塊',
  ];
  const lines = [header];
  for (const row of rows) {
    const cells = [
      row.regionCode,
      summaries
        .map(
          ({ announcement: a }) => `${a.id} ${a.academicYearUnlabelled ? '未標示學年度' : a.academicYear + '學年度'} ${a.date}`,
        )
        .join('｜'),
      row.villageName,
      row.neighborhood,
    ];
    for (const [level] of levels) {
      const result = ledgerResult(data, index, row, level),
        refs = sources(result);
      cells.push(
        result?.label || '公告未載明',
        result?.announcementGap ? '公告未載明' : kinds[result?.kind] || '公告未載明',
        conditions(result),
        refs.map((s) => s.sourceText).join('｜'),
        refs
          .map((s) => `${s.announcementId} 第${s.page}頁 ${s.rowId}`)
          .join('｜'),
      );
    }
    cells.push(
      row.records.total,
      row.records.belonging ?? '',
      row.records.pending ?? '',
      row.positions,
      row.painted ? '有' : '無',
    );
    lines.push(cells);
  }
  const escape = (value) =>
    /[",\r\n]/.test(String(value))
      ? '"' + String(value).replaceAll('"', '""') + '"'
      : String(value);
  const blob = new Blob(
    [
      '\ufeff' +
        lines.map((line) => line.map(escape).join(',')).join('\r\n') +
        '\r\n',
    ],
    { type: 'text/csv;charset=utf-8' },
  );
  const url = URL.createObjectURL(blob),
    link = element('a', '', {
      href: url,
      download: filename,
    });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function csvFilename(data, summaries, school, params, schoolScope) {
  const year = summaries[0]?.announcement.academicYear || '';
  const scope =
    school?.shortName || (data.region.name.endsWith('市') ? '全市' : '全區');
  const village = params.get('v')
    ? '_' + data.villages[params.get('v')].name
    : '';
  const territory = schoolScope && !schoolScope.selected ? data.region.countyName + '全部學區' : data.region.name;
  return `${territory}${year}學年度學區里鄰_${scope}${village}.csv`;
}

