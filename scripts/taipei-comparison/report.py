"""Compare unchanged 50m estimates with pinned Taipei official polygons.

Produces deterministically sorted JSON and Markdown; raw inputs and generated
metric cells stay in the external cache. No official geometry repair is allowed.
"""
from pathlib import Path
from collections import Counter, defaultdict
import argparse
import hashlib
import json
import re
from shapely.geometry import shape, Polygon, MultiPolygon
from shapely import union_all
import shapely
import importlib.util

HERE = Path(__file__).resolve().parent

def module(name):
    spec = importlib.util.spec_from_file_location(name,HERE/(name+'.py'))
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result

s, metrics, geometry = module('sources'), module('metrics'), module('geometry')


def numbers(text):
    """Parse the official decimal list/range syntax, rejecting unknown text."""
    if not re.fullmatch(r'\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*',text):
        raise ValueError(f'unrecognized neighbourhood list: {text!r}')
    result = set()
    for part in text.split(','):
        ends = [int(n) for n in part.split('-')]
        if min(ends)<=0 or ends[-1]<ends[0]:
            raise ValueError(f'invalid neighbourhood range: {text}')
        result.update(range(ends[0],ends[-1]+1))
    return sorted(result)


def official_units(files, sources, village_rows):
    raw = list(s.shp_records(files['neighborhoods'],'G97_A_CALIN_P'))
    by_code = defaultdict(list)
    for index,row,rings in raw:
        by_code[row['LIE_CODE']].append((index,row,rings))
    nlsc = defaultdict(dict)
    for row in village_rows:
        nlsc[(row['TOWNNAME'],row['VILLNAME'])][row['VILLCODE']] = row
    exceptions = defaultdict(list)
    crosswalk, records, raw_keys = [], [], defaultdict(list)
    for code,rows in sorted(by_code.items()):
        # Codes establish identity; names verify its NLSC correspondence.
        names = Counter(r['LIE_NAME'] for _,r,_ in rows)
        district_names = {r['SECT_NAME'] for _,r,_ in rows if r['SECT_NAME']}
        village_name = names.most_common(1)[0][0]
        candidates = {target:row for district_name in sorted(district_names)
                      for target,row in nlsc[(district_name,village_name)].items()}
        if len(district_names)!=1 or len(candidates)!=1:
            category = 'crosswalkAmbiguous' if len(candidates)>1 or len(district_names)>1 else 'crosswalkUnmatched'
            for index,row,_ in rows:
                exceptions[category].append({'sourceRow':index,**row,
                    'candidateVillageCodes':sorted(candidates), 'action':'excluded from comparison'})
            continue
        district_name = next(iter(district_names))
        canonical = next(iter(candidates.values()))
        # Independently verify the documented 10-digit vs 11-digit code layout.
        # NLSC has an extra district trailing zero before village suffix.
        expected_code = code[:3]+'00'+code[3:5]+'0'+code[7:]
        if canonical['VILLCODE'] != expected_code:
            for index,row,_ in rows:
                exceptions['crosswalkUnmatched'].append({'sourceRow':index,**row,
                    'candidateVillageCodes':[canonical['VILLCODE']], 'expectedVillageCode':expected_code,
                    'action':'excluded from comparison: code/name disagreement'})
            continue
        target = canonical['VILLCODE']
        crosswalk.append({'officialVillageCode':code,'villageCode':target,
            'districtCode':canonical['TOWNCODE'],'districtName':district_name,'villageName':village_name,
            'checkedRecords':len(rows)})
        for index,row,rings in rows:
            if row['SECT_CODE'] != code[:7]:
                raise ValueError(f'SHP row {index}: SECT_CODE / LIE_CODE district mismatch')
            context = {'sourceRow':index,**row,'villageCode':target}
            if not row['SECT_NAME']:
                exceptions['blankDistrictName'].append({**context,'resolvedDistrictName':district_name})
            if row['LIE_NAME'] != village_name:
                exceptions['villageNameMismatch'].append({**context,'resolvedVillageName':village_name})
            match = re.fullmatch(r'.+里([0-9,-]+)鄰',row['SDFNAME'])
            if match is None:
                raise ValueError(f'SHP row {index}: unrecognized SDFNAME {row["SDFNAME"]!r}')
            members = numbers(match[1])
            if len(members)>1:
                exceptions['combinedNeighborhoodRow'].append({**context,'neighborhoods':members})
            if members != numbers(row['LI_NO']):
                exceptions['liNoNameMismatch'].append({**context,'resolvedNeighborhoods':members})
            geom = shape(s.geometry(rings))
            if not geom.is_valid:
                raise ValueError(f'SHP row {index}: invalid official geometry: {shapely.is_valid_reason(geom)}')
            records.append({'id':str(index),'officialKey':code+'/'+row['LI_NO'],'members':[f'{target}:{n}' for n in members], 'geometry':geom})
            raw_keys[(code,row['LI_NO'])].append(context)
    for (code,number),rows in sorted(raw_keys.items()):
        if len(rows)>1:
            exceptions['repeatedOfficialKey'].append({'officialVillageCode':code,'liNo':number,
                'records':len(rows),'sourceRows':[r['sourceRow'] for r in rows],
                'sdfKeys':sorted({r['SDFKEY'] for r in rows})})
        if len({r['SDFKEY'] for r in rows})>1:
            exceptions['multipleSdfKeys'].append({'officialVillageCode':code,'liNo':number,'records':rows})
    units = metrics.merge_units(records)
    contexts = {str(index): row for index,row,_ in raw}
    for unit in units:
        keys = {(contexts[i]['LIE_CODE'],contexts[i]['LI_NO']) for i in unit['sourceIds']}
        if len(keys)>1:
            exceptions['intersectingNeighborhoodLists'].append({'unit':unit['id'],
                'officialKeys':[list(k) for k in sorted(keys)],'sourceRows':unit['sourceIds']})
    district_by_village = {r['villageCode']:r['districtCode'] for r in crosswalk}
    for unit in units:
        unit['districtCode'] = district_by_village[unit['members'][0].split(':')[0]]
    return units,crosswalk,dict(exceptions),{'records':len(raw),'rawKeys':len(raw_keys),
        'expandedNeighborhoods':len({m for u in units for m in u['members']}),'units':len(units)}


