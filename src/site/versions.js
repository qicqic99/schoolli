import { element } from './controls.js';
export function versions(data, summaries, showExpiration = true) {
  const node = element('div', '', { class: 'versions' });
  const year = academicYearAt(new Date());
  for (const { announcement: a } of summaries) {
    node.append(
      element(
        'p',
        `${a.academicYear} 學年度 · 學區公告 ${a.date} · 門牌資料 ${data.sources.addresses.date}`,
      ),
    );
    if (showExpiration && a.academicYear < year)
      node.append(element('p', '公告學年度已過期，請向主管機關確認最新公告'));
  }
  return node;
}

export function academicYearAt(date) {
  return date.getFullYear() - 1911 - (date.getMonth() < 7 ? 1 : 0);
}
