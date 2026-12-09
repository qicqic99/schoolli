#!/usr/bin/env python3
"""Recompute an independent cell→mask→union→grid reference and audit actual bytes.

No production exporter imports. The companion reference CLI is also independently
runnable. JSON/SQLite evidence records floating-overlay residuals and all keys.
"""
import argparse
from collections import Counter, defaultdict
import json
import math
import os
from pathlib import Path
from runtime import memory_measurement
from quality import compare_declared_quality
import sqlite3
import subprocess
import sys

# CLI data and diagnostics have a fixed encoding, independent of host locale.
for stream in (sys.stdin, sys.stdout, sys.stderr):
    if hasattr(stream, 'reconfigure'):
        stream.reconfigure(encoding='utf-8')
import time
import unicodedata

os.environ['PROJ_NETWORK'] = 'OFF'
import numpy as np
import pyproj
import shapely
from shapely.geometry import Polygon, MultiPolygon, LineString, shape
from shapely.validation import explain_validity
from reference import (sha, digest_bytes, ensure, polygon_parts, geometry_stats, translated_exactly,
                       coverage_stats, add_metric_totals)

ROOT = Path(__file__).resolve().parents[2]
TOLERANCE_M = 0.001
MAX_DEPTH = 24


class GeometryAuditFailure(ValueError):
    def __init__(self, message, measurements):
        super().__init__(message)
        self.measurements = measurements


def load(path):
    def pairs(items):
        result = {}
        for key, value in items:
            ensure(key not in result, f'Duplicate JSON member: {key}')
            result[key] = value
        return result
    def invalid(value):
        raise ValueError(f'Nonfinite JSON constant: {value}')
    return json.loads(path.read_bytes(), object_pairs_hook=pairs, parse_constant=invalid)


def key(row):
    return (row['village'], row['neighborhood'])


def indexed(rows, context):
    result = {}
    for row in rows:
        ensure(key(row) not in result, f'{context}: duplicate key {key(row)}')
        result[key(row)] = row
    return result


