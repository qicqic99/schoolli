"""115 年府授教國字第 1150651170C 號。--extract-pdf 需要 PyMuPDF 2.2。"""
import argparse
import csv
import gzip
import hashlib
import json
import re
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PDF = '796686478.pdf'
PDF_SHA = '4b852b12e1cb5944a1db51525d6f63d7c4993a3a918121b2f841240a663a6560'
TABLE_SHA = 'a99659ceea5eddf603ce0dc487d1c0938c4c85b43f1378bfeb3554b6419b1bee'
URL = 'https://serc.hcc.edu.tw/var/file/145/1145/img/' + PDF
BRANCH = {'莒光分部': '寶山國中', '山湖分校': '寶山國小', '竹林分校': '花園國小',
          '義興分校': '嘉興國小', '田埔分校': '秀巒國小'}
SHORT = {'自強高工附設國中': '自強國中', '六家高級中學附設國中': '六家高中國中部',
         '北平華德福實驗學校(國中)': '北平華德福實驗學校(國中部)',
         '北平華德福實驗學校(國小)': '北平華德福實驗學校(國小部)'}


def digest(content):
    return hashlib.sha256(content).hexdigest()


def extract_pdf(path):
    import pymupdf
    rows = []
    with pymupdf.open(path) as doc:
        for i, page in enumerate(doc, 1):
            # 右欄橫線劃分學校，避開反白底色和鄉鎮市合併儲存格。
            lines = sorted(d['rect'].y0 for d in page.get_drawings()
                           if d['rect'].width > 380 and d['rect'].height < 1)
            words = page.get_text('words')
            for top, bottom in zip(lines[1:], lines[2:]):
                def col(a, b):
                    return ''.join(w[4] for w in words if top < (w[1]+w[3])/2 < bottom and a <= w[0] < b)
                rows.append(f'{i}\t{col(80,159)}\t{col(159,600)}\n')
    return ''.join(rows).encode()


def fragments(text):
    # 原表有少數相鄰句沒有句點，另有句點落在括號內。
    cuts = [0]
    depth = 0
    for i, c in enumerate(text):
        depth += int(c in '（【') - int(c in '）】')
        tail = text[i+1:]
        if depth == 0 and tail and not tail.startswith(('。', '【')) and (
                c in '。】）' or c == '鄰' and tail.startswith(('大眉里7-8鄰', '鳳山村1鄰部份'))):
            cuts.append(i+1)
    return [text[a:b] for a, b in zip(cuts, cuts[1:] + [len(text)])]


def numbers(text):
    if not text:
        return []
    parts = text.replace('鄰', '').split('、')
    return [list(map(int, x.split('-'))) if '-' in x else int(x) for x in parts]


def address(row):
    return unicodedata.normalize('NFKC', ''.join(row[k] for k in ('street','locality','lane','alley','number')))


