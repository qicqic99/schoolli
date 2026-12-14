import { element } from './controls.js';
export function versions(data, summaries, showExpiration = true) {
  const node = element('div', '', { class: 'versions' });
  if (data.sources.neighborhoods) {
    const { agency, date } = data.sources.neighborhoods;
    node.append(element('p', `${agency}官方鄰界 ${date} · 官方里界 ${data.sources.villages.date}。版本不同，鄰別調整可能造成差異。`));
  }
  const year = academicYearAt(new Date());
  for (const { announcement: a } of summaries) {
    node.append(
      element(
        'p',
        `${academicYearLabel(a)} · 學區公告 ${a.date} · 門牌資料 ${data.sources.addresses.date}`,
      ),
    );
    if (showExpiration && a.academicYear < year)
      node.append(element('p', '公告學年度已過期，請向主管機關確認最新公告'));
  }
  return node;
}

// Some counties publish their tables without naming an academic year.
export function academicYearLabel(announcement) {
  return announcement.academicYearUnlabelled ? '現行公告（未標示學年度）' : `${announcement.academicYear} 學年度`;
}

export function academicYearAt(date) {
  return date.getFullYear() - 1911 - (date.getMonth() < 7 ? 1 : 0);
}