def preflight(args):
    collection = load(args.geojson)
    ensure(collection['type'] == 'FeatureCollection' and 'crs' not in collection, 'Expected RFC 7946 FeatureCollection without crs')
    metadata = collection['metadata']
    ensure(metadata['scope'] == {'type': 'citywide'}, 'Audit requires citywide scope')
    ensure(metadata['normalization_policy']['id'] == 'metric-grid-1e-6-v1' and metadata['normalization_policy']['grid_size_m'] == 1e-6, 'Unapproved normalization policy')
    operation = metadata['coordinate_operation']
    ensure(operation['source'] == 'EPSG:3826' and operation['target'] == 'OGC:CRS84' and operation['accuracy_m'] == 1 and operation['ballpark'] is False and '3830' in operation['datum_operation'], 'Unexpected coordinate operation')
    source_paths = {'addresses': args.repo / 'data/addresses.json', 'villages': args.repo / 'data/villages.json', 'city_data': args.city_data}
    for name, path in source_paths.items():
        ensure(metadata['sources'][name]['sha256'] == sha(path), f'Source SHA mismatch: {name}')
    source = load(args.city_data)
    registered = {(g['name'], n) for g in source['groups'] for n in g['neis']}
    ensure(len(registered) == sum(len(g['neis']) for g in source['groups']), 'Source duplicate registered key')
    seeds = defaultdict(list)
    for group in source['groups']:
        for index, _ in group['cells']:
            seeds[(group['name'], group['sites'][index][2])].append(index)
    features = {}
    for feature in collection['features']:
        properties = feature['properties']
        k = key(properties)
        ensure(feature['type'] == 'Feature' and k in registered and k not in features, f'Invalid/duplicate feature key: {k}')
        ensure(properties['boundary_type'] == '推估鄰界', f'{k}: boundary_type must label estimated boundary')
        ensure(properties['method'] == 'bounded_voronoi_50m', f'{k}: wrong method')
        ensure(feature['id'] == f'douliu/{unicodedata.normalize("NFC", k[0])}/{k[1]}', f'{k}: incorrect feature id')
        ensure(properties['seed_count'] == len(seeds[k]), f'{k}: incorrect seed count')
        features[k] = feature
    omitted = indexed(metadata['omitted'], 'omitted')
    ensure(not set(features) & set(omitted) and set(features) | set(omitted) == registered, 'Feature/omitted keys must partition all registered keys')
    manifest = indexed(metadata['manifest'], 'manifest')
    ensure(set(manifest) == registered, 'Manifest key coverage mismatch')
    for k, entry in manifest.items():
        ensure(entry['seed_count'] == len(seeds[k]), f'{k}: manifest seed_count mismatch')
        observed = [index for indices in entry['cell_stats'].values() for index in indices]
        ensure(sorted(observed) == sorted(seeds[k]), f'{k}: manifest source cell indices mismatch')
        ensure(entry['feature_id'] == (features[k]['id'] if k in features else None), f'{k}: manifest feature_id mismatch')
    expected_counts = {'feature_count': len(features), 'omitted_neighborhoods': len(omitted), 'registered_neighborhoods': len(registered), 'seed_count': sum(map(len, seeds.values())), 'seeded_neighborhoods': sum(bool(seeds[k]) for k in registered)}
    ensure(metadata['counts'] == expected_counts, 'Collection metadata count mismatch')
    declared_villages = {v['village']: v for v in metadata['villages']}
    ensure(len(declared_villages) == len(source['groups']) and set(declared_villages) == {g['name'] for g in source['groups']}, 'Village metadata coverage mismatch')
    for group in source['groups']:
        name = group['name']
        keys = [(name, n) for n in group['neis']]
        expected = {'feature_count': sum(k in features for k in keys), 'omitted_neighborhoods': sum(k in omitted for k in keys), 'registered_neighborhoods': len(keys), 'seed_count': sum(len(seeds[k]) for k in keys), 'seeded_neighborhoods': sum(bool(seeds[k]) for k in keys)}
        ensure(declared_villages[name]['counts'] == expected, f'{name}: metadata counts mismatch')
    artifacts = []
    documents = {}
    for artifact in metadata['metric_artifacts']['artifacts']:
        kind = artifact['kind']
        ensure(kind not in documents, f'Duplicate artifact kind: {kind}')
        relative = Path(artifact['path'])
        ensure(not relative.is_absolute() and '..' not in relative.parts, 'Artifact path must be relative within delivery')
        path = args.geojson.parent / relative
        ensure(path.is_file(), f'Missing artifact: {kind}')
        ensure('sha256' in artifact and 'bytes' in artifact, f'Missing artifact SHA/size: {kind}')
        ensure(path.stat().st_size == artifact['bytes'] and sha(path) == artifact['sha256'], f'Artifact SHA/size mismatch: {kind}')
        document = load(path)
        ensure(document['sources'] == metadata['sources'], f'Artifact source metadata mismatch: {kind}')
        ensure(document['normalization_policy'] == metadata['normalization_policy'], f'Artifact precision policy mismatch: {kind}')
        documents[kind] = document
        artifacts.append({**artifact, 'verified': True})
    ensure(set(documents) == {'raw_metric', 'normalized_metric', 'normalization_differences'}, 'Three metric artifact kinds required')
    generation = digest_bytes('\n'.join(f'{kind}:{next(a["sha256"] for a in artifacts if a["kind"] == kind)}' for kind in ['raw_metric', 'normalized_metric', 'normalization_differences']).encode())
    ensure(metadata['metric_artifacts']['generation_id'] == generation, 'Artifact generation-id mismatch')
    ensure(documents['normalization_differences']['summary'] == metadata['normalization_differences'], 'Difference summary metadata mismatch')
    for kind, document in documents.items():
        ensure(set(indexed(document['entries'], kind)) == registered, f'Artifact key coverage mismatch: {kind}')
    return collection, source, features, manifest, omitted, artifacts, documents