def estimates(work):
    estimated, masks, metadata, address_keys, seeds, stats = {}, {}, {}, set(), set(), []
    invalid_cells, cell_differences, neighborhood_differences = [], [], []
    cell_count = 0
    for file in sorted(work.glob('6300*/metric-cells.json')):
        data = json.loads(file.read_text())
        stats.append({'region':data['region'],'stats':data['stats'],
                      'metricCellsSha256':hashlib.sha256(file.read_bytes()).hexdigest()})
        for group in data['groups']:
            village = group['code']
            mask = MultiPolygon([Polygon(p[0],p[1:]) for p in group['polygons']])
            if not mask.is_valid:
                raise ValueError(f'{village}: invalid builder village mask')
            masks[village] = mask
            metadata[village] = {'name':group['name'],'districtCode':data['region']['code'],
                                 'districtName':data['region']['name']}
            cells, raw_cells = defaultdict(list), defaultdict(list)
            for point in group['registrations']:
                key = f'{village}:{point["neighborhood"]}'
                address_keys.add(key)
                if 'cell' not in point:
                    continue
                seeds.add(key)
                compact = point['cell']
                polygon = Polygon([(point['x']+compact[i]/100,point['y']+compact[i+1]/100)
                                   for i in range(0,len(compact),2)])
                cell_count += 1
                if not polygon.is_valid:
                    invalid_cells.append({'district': data['region'], 'villageCode': village,
                        'village': group['name'], 'point': point,
                        'reason': shapely.is_valid_reason(polygon), 'polygonArea': polygon.area})
                clipped, normalized = geometry.clip_and_normalize(polygon, mask)
                cell_differences.append(abs(normalized.area-clipped.area))
                raw_cells[key].append(clipped)
                cells[key].append(normalized)
            for key,polygons in sorted(cells.items()):
                estimated[key] = union_all(polygons)
                raw = union_all(raw_cells[key])
                normalized = estimated[key]
                neighborhood_differences.append({'key':key, 'rawArea':raw.area, 'normalizedArea':normalized.area,
                    'absoluteAreaChange':abs(normalized.area-raw.area)})
    if len(stats)!=12:
        raise ValueError('Expected exactly 12 generated Taipei districts')
    def area_summary(values):
        return {'geometryCount':len(values),'changedAreaCount':sum(v != 0 for v in values),
                'totalAbsoluteAreaChange':sum(values),'maxAbsoluteAreaChange':max(values,default=0)}
    precision = {'policy':geometry.POLICY,'gridMeters':geometry.GRID_METERS,
        'stage':'per-cell after original village clip, before per-neighborhood union; coordinator authorized 2026-12-11',
        'rawCellCount':cell_count,'invalidRawCells':invalid_cells,
        'cells':area_summary(cell_differences),
        'neighborhoods':area_summary([r['absoluteAreaChange'] for r in neighborhood_differences]),
        'neighborhoodChanges':neighborhood_differences}
    return estimated,masks,metadata,address_keys,seeds,stats,precision


