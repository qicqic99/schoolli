#!/usr/bin/env python3
"""Independent GEOS 1 µm reference, from source cityData; never imports production code.

Approved order: cell.intersection(original displayed village mask), union within key,
then one shapely.set_precision(grid_size=1e-6, mode='valid_output') per key.
Raw→normalized changes are inventoried, not treated as topology-preservation failures.
Normalized→serialized GeoJSON validation is deliberately not implemented here.
"""
import argparse
from collections import Counter, defaultdict
import hashlib
import json
import math
from pathlib import Path
import platform
from runtime import memory_measurement
import sqlite3
import time
import sys

# CLI data and diagnostics have a fixed encoding, independent of host locale.
for stream in (sys.stdin, sys.stdout, sys.stderr):
    if hasattr(stream, 'reconfigure'):
        stream.reconfigure(encoding='utf-8')
import shapely
import numpy as np
from shapely.geometry import Polygon
from shapely.validation import explain_validity
import pyproj

GRID_M = 1e-6
PINNED = {'python': '3.10.12', 'numpy': '2.2.6', 'shapely': '2.1.2', 'geos': '3.13.1', 'pyproj': '3.7.1', 'proj': '9.5.1', 'epsg': 'v11.022', 'proj_data': '1.20'}

def digest_bytes(value):
    return hashlib.sha256(value).hexdigest()

def sha(path):
    return digest_bytes(path.read_bytes())

def json_text(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, sort_keys=True, separators=(',', ':'))

def polygon_parts(geometry):
    if geometry.is_empty:
        return []
    if geometry.geom_type == 'Polygon':
        assert geometry.area > 0, 'Unexpected nonpositive Polygon'
        return [geometry]
    if geometry.geom_type in ('MultiPolygon', 'GeometryCollection'):
        return [part for child in geometry.geoms for part in polygon_parts(child)]
    return []

def geometry_stats(geometry):
    parts = polygon_parts(geometry)
    inventory = [
        {'part_index': index, 'area_m2': part.area, 'perimeter_m': part.length,
         'hole_count': len(part.interiors),
         'hole_areas_m2': [Polygon(ring).area for ring in part.interiors]}
        for index, part in enumerate(parts)
    ]
    return {
        'geometry_type': geometry.geom_type, 'is_empty': geometry.is_empty,
        'is_valid': bool(geometry.is_valid), 'area_m2': geometry.area,
        'perimeter_m': geometry.length, 'parts': len(parts),
        'holes': sum(len(part.interiors) for part in parts),
        'part_inventory': inventory,
    }

def coverage_values(mask, geometries):
    # All inputs here have precision model 0.0. Their actual coordinates are unchanged.
    assert shapely.get_precision(mask) == 0
    assert all(shapely.get_precision(g) == 0 for g in geometries)
    covered = shapely.union_all(geometries)
    assert covered.is_valid, explain_validity(covered)
    total_area = sum(g.area for g in geometries)
    inside = covered.intersection(mask).area
    leave_blank = mask.difference(covered).area
    outside = covered.difference(mask).area
    return {
        'mask_area_m2': mask.area,
        'sum_neighborhood_area_m2': total_area,
        'coverage_area_including_outside_m2': covered.area,
        'coverage_inside_mask_area_m2': inside,
        'leave_blank_area_m2': leave_blank,
        'outside_original_mask_area_m2': outside,
        'coverage_partition_residual_m2': covered.area - inside - outside,
        'mask_partition_residual_m2': mask.area - inside - leave_blank,
        'multiplicity_excess_area_m2': total_area - covered.area,
        'covered_geometry_valid': bool(covered.is_valid),
    }

def translated_exactly(geometry, origin):
    # Sterbenz lemma: subtraction of same-sign binary floats within a factor of
    # two is exact. This is a measurement-frame change, not grid snapping.
    origin = np.asarray(origin, dtype=np.float64)
    positions = shapely.get_coordinates(geometry)
    ensure(bool(np.all(origin > 0)), 'Nonpositive diagnostic origin')
    ensure(bool(np.all((positions >= origin / 2) & (positions <= origin * 2))), 'Sterbenz range not satisfied')
    return shapely.transform(geometry, lambda values: values - origin)

