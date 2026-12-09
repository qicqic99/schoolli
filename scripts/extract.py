from pathlib import Path
from zipfile import ZipFile
from struct import unpack_from
from xml.etree import ElementTree as E
from collections import Counter
import argparse,json
def save(name,obj): (Path('data')/(name+'.json')).write_text(json.dumps(obj,ensure_ascii=False,separators=(',',':')),encoding='utf8')
parser=argparse.ArgumentParser(description='Extract the Douliu reference inputs from the county workbook and national village boundary ZIP.')
parser.add_argument('workbook',type=Path)
parser.add_argument('boundaries',type=Path)
args=parser.parse_args()
with ZipFile(args.boundaries) as z:
    f='VILLAGE_NLSC_1151126';db=z.read(f+'.dbf');shp=z.read(f+'.shp');shx=z.read(f+'.shx')
    n,h,size=unpack_from('<IHH',db,4);fields={};k=1
    for j in range(32,h-1,32):
        w=db[j+16];fields[db[j:j+11].split(b'\0')[0].decode()]=slice(k,k+w);k+=w
    villages={}
    for i in range(n):
        rec=db[h+i*size:h+(i+1)*size]
        if rec[fields['TOWNCODE']].strip()!=b'10009010':continue
        name=rec[fields['VILLNAME']].decode().strip();pos=unpack_from('>i',shx,100+8*i)[0]*2+8
        parts,c=unpack_from('<ii',shp,pos+36); starts=list(unpack_from('<'+'i'*parts,shp,pos+44))+[c]; pts=[unpack_from('<dd',shp,pos+44+parts*4+16*j) for j in range(c)]
        villages[name]=[pts[a:b] for a,b in zip(starts,starts[1:])]
    save('villages',villages)
ns='{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
with ZipFile(args.workbook) as z:
    ss=[''.join(t.text or '' for t in el.iter(ns+'t')) for el in E.fromstring(z.read('xl/sharedStrings.xml'))]
    raw=[]
    for _,row in E.iterparse(z.open('xl/worksheets/sheet1.xml'),events=('end',)):
        if row.tag!=ns+'row':continue
        values=['']*11
        for cell in row.findall(ns+'c'):
            col=ord(cell.attrib['r'][0])-65
            if col>=11:continue
            val=cell.findtext(ns+'v','');values[col]=ss[int(val)] if cell.get('t')=='s' and val else val
        if values[1]=='1000901':raw.append(values)
        row.clear()
    save('addresses',raw)
    assert len(raw)==56579
    print('source names',sorted(Counter(r[2] for r in raw)));print('geometry names',sorted(villages));print('sample',raw[:2]);print('parts',[(n,len(g)) for n,g in villages.items() if len(g)>1])