def annotate(result, units, address_keys, seeds):
    inventory = metrics.seed_inventory(units,address_keys,seeds)
    eligible = set(inventory['eligibleUnits'])
    result['iouDistribution'] = metrics.distribution([r['iou'] for r in result['units'] if r['id'] in eligible])
    for row in result['units']:
        row['includedInIouDistribution'] = row['id'] in eligible and row['iou'] is not None
    result['seedInventory'] = inventory
    return result


def run(cache,work,output):
    sources,files = s.verified_sources(cache)
    village_rows = [row for _,row,_ in s.shp_records(files['villages'],sources['villages']['version']) if row['COUNTYCODE']=='63000']
    units,crosswalk,exceptions,official_counts = official_units(files,sources,village_rows)
    print('Official units verified',official_counts,flush=True)
    estimated,masks,metadata,address_keys,seeds,builds,precision = estimates(work)
    print('Estimated geometries assembled',len(estimated),flush=True)
    shared = {r['villageCode'] for r in crosswalk} & {key.split(':')[0] for key in address_keys}
    mask = union_all([masks[v] for v in sorted(shared)])
    included_units = [u for u in units if u['members'][0].split(':')[0] in shared]
    district_masks = {code:union_all([masks[v] for v in sorted(shared) if metadata[v]['districtCode']==code])
                      for code in sorted({v['districtCode'] for v in metadata.values()})}
    overall = annotate(metrics.compare(included_units,estimated,mask,district_masks=district_masks),
                       included_units,address_keys,seeds)
    print('Overall and geographic district metrics complete',flush=True)
    district_results = overall.pop('districts')
    district_partition = overall.pop('districtPartition')
    districts = []
    unit_districts = {u['id']:u['districtCode'] for u in units}
    for district,result in sorted(district_results.items()):
        villages = {v for v in shared if metadata[v]['districtCode']==district}
        local_units = [u for u in units if u['districtCode']==district]
        result['units'] = [r for r in overall['units'] if unit_districts[r['id']]==district]
        result = annotate(result,local_units,{k for k in address_keys if k.split(':')[0] in villages},
                          {k for k in seeds if k.split(':')[0] in villages})
        result.pop('units')
        districts.append({'code':district,'name':next(v['districtName'] for v in metadata.values() if v['districtCode']==district),**result})
    district_partition['previousDefinition'] = {
        'description':'official units belonging to district intersect its NLSC masks',
        'measuredGapAreaM2':832301.652766943,
        'previousReportSha256':'a43d057b73646551da1ab06a29eaecc4e2f002213e32eacab95561610b5f75ee'}
    district_partition['estimatedOutsideDomainCitywideMinusDistrictSumM2'] = (
        overall['estimatedOutsideDomainArea']-sum(d['estimatedOutsideDomainArea'] for d in districts))
    extraction = json.loads((work/'extraction.json').read_text())
    for exclusion in extraction['excludedRecords']:
        row = exclusion['record']
        village = next(v for v,m in metadata.items() if m['districtCode']==row['鄉鎮市區代碼'] and m['name']==row['村里'])
        exclusion.update({'villageCode':village,**metadata[village]})
    exceptions['excludedAddressRecord'] = extraction['excludedRecords']
    for key in ['liNoNameMismatch','crosswalkUnmatched','crosswalkAmbiguous']:
        exceptions.setdefault(key,[])
    top = sorted(overall['units'],key=lambda r:(-r['symmetricDifferenceArea'],r['id']))[:20]
    for row in overall['units']:
        if row['iou'] is not None and not -1e-10<=row['iou']<=1+1e-10:
            raise ValueError(f'IoU outside [0,1]: {row}')
    for result in [overall,*districts]:
        residual = result['domainArea']-sum(result[k] for k in ['agreementArea','wrongArea','uncoveredArea'])
        if abs(residual)>1e-5:
            raise ValueError(f'area partition residual {residual}')
    report = {'formatVersion':1,'sources':sources,'tools':{'shapely':shapely.__version__,'geos':shapely.geos_version_string},
        'method':{'builder':'ticket 01 compute; canonical content order','crs':'EPSG:3826','radiusMeters':50,
            'diskSides':40,'cellQuantizationMeters':.01,'quartiles':'nearest-rank',
            'geometryRepair':'only authorized set_precision valid_output, after clip before union','precisionPolicy':geometry.POLICY,'ratesDenominator':'D area'},
        'officialCounts':official_counts,'sharedVillageCount':len(shared),'builds':builds,
        'extraction':extraction,'crosswalk':crosswalk,'exceptions':exceptions,'precision':precision,
        'overall':overall,'districts':districts,'districtPartition':district_partition,
        'districtOverlayDiagnostic':json.loads((HERE/'district-partition-diagnostic.json').read_text()),'top20SymmetricDifference':top}
    output.mkdir(parents=True,exist_ok=True)
    (output/'taipei-official-comparison.json').write_text(json.dumps(report,ensure_ascii=False,sort_keys=True,indent=2,allow_nan=False)+'\n')
    write_markdown(report,output/'taipei-official-comparison.md')