def local_difference_values(raw, norm, mask):
    origin = shapely.get_coordinates(mask)[0]
    r, n, m = (translated_exactly(geometry, origin) for geometry in [raw, norm, mask])
    loss, gain = r.difference(n).area, n.difference(r).area
    symdiff = r.symmetric_difference(n).area
    return {
        'origin_epsg3826': [float(v) for v in origin],
        'input_translation_exact_by_sterbenz': True,
        'raw_minus_normalized_area_m2': loss,
        'normalized_minus_raw_area_m2': gain,
        'symmetric_difference_area_m2': symdiff,
        'signed_area_change_m2': n.area - r.area,
        'area_balance_residual_m2': (n.area - r.area) - (gain - loss),
        'symmetric_difference_partition_residual_m2': symdiff - (loss + gain),
        'normalized_outside_original_mask_area_m2': n.difference(m).area,
    }

def coverage_stats(mask, geometries):
    world = coverage_values(mask, geometries)
    origin = shapely.get_coordinates(mask)[0]
    local_mask = translated_exactly(mask, origin)
    local_geometries = [translated_exactly(g, origin) for g in geometries]
    local = coverage_values(local_mask, local_geometries)
    world['exact_local_translation_diagnostics'] = {
        'origin_epsg3826': [float(v) for v in origin],
        'input_translation_exact_by_sterbenz': True,
        **local,
    }
    return world

def add_metric_totals(rows, stage, local=False):
    fields = ['mask_area_m2', 'sum_neighborhood_area_m2',
              'coverage_area_including_outside_m2', 'coverage_inside_mask_area_m2',
              'leave_blank_area_m2', 'outside_original_mask_area_m2',
              'multiplicity_excess_area_m2', 'coverage_partition_residual_m2', 'mask_partition_residual_m2']
    return {field: sum((row[stage]['exact_local_translation_diagnostics'] if local else row[stage])[field] for row in rows) for field in fields}