class Sampler:
    """Sample geographic straight lines, independently from production's sampler."""
    def __init__(self, chord=10.0, deviation=0.0001):
        # Explicit inverse of specified EPSG:3830 zero-translation operation.
        # CRS84 longitude/latitude in degrees → TM2 metres, GRS80 ellipsoid.
        self.transformer = pyproj.Transformer.from_pipeline(
            '+proj=pipeline +step +proj=unitconvert +xy_in=deg +xy_out=rad '
            '+step +proj=tmerc +lat_0=0 +lon_0=121 +k=0.9999 +x_0=250000 +y_0=0 +ellps=GRS80')
        self.chord, self.deviation = chord, deviation
        self.stats = Counter()
        self.largest_deviation = 0.0
        self.largest_chord = 0.0

    def project(self, point):
        value = np.array(self.transformer.transform(*point), dtype=float)
        ensure(bool(np.isfinite(value).all()), 'Nonfinite projected coordinate')
        return value

    def ring(self, coordinates):
        first = self.project(coordinates[0])
        result = [first]
        for start, end in zip(coordinates, coordinates[1:]):
            a, b = np.array(start), np.array(end)
            result.extend(self.segment(a, b, self.project(a), self.project(b), 0))
        return result

    def segment(self, a, b, left, right, depth):
        delta = right - left
        denominator = float(delta @ delta)
        samples = [self.project(a + fraction * (b - a)) for fraction in (0.25, 0.5, 0.75)]
        self.stats['quarter_points_checked'] += 3
        deviations = []
        for point in samples:
            fraction = min(1, max(0, float((point - left) @ delta) / denominator)) if denominator else 0
            deviations.append(float(np.linalg.norm(point - left - fraction * delta)))
        deviation = max(deviations)
        chord = float(np.linalg.norm(delta))
        if chord <= self.chord and deviation <= self.deviation:
            self.largest_chord = max(self.largest_chord, chord)
            self.largest_deviation = max(self.largest_deviation, deviation)
            self.stats['accepted_segments'] += 1
            self.stats['maximum_depth'] = max(self.stats['maximum_depth'], depth)
            return [right]
        ensure(depth < MAX_DEPTH, 'Geographic sampling recursion limit reached')
        middle = a + 0.5 * (b - a)
        return self.segment(a, middle, left, samples[1], depth + 1) + self.segment(middle, b, samples[1], right, depth + 1)

    def geometry(self, geometry):
        ensure(geometry['type'] in ('Polygon', 'MultiPolygon'), 'Expected Polygon or MultiPolygon')
        polygons = geometry['coordinates'] if geometry['type'] == 'MultiPolygon' else [geometry['coordinates']]
        ensure(len(polygons) > 0 and (geometry['type'] == 'Polygon') == (len(polygons) == 1), 'Geometry must use canonical component-count type')
        output = []
        for rings in polygons:
            ensure(len(rings) > 0, 'Component missing shell')
            projected = []
            for index, ring in enumerate(rings):
                ensure(len(ring) >= 4 and ring[0] == ring[-1], 'Unclosed or short ring')
                ensure(all(len(p) == 2 and all(isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x) for x in p) for p in ring), 'Coordinates must be finite 2D numbers')
                ensure(all(-180 <= p[0] <= 180 and -90 <= p[1] <= 90 for p in ring), 'Invalid CRS84 axes or range')
                xy = np.asarray(ring) - ring[0]
                signed = float(np.sum(xy[:-1, 0] * xy[1:, 1] - xy[1:, 0] * xy[:-1, 1]))
                ensure(signed > 0 if index == 0 else signed < 0, 'Ring orientation/positive area failure')
                projected.append(self.ring(ring))
            output.append(Polygon(projected[0], projected[1:]))
        result = output[0] if len(output) == 1 else MultiPolygon(output)
        ensure(result.is_valid and result.area > 0, f'Invalid sampled geometry: {explain_validity(result)}')
        # The final longitude/latitude polygon must also be valid, independently.
        original = shape(geometry)
        ensure(original.is_valid and original.area > 0, f'Invalid geographic geometry: {explain_validity(original)}')
        return result


def differences(reference, output):
    loss, gain = reference.difference(output).area, output.difference(reference).area
    symmetric = reference.symmetric_difference(output).area
    return {'output_minus_reference_area_m2': gain, 'reference_minus_output_area_m2': loss,
            'symmetric_difference_area_m2': symmetric,
            'signed_area_change_m2': output.area - reference.area,
            'net_area_partition_residual_m2': output.area - reference.area - (gain - loss),
            'symmetric_difference_partition_residual_m2': symmetric - gain - loss}


def sampled_distance(a, b):
    return float(shapely.hausdorff_distance(a, b, densify=0.25))