def build(args):
    data = args.data_root / 'district-rules/hsinchu-county-115'
    path = args.raw / PDF
    if digest(path.read_bytes()) != PDF_SHA:
        raise ValueError(URL)
    table = data / 'schools.tsv'
    content = extract_pdf(path) if args.extract_pdf else table.read_bytes()
    if digest(content) != TABLE_SHA:
        raise ValueError('請重新審查 PDF 各列')
    if not args.check:
        data.mkdir(exist_ok=True, parents=True)
        table.write_bytes(content)
    elif table.read_bytes() != content:
        raise ValueError(table)
    admin = json.loads(gzip.decompress((ROOT/'data/administration/input.json.gz').read_bytes()))
    regions = {r['name']: r['code'] for r in admin['regions'] if r['countyCode'] == '10004'}
    yangmei = next(r['code'] for r in admin['regions'] if r['name'] == '楊梅區')
    villages = {(v['regionCode'], v['name']): v['code'] for v in admin['villages']
                if v['countyCode'] == '10004' or (v['regionCode'] == yangmei and v['name'] == '上湖里')}
    moe = args.data_root / 'school-directory/moe-115/snapshot.json'
    snapshot = json.loads(moe.read_bytes())
    schools = {}
    for school in snapshot['schools']:
        if school['countyCode'] == '10004' and school['name'].startswith('縣立'):
            region = regions[school['address'][8:11]]
        elif school['code'] in ('034528', '034530') and school['level'] == 'junior':
            region = yangmei
        else:
            continue
        name = school['name'][2:]
        short = SHORT.get(name, name)
        schools[short] = dict(school, shortName=short, regionCode=region)

    def rows(code):
        return json.loads(gzip.decompress((args.data_root/'regions'/code/'input.json.gz').read_bytes()))

    hukou = rows(regions['湖口鄉'])
    # 方向分支只給未明列的道路，避免 unknown 遮住可判定的街、單雙號。
    other = sorted({address(r) for r in hukou['addresses'] if r['village'] == '仁勢村'
                    and r['street'] not in ('民權街', '民生街', '民族街')})
    xinzhuang = sorted({address(r) for r in rows(regions['新豐鄉'])['addresses']
                        if r['village'] == '崎頂村' and r['neighborhood'] == '20'
                        and re.match(r'^新庄子2[3-7](?:之|號)', address(r))})
    entries, inventory = [], []
    for i, line in enumerate(content.decode().splitlines(), 1):
        page, title, text = line.split('\t')
        page = int(page)
        owner = re.sub(r'\((?:總量管制|115學年度停招|114學年度起獨立設校)\)$', '', title)
        school = schools[BRANCH.get(owner, owner)]
        level = 'junior' if page <= 7 else 'primary'
        if level != school['level']:
            raise ValueError(owner)
        row = ('J:' if level == 'junior' else 'P:') + str(i)
        entry = dict(rowId=row, sourceRowId=title, schoolCode=school['code'], level=level,
                     regionCode=school['regionCode'], statements=[], notes=[], omitted=[])
        if owner in BRANCH:
            entry['branchName'] = owner
        entries.append(entry)

        def evidence(piece, column='district'):
            fid = f'{row}:{column}:{len(inventory)+1}'
            source = dict(sourceText=piece, page=page, filename=PDF)
            inventory.append(dict(id=fid, rowId=row, column=column, **source))
            return dict(fragmentIds=[fid], **source)

        def add(scope, targets=None, **extra):
            names = sorted(targets or [school['shortName']])
            label = '、'.join(names) + ('共同學區' if len(names) > 1 else '')
            if scope['kind'] == 'county':
                label += '大學區'
            if scope.get('regionCode') == yangmei:
                extra['crossCounty'] = dict(sourceText=piece)
                if len(names) > 1:
                    extra['unpaired'] = dict(page=7, reason='桃園市學校不在新竹縣公告表內')
            statements = entry['statements']
            statements.append(dict(id=f'{row}:{len(statements)+1}', scope=scope, **source,
                                   schools=[schools[n]['code'] for n in names], label=label,
                                   role='optional' if scope['kind'] == 'county' else 'primary', **extra))

        if title != owner:
            tags = ['總量管制'] if '總量管制' in title else ['過渡規定']
            entry['notes'].append(dict(**evidence(title, 'notes'), tags=tags))
        for piece in fragments(text):
            source = evidence(piece)
            if piece.startswith('★'):
                if '停招' in piece or '審定後生效' in piece:
                    tags = ['總量管制','年級限定','新生限定'] if '停招' in piece else ['有效期間','過渡規定']
                    entry['notes'].append(dict(**source, tags=tags))
                else:
                    if '大學區' not in piece:
                        raise ValueError(piece)
                    add(dict(kind='county', countyCode='10004'), noteTags=['有效期間'])
                continue
            if piece.endswith('各村。'):
                add(dict(kind='region', regionCode=regions[piece[:3]]))
                continue
            code = school['regionCode']
            body = piece.removesuffix('。').removeprefix('桃園市')
            if body[:3] in regions or body.startswith('楊梅區'):
                code = yangmei if body.startswith('楊梅區') else regions[body[:3]]
                body = body[3:]
            village, rest = body[:3], body[3:]
            if village == '南昌村':
                code = regions['橫山鄉']
            base = dict(regionCode=code, villageCode=villages[code,village], sourceName=village)

            def submit(ns=None, targets=None, exclude=None, **kw):
                scope = dict(kind='village', **base)
                if ns or exclude:
                    scope['kind'] = 'neighborhoods'
                    scope['exclude' if exclude else 'neighborhoods'] = exclude or ns
                add(scope, targets, **kw)

            def street_range(street):
                return {'kind':'range', 'street':street, 'from':0, 'to':999999}

            if village == '仁勢村' and level == 'junior':
                if owner == '湖口國中':
                    for street in ('民權街','民生街'):
                        submit(condition=street_range(street))
                submit(condition=dict(kind='parity', field='number', street='民族街',
                                      parity='even' if owner == '湖口國中' else 'odd'))
                submit(condition=dict(kind='unknown', text=piece),
                       necessaryCondition=dict(kind='addresses', addresses=other))
            elif village == '崎頂村':
                whole = [[1,14],[22,23]]
                if owner.startswith('新豐'):
                    submit(exclude=whole)
                else:
                    submit(whole)
                    submit([15], condition=dict(kind='addresses', addresses=['新庄子45號']))
                    submit([20], condition=dict(kind='addresses', addresses=sorted(
                        set(xinzhuang) | {f'新庄子{n}號' for n in range(23,28)})))
            elif '部份區域' in rest:
                both = ['華興國小','山崎國小']
                for street in ('三民二路','榮光一路'):
                    submit([1], both, condition=street_range(street))
                listed = [f'三民南路{n}號' for n in (110,142,226,228)] + ['三民南路236號臨']
                listed.extend(f'榮光路{n}號' for n in (545,593,605,613,617))
                submit([1], both, condition=dict(kind='addresses', addresses=listed))
            elif rest.startswith('（') and '屬' in rest:
                submit(exclude=numbers(rest[1:].split('屬')[0]))
            else:
                area, _, annotation = rest.partition('【')
                ns = numbers(area.removesuffix('。').replace('（全里）','').replace('(全里)',''))
                targets = [n for n in schools if n in annotation]
                if annotation and (len(targets) < 2 or owner not in targets):
                    raise ValueError(piece)
                if '其中' in annotation:
                    if village == '田新里':
                        submit([[1,9]] if owner == '新星國小' else [[12,15]])
                        submit([[10,11]], targets)
                    elif village == '東海里':
                        submit()
                        for n in (1,10):
                            submit([n],targets)
                    elif village == '下山村':
                        submit()
                        submit([[6,8]],targets)
                    else:
                        raise ValueError(piece)
                else:
                    submit(ns, targets)

    def output(name, obj):
        payload = (json.dumps(obj, ensure_ascii=False, indent=2)+'\n').encode()
        if args.check:
            if (data/name).read_bytes() != payload:
                raise ValueError(name)
        else:
            (data/name).write_bytes(payload)
        return dict(file=name, sha256=digest(payload))

    # 114 年預告的調整和 115 年正式表不同。保留兩版字句，舊版不參與現行分派。
    old = args.raw.parent / 'hsinchu-county-109378/source.csv'
    old_sha = 'fae713f36d3a7a8b93734cbb1dc02842fd7bd966339f5856f5e1b7fa20263db9'
    if digest(old.read_bytes()) != old_sha:
        raise ValueError(old)
    with old.open(encoding='cp950', newline='') as stream:
        history = [r for r in csv.reader(stream, strict=True) if r[0] in ('33', '34', '35')]
    output('historical-comparison.json', dict(
        academicYear=114, date='2025-12-31', downloadDate='2026-12-14',
        catalogUrl='https://data.gov.tw/dataset/109378',
        url='https://ws.hsinchu.gov.tw/001/Upload/1/opendata/8774/350/4e47a693-21da-4c61-b537-19e4b1c2617e.csv',
        sha256=old_sha, license='政府資料開放授權條款-第1版', rows=history,
        currentPage=11, currentRows=[e['rowId'] for e in entries if e['sourceRowId'].startswith(
            ('東興國小', '文興國小', '東海國小'))],
        reason='114表預告東海里1、10鄰將改文興單一，115正式表仍為東海、文興共同。隘口里2–15鄰則如期改文興單一。'))
    ids = [e['rowId'] for e in entries]
    if len(ids) != 124 or len({e['schoolCode'] for e in entries}) != 119:
        raise ValueError('學校列數與名錄不符')
    announcement = dict(id='hsinchu-county-115-20260202', authority='新竹縣政府', countyCode='10004',
                        academicYear=115, date='2026-02-02', originalDate='2026-02-02',
                        name='新竹縣115學年度各鄉鎮（市）國民中小學學區劃分表（府授教國字第1150651170C號）',
                        filename=PDF, url=URL, fileUrl=URL, license='縣府行政公告，未另列開放授權',
                        downloadDate='2026-12-14', sha256=PDF_SHA, pages=16, regions=list(regions.values()),
                        attachments=[], tableNotes=[
                            dict(page=page, sourceText=f'註1:各鄉鎮（市）國民{level}學所屬學區欄位之村（里）「如無標註鄰數」，代表該村（里）全部鄰{unit}皆屬於該校學區範圍。')
                            for page, level, unit in [(7,'中','別'), (16,'小','數')]])
    rules = dict(formatVersion=1, announcement=announcement, complete=True, transcribedRows=ids,
                 rowInventory=output('row-ids.json', ids), fragmentInventory=output('source-fragments.json', inventory),
                 schoolDirectory=dict(file='../../school-directory/moe-115/snapshot.json', sha256=digest(moe.read_bytes())),
                 directorySources=snapshot['sources']['directories'], directory=list(schools.values()),
                 villageSource=hukou['sources']['villages'],
                 villageNames=[dict(villageCode=v, regionCode=c, name=n) for (c,n),v in villages.items()],
                 nameMappings=[], entries=entries,
                 announcementGaps=json.loads((data/'announcement-gaps.json').read_bytes()))
    output('rules.json', rules)
    print(len(entries), '列', len(inventory), '片段', sum(len(e['statements']) for e in entries), '陳述')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--raw', type=Path, default=Path.home()/'.cache/taiwan-school-district-map/raw/hsinchu-county-junior')
    parser.add_argument('--data-root', type=Path, default=ROOT/'data')
    parser.add_argument('--check', action='store_true')
    parser.add_argument('--extract-pdf', action='store_true')
    build(parser.parse_args())
