"""Reproduce Taipei experiment. Run with the pinned environment's Python -I."""
from pathlib import Path
import argparse
import runpy
import subprocess
import sys

HERE = Path(__file__).resolve().parent
load_module = runpy.run_path(str(HERE.parent/'python-module.py'))['load_module']
sources_module = load_module('sources', HERE/'sources.py')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache-dir',type=Path,default=sources_module.RAW_CACHE)
    parser.add_argument('--work-dir',type=Path,default=sources_module.WORK_CACHE)
    parser.add_argument('--output-dir',type=Path,default=HERE.parents[1]/'experiments/results')
    args = parser.parse_args()
    import shapely
    if shapely.__version__ != '2.1.2' or shapely.geos_version_string != '3.13.1':
        raise ValueError('Requires Shapely 2.1.2 / GEOS 3.13.1')
    subprocess.run([sys.executable,'-I',str(HERE/'extract.py'),'--cache-dir',str(args.cache_dir),'--output-dir',str(args.work_dir)],check=True)
    for directory in sorted(args.work_dir.glob('6300*')):
        subprocess.run(['node',str(HERE/'estimate.cjs'),'--input',str(directory/'input.json.gz'),
                        '--output',str(directory/'metric-cells.json')],check=True,cwd=HERE.parents[1])
    subprocess.run([sys.executable,'-I',str(HERE/'report.py'),'--cache-dir',str(args.cache_dir),
                    '--work-dir',str(args.work_dir),'--output-dir',str(args.output_dir)],check=True)

if __name__ == '__main__': main()
