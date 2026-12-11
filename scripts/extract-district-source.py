"""Read untrusted PDF as data only; never execute its contents or store raw files in Git."""
from pathlib import Path
import subprocess,xml.etree.ElementTree as E,re,json,hashlib,argparse
parser=argparse.ArgumentParser(description='Extract reviewed row IDs and sentence fragments from the pinned Yunlin 115 PDF. Run with python3 -I; requires pdftotext.')
parser.add_argument('--source',type=Path,default=Path.home()/'.cache/taiwan-school-district-map/raw/yunlin-rules115/rules115.pdf')
parser.add_argument('--output-dir',type=Path,default=Path(__file__).resolve().parents[1]/'data/district-rules/yunlin-115')
parser.add_argument('--check',action='store_true')
args=parser.parse_args()
expected='2f509fed3ded76ffab91a8012a5c1c5bd04e2b5b2de917809499ff829ca1010a'
url='https://ws.ylc.edu.tw/001/Upload/944/relfile/44511/355382/cdf0739c-fc51-4dec-82ed-87dd9cea412c.pdf'
if not args.source.is_file():parser.exit(1,f'Missing {args.source}: download {url}\n')
if hashlib.sha256(args.source.read_bytes()).hexdigest()!=expected:parser.exit(1,f'SHA-256 mismatch: {args.source}\n')
x=E.fromstring(subprocess.run(['pdftotext','-bbox',str(args.source),'-'],capture_output=True,check=True).stdout)
ns={'h':'http://www.w3.org/1999/xhtml'}
pages=x.findall('.//h:page',ns)
rows=[]; current=None
for pn,page in enumerate(pages,1):
 words=[dict(x=float(w.get('xMin')),y=float(w.get('yMin')),text=w.text or '') for w in page.findall('h:word',ns)]
 tokens=sorted([w for w in words if w['x']<80 and re.fullmatch(r'[0-9-]+',w['text'])],key=lambda w:(w['y'],w['x']))
 starts=[];i=0
 while i<len(tokens):
  t=tokens[i];row=t['text'];y=t['y'];i+=1
  if row.endswith('-'):
   row+=tokens[i]['text'];i+=1
  ident=('J:' if pn<=6 else 'P:')+row
  starts.append((y,ident)); rows.append({'rowId':ident,'page':pn,'columns':{'district':[],'notes':[]}})
 for col,a,b in [('district',150,431),('notes',431,580)]:
  ws=sorted([w for w in words if a<=w['x']<b and not (pn in [1,7] and w['y']<90)],key=lambda w:(round(w['y']/3)*3,w['x']))
  for w in ws:
   preceding=[(yy,rid) for yy,rid in starts if yy<=w['y']+2]
   rid=preceding[-1][1] if preceding else (rows[-len(starts)-1]['rowId'] if len(rows)>len(starts) else None)
   if not rid:continue
   row=next(r for r in reversed(rows) if r['rowId']==rid)
   row['columns'][col].append((pn,w['text']))
fragments=[]
for row in rows:
 for col,items in row['columns'].items():
  # Bullet boundaries retain sentences without punctuation, and split at full stops / semicolons.
  acc='';page=None;seq=0
  for pn,txt in items+[(None,'')]:
   if '' in txt:
    if acc.strip():
     for part in re.split(r'(?<=[。；])',acc):
      if part.strip():
       seq+=1;fragments.append({'id':f"{row['rowId']}:{col}:{seq}",'rowId':row['rowId'],'page':page,'column':col,'sourceText':part.strip()})
    acc='';page=None;txt=txt.replace('','')
   if txt:
    page=page or pn;acc+=txt
out=args.output_dir
if not args.check:out.mkdir(parents=True,exist_ok=True)
for filename,value in [('row-ids.json',[r['rowId'] for r in rows]),('source-fragments.json',fragments)]:
 data=(json.dumps(value,ensure_ascii=False,indent=2)+'\n').encode('utf8')
 if args.check:
  if not (out/filename).is_file() or (out/filename).read_bytes()!=data:parser.exit(1,f'Inventory differs: {out/filename}\n')
 else:(out/filename).write_bytes(data)
 print(json.dumps({'file':filename,'sha256':hashlib.sha256(data).hexdigest(),'count':len(value)}))