def ensure(condition, context):
    if not condition:
        raise ValueError(context)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--city-data', type=Path, default=Path(__file__).resolve().parents[2] / '.build/city-data.json')
    parser.add_argument('--repo', type=Path, default=Path(__file__).resolve().parents[2])
    parser.add_argument('--out-prefix', type=Path, default=Path(__file__).resolve().parents[2] / '.build/neighborhood-audit/reference')
    args = parser.parse_args()
    args.out_prefix.parent.mkdir(parents=True, exist_ok=True)
    started = time.perf_counter()
    versions = {
        'python': platform.python_version(), 'numpy': np.__version__, 'shapely': shapely.__version__,
        'geos': shapely.geos_version_string, 'pyproj': pyproj.__version__,
        'proj': pyproj.proj_version_str,
        'epsg': pyproj.database.get_database_metadata('EPSG.VERSION'),
        'proj_data': pyproj.database.get_database_metadata('PROJ_DATA.VERSION'),
    }
    ensure(versions == PINNED, f'Unpinned reference environment: {versions!r}')
    source_bytes = args.city_data.read_bytes()
    source = json.loads(source_bytes)
    ensure(isinstance(source.get('groups'), list), 'Missing source groups')
    sources = {'city_data_sha256': digest_bytes(source_bytes)}
    for relative in ['data/addresses.json', 'data/villages.json']:
        sources[relative.replace('/', '_') + '_sha256'] = sha(args.repo / relative)
    proj_db = Path(pyproj.datadir.get_data_dir()) / 'proj.db'
    sources['proj_db_sha256'] = sha(proj_db)
    sources['reference_script_sha256'] = sha(Path(__file__))
    sources['runtime_script_sha256'] = sha(Path(__file__).with_name('runtime.py'))

    db_path = args.out_prefix.with_suffix('.sqlite')
    temporary_db = args.out_prefix.with_suffix('.sqlite.tmp')
    # Recreate only this invocation's temporary reference database.
    temporary_db.unlink(missing_ok=True)
    con = sqlite3.connect(temporary_db)
    con.executescript('''
        CREATE TABLE metadata (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
        CREATE TABLE masks (village TEXT PRIMARY KEY, original_mask_wkb BLOB NOT NULL);
        CREATE TABLE neighborhoods (
            village TEXT NOT NULL, neighborhood INTEGER NOT NULL, seed_count INTEGER NOT NULL,
            raw_wkb BLOB NOT NULL, normalized_wkb BLOB NOT NULL, stats_json TEXT NOT NULL,
            PRIMARY KEY (village, neighborhood));
    ''')
    totals = Counter()
    villages = []
    keys = []
    all_masks = []
    all_raw = []
    all_norm = []
    geometry_digest = hashlib.sha256()
    seen_names = set()
    max_grid_residual = 0.0
    source_cell_clip_counts = Counter()
    changes = []
    outside_keys = []
    grid_position_count = 0

    for group in sorted(source['groups'], key=lambda g: g['name']):
        name = group['name']
        ensure(name not in seen_names, f'Duplicate village: {name}')
        seen_names.add(name)
        neis = group['neis']
        ensure(len(neis) == len(set(neis)) and all(isinstance(n, int) and n > 0 for n in neis), f'{name}: invalid registered keys')
        mask = Polygon(group['ring'])
        ensure(mask.is_valid and mask.area > 0, f'{name}: invalid mask: {explain_validity(mask)}')
        all_masks.append(mask)
        con.execute('INSERT INTO masks VALUES (?,?)', (name, mask.wkb))
        clipped_by_nei = defaultdict(list)
        indices_by_nei = defaultdict(list)
        clip_counts_by_nei = defaultdict(Counter)
        observed = set()
        for index, flat in sorted(group['cells'], key=lambda cell: cell[0]):
            ensure(isinstance(index, int) and 0 <= index < len(group['sites']) and index not in observed, f'{name}: bad/repeated cell {index}')
            observed.add(index)
            x, y, n, flags, *_ = group['sites'][index]
            context = f'{name}/{n}/cell {index}'
            ensure(n in neis and isinstance(n, int) and n > 0 and (flags & 3) == 0, f'{context}: invalid site')
            ensure(len(flat) % 2 == 0 and all(isinstance(v, int) and not isinstance(v, bool) for v in flat), f'{context}: bad offsets')
            ensure(math.isfinite(x) and math.isfinite(y), f'{context}: nonfinite site')
            relative = []
            for pair in zip(flat[::2], flat[1::2]):
                if not relative or pair != relative[-1]:
                    relative.append(pair)
            while len(relative) > 1 and relative[-1] == relative[0]:
                relative.pop()
            unique = list(dict.fromkeys(relative))
            collinear = len(unique) < 3 or all(
                (p[0] - unique[0][0]) * (unique[1][1] - unique[0][1]) ==
                (p[1] - unique[0][1]) * (unique[1][0] - unique[0][0])
                for p in unique[2:])
            indices_by_nei[n].append(index)
            if collinear:
                clip_counts_by_nei[n]['degenerate'] += 1
                source_cell_clip_counts['degenerate'] += 1
                continue
            cell = Polygon([(x + dx / 100, y + dy / 100) for dx, dy in relative])
            ensure(cell.is_valid and cell.area > 0, f'{context}: invalid cell: {explain_validity(cell)}')
            clipped = cell.intersection(mask)
            polygons = polygon_parts(clipped)
            reason = 'positive_area' if polygons else ('empty' if clipped.is_empty else 'pure_contact')
            clip_counts_by_nei[n][reason] += 1
            source_cell_clip_counts[reason] += 1
            clipped_by_nei[n].extend(polygons)
        eligible = {i for i, site in enumerate(group['sites']) if (site[3] & 3) == 0}
        ensure(observed == eligible, f'{name}: eligible site index set mismatch')
        village_raw = []
        village_norm = []
        village_counts = Counter()
        for n in sorted(neis):
            seed_indices = indices_by_nei[n]
            raw = shapely.union_all(clipped_by_nei[n]) if clipped_by_nei[n] else Polygon()
            ensure(raw.is_valid, f'{name}/{n}: invalid raw union: {explain_validity(raw)}')
            normalized_with_model = shapely.set_precision(raw, grid_size=GRID_M, mode='valid_output')
            ensure(normalized_with_model.is_valid, f'{name}/{n}: invalid normalized geometry')
            # WKB does not persist GEOS precision models. Reload clears the model without
            # touching numeric positions, so diagnostic overlays do not re-round raw input.
            norm = shapely.from_wkb(normalized_with_model.wkb)
            ensure(shapely.get_precision(raw) == shapely.get_precision(norm) == 0, f'{name}/{n}: nonzero diagnostic precision model')
            ensure(raw.geom_type in ('Polygon', 'MultiPolygon') and norm.geom_type in ('Polygon', 'MultiPolygon'), f'{name}/{n}: unexpected nonpolygonal reference')
            raw_stats, norm_stats = geometry_stats(raw), geometry_stats(norm)
            ensure(raw_stats['is_valid'] and norm_stats['is_valid'], f'{name}/{n}: invalid stored reference')
            raw_loss = raw.difference(norm).area
            norm_gain = norm.difference(raw).area
            symdiff = raw.symmetric_difference(norm).area
            outside = norm.difference(mask).area
            changed = raw_stats['parts'] != norm_stats['parts'] or raw_stats['holes'] != norm_stats['holes']
            ensure(raw.is_empty or not norm.is_empty, f'{name}/{n}: positive raw geometry disappeared under normalization')
            status = 'positive_area' if norm_stats['parts'] else ('no_seed' if not seed_indices else 'no_positive_area_after_clip')
            row = {
                'village': name, 'neighborhood': n, 'seed_count': len(seed_indices),
                'source_cell_indices': seed_indices,
                'cell_clip_counts': {k: clip_counts_by_nei[n][k] for k in ['positive_area', 'degenerate', 'pure_contact', 'empty']},
                'normalized_status': status, 'raw': raw_stats, 'normalized': norm_stats,
                'raw_to_normalized': {
                    'raw_minus_normalized_area_m2': raw_loss,
                    'normalized_minus_raw_area_m2': norm_gain,
                    'symmetric_difference_area_m2': symdiff,
                    'signed_area_change_m2': norm.area - raw.area,
                    'area_balance_residual_m2': (norm.area - raw.area) - (norm_gain - raw_loss),
                    'symmetric_difference_partition_residual_m2': symdiff - (raw_loss + norm_gain),
                    'sampled_boundary_hausdorff_m': float(shapely.hausdorff_distance(raw.boundary, norm.boundary, densify=0.25)) if not raw.is_empty else None,
                    'parts_delta': norm_stats['parts'] - raw_stats['parts'],
                    'holes_delta': norm_stats['holes'] - raw_stats['holes'],
                    'parts_or_holes_changed': changed,
                    'normalized_outside_original_mask_area_m2': outside,
                    'boundary_displacement_continuous_upper_bound_m': None,
                    'exact_local_translation_diagnostics': local_difference_values(raw, norm, mask),
                },
                'raw_wkb_sha256': digest_bytes(raw.wkb),
                'normalized_wkb_sha256': digest_bytes(norm.wkb),
            }
            keys.append(row)
            if changed:
                changes.append({'village': name, 'neighborhood': n, 'raw_parts': raw_stats['parts'], 'normalized_parts': norm_stats['parts'], 'raw_holes': raw_stats['holes'], 'normalized_holes': norm_stats['holes']})
            if outside > 0:
                outside_keys.append({'village': name, 'neighborhood': n, 'area_m2': outside})
            for position in shapely.get_coordinates(norm):
                for value in position:
                    value = float(value)
                    residual = abs(value - round(value / GRID_M) * GRID_M)
                    max_grid_residual = max(max_grid_residual, residual)
                    ensure(residual <= 2 * math.ulp(value), f'{name}/{n}: coordinate not on grid within representation ULPs')
                    grid_position_count += 1
            village_counts['registered_neighborhoods'] += 1
            village_counts['seeded_neighborhoods'] += bool(seed_indices)
            village_counts['seed_count'] += len(seed_indices)
            village_counts['raw_positive_keys'] += raw_stats['parts'] > 0
            village_counts['normalized_positive_keys'] += norm_stats['parts'] > 0
            village_counts['raw_parts'] += raw_stats['parts']
            village_counts['normalized_parts'] += norm_stats['parts']
            village_counts['raw_holes'] += raw_stats['holes']
            village_counts['normalized_holes'] += norm_stats['holes']
            village_counts['topology_count_changed_keys'] += changed
            if raw_stats['parts']:
                village_counts['raw_' + raw.geom_type] += 1
                village_raw.append(raw)
                all_raw.append(raw)
            if norm_stats['parts']:
                village_counts['normalized_' + norm.geom_type] += 1
                village_norm.append(norm)
                all_norm.append(norm)
            if status != 'positive_area':
                village_counts[status] += 1
            key_token = f'{name}/{n}'.encode('utf-8')
            for blob in [key_token, raw.wkb, norm.wkb]:
                geometry_digest.update(len(blob).to_bytes(8, 'big'))
                geometry_digest.update(blob)
            con.execute('INSERT INTO neighborhoods VALUES (?,?,?,?,?,?)', (name, n, len(seed_indices), raw.wkb, norm.wkb, json_text(row)))
        village = {
            'village': name, 'counts': dict(village_counts),
            'raw': coverage_stats(mask, village_raw),
            'normalized': coverage_stats(mask, village_norm),
        }
        totals.update(village_counts)
        villages.append(village)
        print(f"{name}: {village_counts['raw_parts']}→{village_counts['normalized_parts']} parts; {village_counts['raw_holes']}→{village_counts['normalized_holes']} holes", flush=True)

    city_mask = shapely.union_all(all_masks)
    ensure(city_mask.is_valid, 'City mask union invalid')
    city = {
        'counts': dict(totals),
        'sum_of_villages': {
            'raw': add_metric_totals(villages, 'raw'),
            'normalized': add_metric_totals(villages, 'normalized'),
            'raw_exact_local_translation_diagnostics': add_metric_totals(villages, 'raw', local=True),
            'normalized_exact_local_translation_diagnostics': add_metric_totals(villages, 'normalized', local=True),
            'definition': 'Sum each registered-village measurement; cross-village overlaps are not deduplicated.',
        },
        'spatial_union': {
            'raw': coverage_stats(city_mask, all_raw),
            'normalized': coverage_stats(city_mask, all_norm),
            'definition': 'Use union(original village masks) and all neighborhoods; cross-village overlap is deduplicated in coverage, and contributes to multiplicity excess.',
        },
        'raw_to_normalized': {
            field: sum(key['raw_to_normalized'][field] for key in keys)
            for field in ['raw_minus_normalized_area_m2', 'normalized_minus_raw_area_m2', 'symmetric_difference_area_m2', 'signed_area_change_m2', 'area_balance_residual_m2', 'symmetric_difference_partition_residual_m2']
        },
    }
    city['raw_to_normalized_exact_local_translation_diagnostics'] = {
        field: sum(key['raw_to_normalized']['exact_local_translation_diagnostics'][field] for key in keys)
        for field in ['raw_minus_normalized_area_m2', 'normalized_minus_raw_area_m2', 'symmetric_difference_area_m2', 'signed_area_change_m2', 'area_balance_residual_m2', 'symmetric_difference_partition_residual_m2']
    }
    report = {
        'status': 'independent_reference_preparation_not_ticket_04_acceptance',
        'schema_version': 1, 'versions': versions, 'sources': sources,
        'coordinate_space': 'EPSG:3826 metres',
        'normalization_policy': {
            'grid_size_m': GRID_M, 'mode': 'valid_output',
            'order': ['intersection(each source cell, original group.ring)', 'union_all(clipped positive-area polygons) within village/neighborhood', 'set_precision once on key union'],
            'raw_to_normalized_topology_changes': 'permitted by user; every key inventoried',
            'normalized_to_geojson_requirement': 'components and holes preserved; retain original 0.001 m numerical conditions; not verified by this script',
            'other_repairs': False,
            'geos_overlay_internal_robustness': 'GEOS default floating overlays may use internal robustness mechanisms; no explicit precision grid is passed to diagnostic overlays',
        },
        'measurement_policy': {
            'overlap': 'multiplicity_excess = sum(neighborhood areas) - area(union(neighborhoods)); not pairwise sum',
            'diagnostic_precision': '0.0 (double); normalized WKB reloaded without a GEOS precision model before diagnostic overlays',
            'grid_residual_check': 'coordinate residual <= 2 representation ULPs; not a boundary displacement bound',
            'hausdorff': 'GEOS densify=0.25 discrete samples; not a continuous maximum or upper bound',
            'overlay_area_identities': 'Explicit signed residuals diagnose GEOS floating-overlay inconsistency. Nonzero values are not corrected or hidden; directional differences and separately computed symmetric difference must not be assumed an exact set partition.',
            'residual_reporting_band_m2': 1e-6,
            'local_translation': 'Supplemental overlays use a common original-mask vertex as origin; Sterbenz range is checked for every input coordinate, so the translation is exact and normalized/source WKB are not modified. GEOS Boolean operations remain floating approximations.',
            'residual_reporting_band_role': 'Diagnostic count only, not an acceptance tolerance or precision-policy change',
        },
        'checks': {
            'source_villages': len(source['groups']),
            'all_masks_valid_positive': True, 'all_nondegenerate_source_cells_valid_positive': True,
            'cell_indices_exactly_match_eligible_sites': True,
            'all_raw_and_normalized_references_valid': True,
            'stored_wkb_diagnostic_precision_model': 0,
            'source_cell_clip_counts': {k: source_cell_clip_counts[k] for k in ['positive_area', 'degenerate', 'pure_contact', 'empty']},
            'normalized_coordinate_scalar_count_checked': grid_position_count,
            'max_grid_coordinate_residual_m': max_grid_residual,
            'difference_area_max_abs_identity_residual_m2': max(abs(k['raw_to_normalized'][field]) for k in keys for field in ['area_balance_residual_m2', 'symmetric_difference_partition_residual_m2']),
            'keys_with_abs_difference_area_identity_residual_above_reporting_band': sum(any(abs(k['raw_to_normalized'][field]) > 1e-6 for field in ['area_balance_residual_m2', 'symmetric_difference_partition_residual_m2']) for k in keys),
            'local_translation_difference_area_max_abs_identity_residual_m2': max(abs(k['raw_to_normalized']['exact_local_translation_diagnostics'][field]) for k in keys for field in ['area_balance_residual_m2', 'symmetric_difference_partition_residual_m2']),
            'keys_with_abs_local_translation_difference_identity_residual_above_reporting_band': sum(any(abs(k['raw_to_normalized']['exact_local_translation_diagnostics'][field]) > 1e-6 for field in ['area_balance_residual_m2', 'symmetric_difference_partition_residual_m2']) for k in keys),
            'registered_equals_normalized_positive_plus_listed_omitted': totals['registered_neighborhoods'] == totals['normalized_positive_keys'] + sum(k['normalized_status'] != 'positive_area' for k in keys),
        },
        'geometry_content_sha256': geometry_digest.hexdigest(),
        'city': city, 'villages': villages, 'keys': keys,
        'topology_count_changed_keys': changes,
        'normalized_outside_original_mask_keys': outside_keys,
        'omitted': [{'village': k['village'], 'neighborhood': k['neighborhood'], 'reason': k['normalized_status'], 'seed_count': k['seed_count']} for k in keys if k['normalized_status'] != 'positive_area'],
        'limitations': [
            'No final GeoJSON parsed or evaluated. Normalized→GeoJSON topology/numerical acceptance remains ticket 04 work.',
            'A 1e-6 m GEOS precision grid does not prove every boundary displacement <= 1e-6 m. No continuous Hausdorff bound is claimed.',
            'GEOS floating overlays can report zero area despite raw topology-count changes; counts and geometry WKB are recorded independently.',
            'Per-part inventories are engine-order inventories, not a raw-to-normalized component identity matching proof.',
            'Raw-to-normalized GEOS difference areas have observed partition residuals. They are measured engine outputs, not a certified exact difference-area report; signed residuals identify the limitation for each key and village.',
        ],
    }
    for name, value in [('versions', versions), ('sources', sources), ('normalization_policy', report['normalization_policy']), ('geometry_content_sha256', report['geometry_content_sha256'])]:
        con.execute('INSERT INTO metadata VALUES (?,?)', (name, json_text(value)))
    con.commit()
    con.execute('VACUUM')
    ensure(con.execute('PRAGMA integrity_check').fetchone()[0] == 'ok', 'SQLite integrity failure')
    ensure(con.execute('SELECT COUNT(*) FROM neighborhoods').fetchone()[0] == totals['registered_neighborhoods'], 'SQLite key count mismatch')
    con.close()
    temporary_db.replace(db_path)
    report['sqlite_sha256'] = sha(db_path)
    json_path = args.out_prefix.with_suffix('.json')
    json_path.write_text(json.dumps(report, ensure_ascii=False, allow_nan=False, sort_keys=True, indent=2) + '\n', encoding='utf-8')
    run = {'elapsed_s': time.perf_counter() - started, **memory_measurement(), 'json_sha256': sha(json_path), 'sqlite_sha256': report['sqlite_sha256'], 'geometry_content_sha256': report['geometry_content_sha256']}
    args.out_prefix.with_suffix('.run.json').write_text(json.dumps(run, sort_keys=True, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({'counts': city['counts'], 'raw_to_normalized': city['raw_to_normalized'], 'checks': report['checks'], 'run': run}, ensure_ascii=False, indent=2), flush=True)

if __name__ == '__main__':
    main()