def match_boundaries(reference, output, tolerance):
    """One-to-one shell and hole location checks, not just aggregate counts."""
    references, outputs = polygon_parts(reference), polygon_parts(output)
    ensure(len(references) == len(outputs), 'Component count changed')

    def match(rings, candidates):
        ensure(len(rings) == len(candidates), 'Hole count changed in component')
        if not rings:
            return []
        tree = shapely.STRtree(candidates)
        options = []
        distances = {}
        for i, ring in enumerate(rings):
            possible = []
            for j in tree.query(ring, predicate='dwithin', distance=tolerance):
                value = sampled_distance(ring, candidates[j])
                if value <= tolerance:
                    possible.append(int(j))
                    distances[(i, int(j))] = value
            options.append(possible)
        assigned = {}
        def place(i, seen):
            for j in options[i]:
                if j in seen:
                    continue
                seen.add(j)
                if j not in assigned or place(assigned[j], seen):
                    assigned[j] = i
                    return True
            return False
        ensure(all(place(i, set()) for i in range(len(rings))), 'Boundary coverage/location mismatch')
        return [{'reference_index': i, 'output_index': j, 'sampled_boundary_hausdorff_m': distances[(i, j)]} for j, i in sorted(assigned.items())]

    pairs = match([part.exterior for part in references], [part.exterior for part in outputs])
    for pair in pairs:
        a, b = references[pair['reference_index']], outputs[pair['output_index']]
        pair['holes'] = match(list(a.interiors), list(b.interiors))
    return pairs


def interior_probes_geographic(reference, output, geometry, sampler):
    """Project quarter samples of each original longest edge; probe its inside."""
    polygons = geometry['coordinates'] if geometry['type'] == 'MultiPolygon' else [geometry['coordinates']]
    checked = 0
    for rings, component in zip(polygons, polygon_parts(output)):
        ring = rings[0]
        projected = [sampler.project(point) for point in ring]
        lengths = [float(np.linalg.norm(b - a)) for a, b in zip(projected, projected[1:])]
        index = int(np.argmax(lengths))
        if not lengths[index]:
            continue
        a, b = np.asarray(ring[index]), np.asarray(ring[index + 1])
        left, right = projected[index:index + 2]
        # Reuse the adaptive geographic segment sampler, never just endpoints.
        sampler.segment(a, b, left, right, 0)
        normal = np.array([-(right - left)[1], (right - left)[0]]) / lengths[index]
        for fraction in (0.25, 0.5, 0.75):
            sampler.stats['interior_probes_attempted'] += 1
            middle = sampler.project(a + fraction * (b - a))
            for sign in (1, -1):
                point = shapely.Point(middle + sign * 0.01 * normal)
                if component.contains(point):
                    ensure(reference.covers(point) or reference.boundary.distance(point) <= TOLERANCE_M + sampler.deviation, 'Long-edge interior probe changed coverage')
                    checked += 1
                    break
    sampler.stats['interior_probes_checked'] += checked


def audit_geometry(reference, output, mask, sampler):
    origin = shapely.get_coordinates(mask)[0]
    r, o, m = [translated_exactly(g, origin) for g in (reference, output, mask)]
    distance = sampled_distance(r.boundary, o.boundary)
    values = differences(r, o)
    outside = o.difference(m)
    outside_sample_points = shapely.get_coordinates(shapely.segmentize(outside.boundary, max_segment_length=sampler.chord / 4))
    outside_distances = shapely.distance(m, shapely.points(outside_sample_points))
    outside_distance = float(np.max(outside_distances)) if len(outside_distances) else 0.0
    values.update({'reference_perimeter_including_holes_m': r.length,
                   'sampled_boundary_hausdorff_m': distance,
                   'outside_original_mask_area_m2': outside.area,
                   'sampled_outside_mask_distance_m': outside_distance,
                   'outside_distance_boundary_samples': len(outside_sample_points),
                   'outside_distance_maximum_sample_spacing_m': sampler.chord / 4,
                   'outside_tolerance_band_area_m2': o.difference(m.buffer(TOLERANCE_M)).area,
                   'area_tolerance_m2': TOLERANCE_M * r.length + 0.000001,
                   'origin_epsg3826': list(map(float, origin)), 'input_translation_exact_by_sterbenz': True})
    # A near-threshold result must be re-sampled more finely; callers retry.
    uncertainty = sampler.deviation
    margins = [TOLERANCE_M - distance, TOLERANCE_M - outside_distance]
    area_uncertainty = uncertainty * (r.length + o.length)
    near = any(abs(value) <= 2 * uncertainty for value in margins) or abs(values['area_tolerance_m2'] - values['symmetric_difference_area_m2']) <= 2 * area_uncertainty
    values['near_threshold'] = near
    values['sampling_uncertainty_m'] = uncertainty
    values['area_sampling_uncertainty_m2'] = area_uncertainty
    for condition, message in [
        (distance <= TOLERANCE_M + uncertainty, 'Boundary displacement exceeds 0.001 m'),
        (outside_distance <= TOLERANCE_M + uncertainty, 'Output extends beyond original mask tolerance band'),
        (values['symmetric_difference_area_m2'] <= values['area_tolerance_m2'] + area_uncertainty, 'Symmetric difference area exceeds tolerance'),
    ]:
        if not condition:
            raise GeometryAuditFailure(message, values)
    if not near:
        try:
            ensure(values['outside_tolerance_band_area_m2'] <= 0, 'Output lies outside original mask 0.001 m band')
            values['component_and_hole_matching'] = match_boundaries(r, o, TOLERANCE_M)
        except ValueError as error:
            raise GeometryAuditFailure(str(error), values) from error
    values['world_coordinate_diagnostics'] = differences(reference, output)
    return values