def write_markdown(report,file):
    def area(value): return '—' if value is None else f'{value:,.6f}'
    def rate(value): return '—' if value is None else f'{value*100:.4f}%'
    def literal(value): return '、'.join(str(v) for v in value) or '—'
    overall, precision = report['overall'], report['precision']
    lines = ['# 臺北官方鄰界對照實驗', '',
        '以第 01 票的共用建置計算器，在 12 行政區分別推估 50 公尺泰森鄰界，與官方鄰界比較。臺北不建網站資料包。此處量測「差異」，並非認定哪一份資料有誤；臺北是密集都市，結果不能直接套用到鄉村。', '',
        f"全市一致率 **{rate(overall['agreementRate'])}**、錯鄰率 **{rate(overall['wrongRate'])}**、未覆蓋率 **{rate(overall['uncoveredRate'])}**。", '',
        '## 來源與可重現方式', '',
        '| 來源 | 資料日期／版本 | 下載日 | 快取檔名 | SHA-256 |', '|---|---|---|---|---|']
    labels = {'addresses':'臺北市門牌','neighborhoods':'臺北市官方鄰界','villages':'國土測繪中心村里界'}
    for key,source in report['sources'].items():
        lines.append(f"| [{labels[key]}]({source['catalogUrl']}) | {source['date']}／{source['version']} | {source['downloadDate']} | `{source['cacheDirectory']}/{source['filename']}` | `{source['sha256']}` |")
    lines += ['', '直接下載網址及 SHA 驗證清單見 [sources.json](../../scripts/taipei-comparison/sources.json)。原始檔放在 `~/.cache/taiwan-school-district-map/raw/<cacheDirectory>/<filename>`，不進 Git。下載內容只當資料，以 Python isolated mode 讀取，ZIP 成員不解壓到工作樹、不執行。', '',
        '門牌日期是 data.gov.tw 的詮釋資料更新日（2026-12-02），內容未另載生效日；官方鄰界日期是 ZIP 內檔案時間（2026-09-21），村里界是 VILLAGE_NLSC_1151126（與第 01 票相同）。三份來源日期不同，期間的鄰別調整也會被算成差異，不能全數歸因於推估。', '',
        '安裝本專案 Node 鎖版套件與既有 GeoJSON 的鎖版 Shapely 環境後執行（Python 3.10.12、Shapely 2.1.2／GEOS 3.13.1、Node 24.14.0）：', '', '```sh', 'npm ci',
        '.build/geojson-venv/bin/python -I -m unittest discover -s test/taipei-comparison -v',
        '.build/geojson-venv/bin/python -I scripts/taipei-comparison/run.py', '```', '',
        '若共用既有環境，以上 Python 改為該鎖版環境的絕對路徑。`run.py` 先驗 SHA、擷取，再呼叫未改動的 `validateFields`／`validateGeometry`／`compute`，最後產生本 Markdown 與相鄰 JSON。可用 `--cache-dir`、`--work-dir`、`--output-dir` 指定位置，位置不寫入報告。一般專案建置／測試不讀臺北來源；專用完整實驗需快取的官方檔。', '',
        '12 份正規化 gzip 合計 '+f"{sum(r['bytes'] for r in report['extraction']['normalizedInputs']):,}"+' bytes，全部保存在 repo 外的 `~/.cache/taiwan-school-district-map/taipei-comparison/`，不提交大型輸入或 metric cells。逐區 SHA、位元組數與建置統計在相鄰 JSON；固定 gzip mtime 0、空 filename、level 9，固定來源與排序可重建相同報告。', '',
        '## 比對定義', '',
        '- 官方先以 `LIE_CODE`＋`LI_NO` 合併多筆部件，再按 SDFNAME 的範圍／清單展開鄰；有交集的鄰清單遞移合併成一個比對單位。對應推估為該單位全部登記鄰的聯集。名稱只用於核對，不作比對鍵。',
        '- D = 兩邊都有資料的村里遮罩內之官方鄰聯集，扣除被至少兩個官方比對單位或至少兩個不同推估鄰覆蓋的區域。不同推估鄰以完整村里代碼＋鄰識別；三重覆蓋只扣一份區域面積。同一官方合併單位內的重複部件不算多重覆蓋。',
        '- 一致面積為 D 內官方單位與其對應推估聯集的交集總和；錯鄰面積為 D 內有推估的面積減一致面積；未覆蓋面積為 D 減推估覆蓋。三率都除以 D 面積，因此相加為 1。全部面積在 EPSG:3826，以平方公尺計。',
        '- IoU 的官方與對應推估均先裁到 D。只有至少一個鄰有可用種子的單位進分布；部分缺種子的合併單位仍納入，缺種子逐鄰列出。四分位數採最近秩法 `ceil(p*n)`，零分母／空分布用 JSON null、表中「—」。',
        '- 全市只計算一次一致與覆蓋幾何；分區裁切已分類的全市圖形，避免換序套疊重算分類。各區採「全市 D ∩ 各區 NLSC 里界」，不限制官方片段原 SECT_CODE，讓 12 區的 D 分割全市 D。界線附近的異區官方片段及推估照常計入，並另列官方 SECT_CODE 屬其他區的片段在一致、錯鄰及未覆蓋的面積。D 外推估依各區地理遮罩分列。IoU 仍先裁到全市 D，再按官方比對單位所屬行政區分組。',
        '- 曾考慮「該區官方單位聯集 ∩ 該區 NLSC 里界」：同來源的先前實測會少分配 832,301.652767 m²。因官方鄰界與 NLSC 里界版本的區界不同，2026-12-11 協調代理決定採全市 D 的地理分割，保留異區官方片段的差異讓讀者檢查。',
        '- D 外推估是推估聯集減 D，包含被移除的多重覆蓋區及不在官方鄰聯集內的範圍。前三類缺資料計數可重疊，例如有門牌但沒有種子的鄰，也可能沒有官方鄰。', '',
        '## 全市面積與 IoU', '',
        '| 項目 | 平方公尺 |', '|---|---:|']
    for label,key in [('扣除前範圍','candidateDomainArea'),('實際從範圍扣除的多重覆蓋','removedMultiCoverageArea'),('D','domainArea'),('一致','agreementArea'),('錯鄰','wrongArea'),('未覆蓋','uncoveredArea'),('D 外推估','estimatedOutsideDomainArea'),('官方多重覆蓋（全圖）','officialMultiCoverageArea'),('推估異鄰多重覆蓋（全圖）','estimatedMultiCoverageArea'),('兩類多重覆蓋聯集（全圖）','multiCoverageArea')]:
        lines.append(f'| {label} | {area(overall[key])} |')
    lines += ['', '| 分布 | 有效單位 | 最小 | Q1 | 中位 | Q3 | 最大 |', '|---|---:|---:|---:|---:|---:|---:|']
    def distribution_row(label,dist):
        return f"| {label} | {dist['count']} | "+' | '.join(rate(dist[k]) for k in ['min','q1','median','q3','max'])+' |'
    lines.append(distribution_row('全市 IoU',overall['iouDistribution']))
    inv = overall['seedInventory']
    lines += ['', '| 缺資料類型 | 鄰數／單位數 |', '|---|---:|']
    for label,key in [('官方有、無門牌（鄰）','officialWithoutAddresses'),('有門牌、無可用種子（鄰）','addressesWithoutSeeds'),('有門牌、官方沒有（鄰）','addressesWithoutOfficial'),('官方鄰缺種子合計（鄰）','missingSeedNeighbors'),('部分缺種子合併單位','partiallySeededUnits')]:
        lines.append(f'| {label} | {len(inv[key])} |')
    lines += ['', '逐鄰代碼與單位清單在相鄰 JSON 的 `overall.seedInventory`；不因無種子而縮小 D，無推估的區域仍計入未覆蓋。', '',
        '## 各行政區', '', '| 行政區 | D m² | 一致率 | 錯鄰率 | 未覆蓋率 | D 外推估 m² |', '|---|---:|---:|---:|---:|---:|']
    for r in report['districts']:
        lines.append(f"| {r['name']} | {area(r['domainArea'])} | {rate(r['agreementRate'])} | {rate(r['wrongRate'])} | {rate(r['uncoveredRate'])} | {area(r['estimatedOutsideDomainArea'])} |")
    partition = report['districtPartition']
    lines += ['', f"分區加總檢查：D、一致、錯鄰、未覆蓋各面積與全市的絕對容差 **{partition['absoluteToleranceM2']} m²**。實際「各區加總−全市」依序為 "+'、'.join(f"{partition['sumMinusCitywideM2'][k]:.12f}" for k in ['domainArea','agreementArea','wrongArea','uncoveredArea'])+' m²。此容差只用於浮點套疊量測核對，不改座標、不裁掉細片。', '',
        '| 行政區 | 異區官方片段 m² | 其中一致 m² | 其中錯鄰 m² | 其中未覆蓋 m² |', '|---|---:|---:|---:|---:|']
    for r in report['districts']:
        f=r['foreignOfficialFragments']
        lines.append(f"| {r['name']} | "+' | '.join(area(f[k]) for k in ['domainArea','agreementArea','wrongArea','uncoveredArea'])+' |')
    lines += ['', '異區官方片段表示此處官方 SECT_CODE 與 NLSC 地理分區不一致；它量測來源邊界版本的差異，並不判定哪一邊正確。D 外推估另以全圖及各區遮罩獨立量測；「全市−各區加總」的有號浮點面積量測殘差為 '+area(partition['estimatedOutsideDomainCitywideMinusDistrictSumM2'])+' m²。這項非 D 核銷差額單列，保留原始量測值。']
    lines += ['', '固定分區套疊順序的理由：曾將每個 D 片段先裁至各區，再與推估重算交集；GEOS 3.13.1 的兩次實測得到一致面積加總比全市少 306.227948 m²、錯鄰多 306.236283 m²，超出 0.01 m²，因此拒絕交付。現在先分類全市圖形再分區，不提高容差、不修圖；原始診斷列於 JSON 的 `districtOverlayDiagnostic`。']
    lines += ['', '| 行政區 | 官方多重覆蓋 m² | 推估多重覆蓋 m² | 聯集 m² | 實扣 m² |', '|---|---:|---:|---:|---:|']
    for r in report['districts']:
        lines.append(f"| {r['name']} | "+' | '.join(area(r[k]) for k in ['officialMultiCoverageArea','estimatedMultiCoverageArea','multiCoverageArea','removedMultiCoverageArea'])+' |')
    lines += ['', '| IoU | 有效單位 | 最小 | Q1 | 中位 | Q3 | 最大 |', '|---|---:|---:|---:|---:|---:|---:|']
    for r in report['districts']: lines.append(distribution_row(r['name'],r['iouDistribution']))
    lines += ['', '| 行政區 | 官方有無門牌鄰 | 門牌有無種子鄰 | 門牌有官方無鄰 | 缺種子鄰 | 部分缺種子單位 |', '|---|---:|---:|---:|---:|---:|']
    for r in report['districts']:
        lines.append(f"| {r['name']} | "+' | '.join(str(len(r['seedInventory'][k])) for k in ['officialWithoutAddresses','addressesWithoutSeeds','addressesWithoutOfficial','missingSeedNeighbors','partiallySeededUnits'])+' |')
    lines += ['', '## 非重疊面積最大的 20 個單位', '', '兩邊先裁到 D，再量官方與對應推估的對稱差。此表包含無種子單位，其 IoU 不納入分布。', '', '| 區／里 | 比對鍵（NLSC 里碼:鄰） | 對稱差 m² | IoU | 納入分布 |', '|---|---|---:|---:|---|']
    crosswalk = {r['villageCode']:r for r in report['crosswalk']}
    for row in report['top20SymmetricDifference']:
        loc = crosswalk[row['id'].split(':')[0]]
        lines.append(f"| {loc['districtName']}／{loc['villageName']} | `{row['id']}` | {area(row['symmetricDifferenceArea'])} | {rate(row['iou'])} | {'是' if row['includedInIouDistribution'] else '否'} |")
    lines += ['', '## 例外表', '', '| 類型 | 筆數（計數單位） | 處理方式 |', '|---|---:|---|']
    exception_labels = {
        'repeatedOfficialKey':('同官方鍵多筆', '組', '同 LIE_CODE＋LI_NO 幾何合併'),
        'multipleSdfKeys':('同官方鍵多個 SDFKEY','組','依里碼＋鄰鍵合併，不信任 SDFKEY'),
        'combinedNeighborhoodRow':('合併多鄰多邊形','筆','解析名稱清單，推估鄰聯集比較'),
        'liNoNameMismatch':('LI_NO 與名稱鄰清單不一致','筆','按名稱解析，列出差異'),
        'intersectingNeighborhoodLists':('鄰清單交集遞移合併','組','同一推估鄰只引用一次'),
        'villageNameMismatch':('同代碼里名不一致','筆','以代碼及同碼其他紀錄核對'),
        'blankDistrictName':('區名空白','筆','同里碼其他紀錄補區名'),
        'crosswalkUnmatched':('無法對到 NLSC 村里','筆','保留來源列與候選代碼，排除比對'),
        'crosswalkAmbiguous':('NLSC 對應不唯一','筆','保留來源列與候選代碼，排除比對'),
        'excludedAddressRecord':('鄰別空白，無法推估','筆','只允許已批准且完整內容相符的排除列；其他無效鄰停止')}
    for key,(label,unit,action) in exception_labels.items():
        lines.append(f"| {label} | {len(report['exceptions'].get(key,[]))} {unit} | {action} |")
    lines += ['', f"原始圖形 {report['officialCounts']['records']}、原始鍵 {report['officialCounts']['rawKeys']}、展開鄰 {report['officialCounts']['expandedNeighborhoods']}、最終比對單位 {report['officialCounts']['units']}，共有 {report['sharedVillageCount']} 個共享村里。", '',
        '例外完整原欄位在相鄰 JSON；以下列出每類相關代碼，讓名稱與處理可逐筆追查。', '']
    for key,(label,_,_) in exception_labels.items():
        rows = report['exceptions'].get(key,[])
        if not rows: continue
        lines += ['### '+label, '', '| 來源／代碼 | 明細 |', '|---|---|']
        for row in rows:
            if key=='repeatedOfficialKey':
                code = row['officialVillageCode']+' / '+row['liNo']
                detail = f"{row['records']} 筆；SDFKEY {literal(row['sdfKeys'])}；SHP 列 {literal(row['sourceRows'])}"
            elif key=='multipleSdfKeys':
                code = row['officialVillageCode']+' / '+row['liNo']
                detail = '；'.join(f"列 {r['sourceRow']}：{r['SDFKEY']} ({r['SDFNAME']})" for r in row['records'])
            elif key=='intersectingNeighborhoodLists':
                code = row['unit']; detail = '官方鍵 '+literal(['/'.join(k) for k in row['officialKeys']])
            elif key=='excludedAddressRecord':
                r = row['record'];code=f"CSV {row['sourceRow']}；{row['districtCode']}／{row['villageCode']}"
                detail=f"{row['districtName']}{r['村里']}{r['街路段']}{r['地區']}{r['巷']}{r['弄']}{r['號']}；鄰空白；({r['橫座標']}, {r['縱座標']})"
            elif key in ['crosswalkUnmatched','crosswalkAmbiguous']:
                code=f"SHP {row['sourceRow']}；{row['LIE_CODE']}／{row['LI_NO']}"
                detail=f"{row['SECT_NAME']} {row['LIE_NAME']}；候選 {literal(row['candidateVillageCodes'])}；排除比對"
            else:
                code=f"SHP {row['sourceRow']}；{row['LIE_CODE']}／{row['LI_NO']}"
                detail=f"{row['SECT_NAME']} {row['LIE_NAME']} {row['SDFNAME']}；NLSC {row['villageCode']}"
                if 'resolvedDistrictName' in row: detail+='；補為 '+row['resolvedDistrictName']
                if 'resolvedVillageName' in row: detail+='；依代碼核對為 '+row['resolvedVillageName']
            lines.append(f'| `{code}` | {detail} |')
        lines.append('')
    lines += ['## 精度政策與原始無效 cell 證據', '',
        '`metric-grid-1e-6-v1` 只允許 GEOS `set_precision(geom, grid_size=0.000001, mode="valid_output")`。本實驗依 2026-12-11 協調代理明確授權，在每 cell 裁至原里界後、同鄰聯集之前統一套用；此執行階段與既有斗六匯出「同鄰聯集後正規化」不同，報告明列，未變更斗六流程。原始 builder 輸出、種子、里界與官方鄰界完全不改。WKB 重讀只清除精度模型，避免後續官方套疊被格網隱性量化。沒有 buffer、make_valid、簡化、補洞。', '',
        f"原始 cell {precision['rawCellCount']:,} 個，其中無效 {len(precision['invalidRawCells'])} 個。GEOS 與原里界的交集均成功且有效，再進行已批准正規化。", '',
        '| 量測層級 | 面積有變動數（精確浮點不等） | 絕對面積改變總和 m² | 最大 m² |', '|---|---:|---:|---:|']
    for key,label in [('cells','裁後 cell'),('neighborhoods','同鄰聯集')]:
        r=precision[key];lines.append(f"| {label} | {r['changedAreaCount']} | {area(r['totalAbsoluteAreaChange'])} | {area(r['maxAbsoluteAreaChange'])} |")
    lines += ['', '此表是面積數值之絕對改變，不是對稱差面積，也不代表所有邊界移動皆小於 1 微米。相鄰 JSON 保存逐鄰 raw／normalized 面積；原始與正規化幾何可由固定來源重算。', '']
    for row in precision['invalidRawCells']:
        point=row['point']
        lines += [f"- {row['district']['name']} {row['village']} `{row['villageCode']}` 第 {point['neighborhood']} 鄰；種子 `({point['x']}, {point['y']})`；`{row['reason']}`。原偏移整數公分陣列 `{point['cell']}`。"]
    lines += ['', '小型證據固定保存於 [invalid-raw-cell.json](../../test/taipei-comparison/invalid-raw-cell.json)，無效 cell 亦保存在相鄰報告 JSON；原自交點在里界外，沒有對此 cell 個別套用修補。', '',
        '## 官方里碼對照表', '', '程式逐筆核對同碼的行政區與里名，對到國土測繪中心唯一村里碼；名稱異寫與空白已列例外。', '', '| 官方 LIE_CODE | NLSC VILLCODE | 行政區 | 里 | 核對 SHP 筆數 |', '|---|---|---|---|---:|']
    for r in report['crosswalk']:
        lines.append(f"| `{r['officialVillageCode']}` | `{r['villageCode']}` | {r['districtName']} | {r['villageName']} | {r['checkedRecords']} |")
    file.write_text('\n'.join(lines)+'\n',encoding='utf8')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache-dir',type=Path,default=s.RAW_CACHE)
    parser.add_argument('--work-dir',type=Path,default=s.WORK_CACHE)
    parser.add_argument('--output-dir',type=Path,default=HERE.parents[1]/'experiments/results')
    args = parser.parse_args()
    run(args.cache_dir,args.work_dir,args.output_dir)
