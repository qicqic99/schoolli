"""Derive budget scaling counts from the pinned RIS 113 CSV; run with python3 -I."""
from pathlib import Path
import argparse
import csv
import json
import runpy

ROOT = Path(__file__).resolve().parents[1]
verified_file = runpy.run_path(str(ROOT/'scripts/extract-school-directory.py'))['verified_file']

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache-dir',type=Path,default=Path.home()/'.cache/taiwan-school-district-map/raw')
    parser.add_argument('--output',type=Path,default=ROOT/'data/road-counts/counts.json')
    parser.add_argument('--check',action='store_true')
    args=parser.parse_args()
    try:
        source=json.loads((ROOT/'data/road-counts/sources.json').read_text())
        file=verified_file(args.cache_dir,source)
        with file.open(encoding='utf-8-sig',newline='') as stream:
            rows=list(csv.DictReader(stream))
        data={'formatVersion':1,'source':source,'national':len(rows),'yunlin':sum(row['city']=='雲林縣' for row in rows)}
        content=(json.dumps(data,ensure_ascii=False,indent=2)+'\n').encode('utf8')
        if args.check:
            if not args.output.is_file() or args.output.read_bytes()!=content:
                raise ValueError(f'Road count snapshot differs: {args.output}')
        else:
            args.output.parent.mkdir(parents=True,exist_ok=True)
            args.output.write_bytes(content)
    except (ValueError,KeyError) as error:
        parser.exit(1,str(error)+'\n')
    print(json.dumps({'national':data['national'],'yunlin':data['yunlin']}))

if __name__=='__main__':
    main()