def artifact_geometry(entry):
    parts = [Polygon(rings[0], rings[1:]) for rings in entry['polygons']]
    return (parts[0] if len(parts) == 1 else MultiPolygon(parts)) if parts else Polygon()


def main(args, report):
    collection, source, features, manifest, omitted, artifacts, documents = preflight(args)
    report['input'] = {'geojson_sha256': sha(args.geojson), 'geojson_bytes': args.geojson.stat().st_size,
                       'sources': collection['metadata']['sources']}
    report['artifacts'] = artifacts
    # Rebuild every run. Do not trust an unvalidated pre-existing oracle/cache.
    command = [sys.executable, str(Path(__file__).with_name('reference.py')), '--city-data', str(args.city_data), '--repo', str(args.repo), '--out-prefix', str(args.reference_prefix)]
    result = subprocess.run(command, capture_output=True, text=True, encoding='utf-8')
    ensure(result.returncode == 0, f'Independent reference failed: {result.stderr}')
    reference_report = load(args.reference_prefix.with_suffix('.json'))
    engine = collection['metadata']['metric_engine']
    for declared, measured in [('python', 'python'), ('shapely', 'shapely'), ('geos', 'geos'), ('pyproj', 'pyproj'), ('proj', 'proj'), ('epsg_database', 'epsg')]:
        ensure(engine[declared] == reference_report['versions'][measured], f'Declared engine version mismatch: {declared}')
    ensure(engine['proj_database_sha256'] == reference_report['sources']['proj_db_sha256'], 'Declared PROJ database SHA mismatch')
    report['reference'] = {'json_sha256': sha(args.reference_prefix.with_suffix('.json')),
                           'sqlite_sha256': sha(args.reference_prefix.with_suffix('.sqlite')),
                           'geometry_content_sha256': reference_report['geometry_content_sha256'],
                           'script_sha256': sha(Path(__file__).with_name('reference.py')),
                           'audit_script_sha256': sha(Path(__file__)),
                           'support_scripts_sha256': {name: sha(Path(__file__).with_name(name)) for name in ['quality.py', 'runtime.py']},
                           'versions': reference_report['versions'], 'sources': reference_report['sources']}
    quality = compare_declared_quality(collection['metadata'], documents['normalization_differences'].get('villages'), reference_report)
    report['declared_quality_validation'] = quality
    ensure(not quality['mismatches'], f"Declared quality measurement mismatch/missing: {quality['mismatches'][:1]}")
    con = sqlite3.connect(args.reference_prefix.with_suffix('.sqlite'))
    masks = {name: shapely.from_wkb(blob) for name, blob in con.execute('SELECT village, original_mask_wkb FROM masks ORDER BY village')}
    evidence = {kind: indexed(document['entries'], kind) for kind, document in documents.items()}
    village_outputs = defaultdict(list)
    village_references = defaultdict(list)
    rows = []
    counts = Counter(villages=len(masks), registered=len(manifest), features=len(features), omitted=len(omitted), source_cells=sum(m['seed_count'] for m in manifest.values()), polygons=0, multipolygons=0, parts=0, holes=0)
    samplers = []
    for name, n, seed_count, raw_blob, norm_blob, text in con.execute('SELECT * FROM neighborhoods ORDER BY village, neighborhood'):
        k = (name, n)
        raw, norm = shapely.from_wkb(raw_blob), shapely.from_wkb(norm_blob)
        row = json.loads(text)
        for kind, expected in [('raw_metric', raw), ('normalized_metric', norm)]:
            actual = artifact_geometry(evidence[kind][k])
            ensure(actual.is_valid, f'{k}: invalid {kind} artifact')
            ensure(shapely.normalize(MultiPolygon(polygon_parts(actual))).wkb == shapely.normalize(MultiPolygon(polygon_parts(expected))).wkb, f'{k}: {kind} geometry differs from independent source reconstruction')
            ensure(evidence[kind][k]['seed_count'] == seed_count, f'{k}: artifact seed count mismatch')
            ensure(evidence[kind][k]['cell_stats'] == manifest[k]['cell_stats'], f'{k}: artifact cell-reason inventory mismatch')
        delta = evidence['normalization_differences'][k]
        for stage, geometry in [('raw', raw), ('normalized', norm)]:
            stats = geometry_stats(geometry)
            ensure(delta[stage]['components'] == stats['parts'] and delta[stage]['holes'] == stats['holes'], f'{k}: difference artifact topology mismatch')
            for field, expected_field in [('area_m2', 'area_m2'), ('perimeter_m', 'perimeter_m')]:
                ensure(math.isclose(delta[stage][field], stats[expected_field], rel_tol=1e-12, abs_tol=1e-10), f'{k}: difference artifact {stage}/{field} mismatch')
        # Verify the declared policy differences against independent measurements.
        independent = row['raw_to_normalized']
        fields = {'removed_area_m2': 'raw_minus_normalized_area_m2', 'added_area_m2': 'normalized_minus_raw_area_m2', 'symmetric_difference_area_m2': 'symmetric_difference_area_m2'}
        for actual_field, expected_field in fields.items():
            ensure(math.isclose(delta[actual_field], independent[expected_field], rel_tol=1e-12, abs_tol=1e-10), f'{k}: difference artifact {actual_field} mismatch')
            ensure(math.isclose(delta['conditioned_measurements'][actual_field], independent['exact_local_translation_diagnostics'][expected_field], rel_tol=1e-12, abs_tol=1e-10), f'{k}: conditioned difference artifact {actual_field} mismatch')
        for field, expected in {
            'component_delta': independent['parts_delta'], 'hole_delta': independent['holes_delta'],
            'raw_area_m2': row['raw']['area_m2'], 'normalized_area_m2': row['normalized']['area_m2'],
            'partition_residual_m2': -independent['symmetric_difference_partition_residual_m2'],
            'net_area_residual_m2': independent['area_balance_residual_m2'],
        }.items():
            ensure(math.isclose(delta[field], expected, rel_tol=1e-12, abs_tol=1e-10), f'{k}: difference artifact {field} mismatch')
        local = independent['exact_local_translation_diagnostics']
        origin = shapely.get_coordinates(masks[name])[0]
        for field, expected in {
            'raw_area_m2': translated_exactly(raw, origin).area, 'normalized_area_m2': translated_exactly(norm, origin).area,
            'partition_residual_m2': -local['symmetric_difference_partition_residual_m2'],
            'net_area_residual_m2': local['area_balance_residual_m2'],
        }.items():
            ensure(math.isclose(delta['conditioned_measurements'][field], expected, rel_tol=1e-12, abs_tol=1e-10), f'{k}: conditioned difference artifact {field} mismatch')
        for reason, expected_count in row['cell_clip_counts'].items():
            ensure(len(manifest[k]['cell_stats'][reason]) == expected_count, f'{k}: independent cell-reason counts mismatch')
        if not raw.is_empty:
            ensure(math.isclose(delta['sampled_boundary_hausdorff_m'], independent['sampled_boundary_hausdorff_m'], rel_tol=1e-12, abs_tol=1e-10), f'{k}: difference artifact sampled boundary mismatch')
        ensure(sorted(row['source_cell_indices']) == sorted(index for indices in manifest[k]['cell_stats'].values() for index in indices), f'{k}: independent source-cell inventory mismatch')
        if norm.is_empty:
            ensure(k in omitted and omitted[k]['reason'] == row['normalized_status'] and omitted[k]['seed_count'] == seed_count, f'{k}: omitted reason mismatch')
            ensure(not seed_count or raw.is_empty, f'{k}: seeded positive geometry vanished under normalization')
            rows.append(row)
            continue
        ensure(k in features, f'{k}: independent positive key missing output')
        values = {}
        output = None
        try:
            for refinement in range(7):
                sampler = Sampler(10 / 2 ** refinement, 0.0001 / 4 ** refinement)
                output = None
                values = {}
                output = sampler.geometry(features[k]['geometry'])
                values = audit_geometry(norm, output, masks[name], sampler)
                samplers.append(sampler)
                if values['near_threshold']:
                    continue
                interior_probes_geographic(norm, output, features[k]['geometry'], sampler)
                break
            else:
                raise GeometryAuditFailure('near-threshold sampling did not stabilize', values)
        except Exception as error:
            failure = {'feature_id': features[k]['id'], 'village': name, 'neighborhood': n,
                       'source_cell_indices': row['source_cell_indices'], 'reason': str(error),
                       'reference': geometry_stats(norm),
                       'output': geometry_stats(output) if output is not None else None,
                       'measurements': getattr(error, 'measurements', values),
                       'sampling': {'maximum_chord_m': sampler.chord, 'maximum_chord_deviation_m': sampler.deviation,
                                    'recursion_limit': MAX_DEPTH, 'refinement_rounds': refinement}}
            report['failed_feature'] = failure
            report['keys'] = rows + [{**row, 'failure': failure}]
            raise ValueError(f'{name}/{n}: {error}') from error
        values['refinement_rounds'] = refinement
        row['output'] = geometry_stats(output)
        row['normalized_to_output'] = values
        rows.append(row)
        village_outputs[name].append(output)
        village_references[name].append(norm)
        counts['polygons' if len(polygon_parts(output)) == 1 else 'multipolygons'] += 1
        counts['parts'] += row['output']['parts']
        counts['holes'] += row['output']['holes']
        report['keys'] = rows
    con.close()
    report['counts'] = dict(counts)
    report['keys'] = rows
    report['omitted'] = reference_report['omitted']
    report['seeded_without_positive_area'] = [{'village': row['village'], 'neighborhood': row['neighborhood'], 'source_cell_indices': row['source_cell_indices'], 'reason': row['normalized_status']} for row in rows if row['seed_count'] and row['normalized']['is_empty']]
    report['culture_village_source_cells'] = {str(row['neighborhood']): row['source_cell_indices'] for row in rows if row['village'] == '文化里'}
    report['villages'] = []
    for village in reference_report['villages']:
        name = village['village']
        output_union = shapely.union_all(village_outputs[name])
        norm_union = shapely.union_all(village_references[name])
        origin = shapely.get_coordinates(masks[name])[0]
        union_difference = differences(
            shapely.union_all([translated_exactly(g, origin) for g in village_references[name]]),
            shapely.union_all([translated_exactly(g, origin) for g in village_outputs[name]]))
        union_difference['origin_epsg3826'] = list(map(float, origin))
        union_difference['input_translation_exact_by_sterbenz'] = True
        union_difference['world_coordinate_diagnostics'] = differences(norm_union, output_union)
        report['villages'].append({**village, 'output': coverage_stats(masks[name], village_outputs[name]), 'normalized_to_output_union': union_difference})
    all_outputs = [geometry for geometries in village_outputs.values() for geometry in geometries]
    city_mask = shapely.union_all(list(masks.values()))
    report['city'] = {**reference_report['city']}
    report['city']['spatial_union']['output'] = coverage_stats(city_mask, all_outputs)
    city_origin = shapely.get_coordinates(city_mask)[0]
    city_union_difference = differences(
        shapely.union_all([translated_exactly(g, city_origin) for geometries in village_references.values() for g in geometries]),
        shapely.union_all([translated_exactly(g, city_origin) for g in all_outputs]))
    city_union_difference['origin_epsg3826'] = list(map(float, city_origin))
    city_union_difference['input_translation_exact_by_sterbenz'] = True
    city_union_difference['world_coordinate_diagnostics'] = differences(
        shapely.union_all([g for geometries in village_references.values() for g in geometries]), shapely.union_all(all_outputs))
    report['city']['spatial_union']['normalized_to_output_union'] = city_union_difference
    report['city']['sum_of_villages']['output'] = add_metric_totals(report['villages'], 'output')
    report['city']['sum_of_villages']['output_exact_local_translation_diagnostics'] = add_metric_totals(report['villages'], 'output', local=True)
    report['maxima'] = {}
    for field in ['sampled_boundary_hausdorff_m', 'sampled_outside_mask_distance_m', 'symmetric_difference_area_m2', 'outside_original_mask_area_m2']:
        maximum = max((row for row in rows if 'normalized_to_output' in row), key=lambda row: row['normalized_to_output'][field])
        report['maxima'][field] = {'value': maximum['normalized_to_output'][field], 'village': maximum['village'], 'neighborhood': maximum['neighborhood']}
    totals = Counter()
    for sampler in samplers:
        totals.update(sampler.stats)
    totals['maximum_depth'] = max(s.stats['maximum_depth'] for s in samplers)
    report['sampling'] = {'maximum_chord_m': 10, 'maximum_chord_deviation_m': 0.0001, 'recursion_limit': MAX_DEPTH,
                          'max_accepted_chord_m': max(s.largest_chord for s in samplers),
                          'max_accepted_deviation_m': max(s.largest_deviation for s in samplers), **dict(totals)}
    report['status'] = 'passed'


def write_reports(args, report):
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report, ensure_ascii=False, sort_keys=True, allow_nan=False, indent=2) + '\n', encoding='utf-8')
    markdown = f'# 獨立全市 GeoJSON 驗收\n\n狀態：{report["status"]}。完整逐鍵數值見相鄰 JSON；raw→normalized 與 normalized→output 分開記錄。\n\n'
    if 'error' in report:
        markdown += f'失敗：{report["error"]}\n'
    else:
        markdown += f'登記鍵 {report["counts"]["registered"]}、Feature {report["counts"]["features"]}、omitted {report["counts"]["omitted"]}。\n\n'
        markdown += '| 最大值 | 里鄰 | 量值 |\n|---|---|---:|\n'
        for field, value in report['maxima'].items():
            markdown += f'| {field} | {value["village"]}/{value["neighborhood"]} | {value["value"]} |\n'
        markdown += '\n| 里 | 正規化覆蓋 m² | 輸出覆蓋 m² | 輸出留白 m² | 輸出重複覆蓋 m² |\n|---|---:|---:|---:|---:|\n'
        for village in report['villages']:
            n = village['normalized']['exact_local_translation_diagnostics']
            o = village['output']['exact_local_translation_diagnostics']
            markdown += f'| {village["village"]} | {n["coverage_inside_mask_area_m2"]} | {o["coverage_inside_mask_area_m2"]} | {o["leave_blank_area_m2"]} | {o["multiplicity_excess_area_m2"]} |\n'
    markdown += '\nHausdorff 是 GEOS densify=0.25 離散取樣量，非連續精確上界。取樣弦偏差是檢查點觀測量，不是連續曲率證明。面積保留 GEOS 浮點差集殘差；共同 Sterbenz 精確平移僅改善量測條件。名義 datum operation 精度 1 m，原始官方資料位置精度未知。TGOS 線上圖磚仍待實機。\n'
    args.report.with_suffix('.md').write_text(markdown, encoding='utf-8')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo', type=Path, default=ROOT)
    parser.add_argument('--geojson', type=Path, default=ROOT / 'dist/douliu-estimated-neighborhoods.geojson')
    parser.add_argument('--city-data', type=Path, default=ROOT / '.build/city-data.json')
    parser.add_argument('--reference-prefix', type=Path, default=ROOT / '.build/neighborhood-audit/reference')
    parser.add_argument('--report', type=Path, default=ROOT / '.build/neighborhood-audit/validation.json')
    args = parser.parse_args()
    started = time.perf_counter()
    report = {'schema_version': 1, 'status': 'failed', 'keys': [],
              'limitations': ['GEOS floating overlay residuals retained; not exact-real Boolean arithmetic.',
                               'Discrete sampled Hausdorff is not a continuous maximum or upper bound.',
                               'Grid normalization is an approved policy and does not guarantee boundary displacement ≤1 µm.',
                               'Numerical exchange gates apply only normalized→output, not raw→normalized.',
                               'Official source positional accuracy is unknown; EPSG:3830 datum-operation nominal accuracy is 1 m.']}
    try:
        main(args, report)
    except Exception as error:
        report['error'] = str(error)
    report['performance'] = {'elapsed_s': time.perf_counter() - started, **memory_measurement(include_children=True)}
    write_reports(args, report)
    print(json.dumps({field: report[field] for field in ('status', 'counts', 'maxima', 'error', 'performance') if field in report}, ensure_ascii=False))
    sys.exit(0 if report['status'] == 'passed' else 1)
