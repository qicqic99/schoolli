"""One offline batch: original metric overlay, approved grid, and auditable differences.

stdin/stdout are JSON. No files are published here and no repair is implicit.
"""
import hashlib
import json
import math
import platform
import sys
import traceback
from collections import defaultdict
from fractions import Fraction
from pathlib import Path

import numpy as np
import pyproj
import shapely
from shapely.geometry import Polygon, MultiPolygon
from shapely.validation import explain_validity

GRID_M = 0.000001
POLICY = {
    "id": "metric-grid-1e-6-v1",
    "grid_size_m": GRID_M,
    "operation": "GEOS set_precision(mode=valid_output)",
    "order": "original displayed mask intersects each source cell; union by registered key; then normalize that raw metric geometry",
    "decision": "docs/estimated-neighborhood-geojson-spec.md#approved-precision-policy",
    "raw_to_normalized_distance": "reported separately; removed boundaries are not bounded by grid size",
    "normalized_to_output_boundary_tolerance_m": 0.001,
}


def parts(geometry):
    if geometry.geom_type == "Polygon":
        return [] if geometry.is_empty else [geometry]
    if geometry.geom_type in ("MultiPolygon", "GeometryCollection"):
        return [p for item in geometry.geoms for p in parts(item)]
    return []


def areal(geometry):
    """Keep every polygon and its holes; line/point contacts are not area features."""
    ps = parts(geometry)
    return ps[0] if len(ps) == 1 else MultiPolygon(ps)


def polygons(geometry):
    return [[list(p.exterior.coords), *[list(r.coords) for r in p.interiors]] for p in parts(geometry)]


def topology(geometry):
    ps = parts(geometry)
    return {"components": len(ps), "holes": sum(len(p.interiors) for p in ps), "area_m2": geometry.area, "perimeter_m": geometry.length}


def orientation(a, b, c):
    left = (b[0] - a[0]) * (c[1] - a[1])
    right = (b[1] - a[1]) * (c[0] - a[0])
    determinant = left - right
    if abs(determinant) > (abs(left) + abs(right)) * sys.float_info.epsilon * 4:
        return 1 if determinant > 0 else -1
    ax, ay = map(Fraction, a)
    exact = (Fraction(b[0])-ax)*(Fraction(c[1])-ay)-(Fraction(b[1])-ay)*(Fraction(c[0])-ax)
    return (exact > 0) - (exact < 0)


def clean_points(points):
    result = []
    for p in points:
        if not result or p != result[-1]:
            result.append(p)
    while len(result) > 1 and result[-1] == result[0]:
        result.pop()
    return result


def check_versions():
    actual = {"shapely": shapely.__version__, "geos": shapely.geos_version_string, "pyproj": pyproj.__version__, "proj": pyproj.proj_version_str}
    required = {"shapely": "2.1.2", "geos": "3.13.1", "pyproj": "3.7.1", "proj": "9.5.1"}
    if actual != required:
        raise ValueError(f"locked geometry engine versions required: {required}; got {actual}")
    return {"python": platform.python_version(), **actual, "epsg_database": pyproj.database.get_database_metadata("EPSG.VERSION"), "proj_database_sha256": hashlib.sha256((Path(pyproj.datadir.get_data_dir()) / "proj.db").read_bytes()).hexdigest()}


def local_geometry(geometry, origin):
    coordinates = shapely.get_coordinates(geometry)
    for axis, value in enumerate(origin):
        if value == 0 or not len(coordinates):
            continue
        ordinates = coordinates[:,axis]
        # Sterbenz lemma: these binary64 subtractions are exact, not a precision grid.
        if not np.all((ordinates * value > 0) & (np.abs(ordinates) >= abs(value)/2) & (np.abs(ordinates) <= abs(value)*2)):
            raise ValueError("common-origin subtraction could not be proved exact")
    return shapely.transform(geometry, lambda points: points - np.asarray(origin))


def directional_measures(raw, normalized):
    removed = shapely.difference(raw, normalized, grid_size=0).area
    added = shapely.difference(normalized, raw, grid_size=0).area
    symmetric = shapely.symmetric_difference(raw, normalized, grid_size=0).area
    return {"removed_area_m2":removed,"added_area_m2":added,"symmetric_difference_area_m2":symmetric,"partition_residual_m2":removed+added-symmetric,"net_area_residual_m2":normalized.area-raw.area-(added-removed),"raw_area_m2":raw.area,"normalized_area_m2":normalized.area}


def village_areas(mask, geometries):
    covered = Polygon()
    repeated = 0.0
    for geometry in geometries:
        if geometry.is_empty:
            continue
        repeated += shapely.intersection(covered, geometry, grid_size=0).area
        covered = areal(shapely.union(covered, geometry, grid_size=0))
    if not covered.is_valid:
        raise ValueError("invalid village coverage: " + explain_validity(covered))
    inside = shapely.intersection(mask, covered, grid_size=0).area
    outside = shapely.difference(covered, mask, grid_size=0).area
    blank = shapely.difference(mask, covered, grid_size=0).area
    return {"mask_area_m2": mask.area, "coverage_area_m2": covered.area, "inside_mask_area_m2": inside, "outside_mask_area_m2": outside, "uncovered_area_m2": blank, "multiplicity_excess_area_m2": repeated, "coverage_partition_residual_m2": covered.area-inside-outside, "mask_partition_residual_m2": mask.area-inside-blank}


def run(envelope):
    versions = check_versions()
    raw_entries, normalized_entries, differences, villages = [], [], [], []
    city = envelope["city_data"]
    selection = envelope["selection"]
    for group in sorted(city["groups"], key=lambda g: g["name"]):
        if selection is not None and group["name"] != selection["village"]:
            continue
        mask = Polygon(group["ring"])
        if not mask.is_valid or mask.area <= 0:
            raise ValueError(f"{group['name']} 里界: {explain_validity(mask)}")
        cells = defaultdict(list)
        stats = {n: {"positive_area": [], "degenerate": [], "pure_contact": [], "empty": []} for n in group["neis"]}
        seed_counts = defaultdict(int)
        for index, flat in sorted(group["cells"]):
            x, y, n = group["sites"][index][:3]
            if selection is not None and n != selection["neighborhood"]:
                continue
            seed_counts[n] += 1
            points = clean_points([(x + flat[j] / 100, y + flat[j+1] / 100) for j in range(0, len(flat), 2)])
            if len(points) < 3 or all(orientation(points[0], points[1], p) == 0 for p in points):
                stats[n]["degenerate"].append(index)
                continue
            cell = Polygon(points)
            if not cell.is_valid:
                raise ValueError(f"{group['name']} 鄰 {n} cell {index}: {explain_validity(cell)}")
            clipped = shapely.intersection(cell, mask, grid_size=0)
            reason = "positive_area" if clipped.area > 0 else "empty" if clipped.is_empty else "pure_contact"
            stats[n][reason].append(index)
            cells[n].extend(parts(clipped))
        raw_geometries, normalized_geometries = [], []
        village_stats = {"positive_area": [], "degenerate": [], "pure_contact": [], "empty": []}
        for n in sorted(group["neis"]):
            if selection is not None and n != selection["neighborhood"]:
                continue
            context = f"{group['name']} 鄰 {n}"
            raw = areal(shapely.union_all(cells[n], grid_size=0)) if cells[n] else Polygon()
            if not raw.is_valid:
                raise ValueError(context + " raw metric: " + explain_validity(raw))
            normalized = shapely.set_precision(raw, GRID_M, mode="valid_output")
            if not normalized.is_valid:
                raise ValueError(context + " normalized metric: " + explain_validity(normalized))
            if raw.area > 0 and normalized.is_empty:
                raise ValueError(context + ": normalization removed the entire positive-area registered key")
            entry = {"village": group["name"], "neighborhood": n, "seed_count": seed_counts[n], "cell_stats": stats[n]}
            raw_entries.append({**entry, "polygons": polygons(raw)})
            normalized_entries.append({**entry, "polygons": polygons(normalized)})
            # Precision models are cleared only on measurement copies; published normalized coordinates are unchanged.
            measured_raw = shapely.from_wkb(raw.wkb)
            measured_normalized = shapely.from_wkb(normalized.wkb)
            assert shapely.get_precision(measured_raw) == shapely.get_precision(measured_normalized) == 0
            world_measures = directional_measures(measured_raw, measured_normalized)
            origin = group["ring"][0]
            local_measures = directional_measures(local_geometry(measured_raw, origin), local_geometry(measured_normalized, origin))
            distance = 0.0 if raw.is_empty else float(shapely.hausdorff_distance(raw.boundary, normalized.boundary, densify=0.25))
            before, after = topology(raw), topology(normalized)
            differences.append({"village": group["name"], "neighborhood": n, "raw": before, "normalized": after, "component_delta": after["components"]-before["components"], "hole_delta": after["holes"]-before["holes"], **world_measures, "conditioned_measurements": {**local_measures, "origin_3826": origin, "exactness": "Sterbenz subtraction bounds checked for every ordinate; no geometry grid or repair"}, "sampled_boundary_hausdorff_m": distance})
            raw_geometries.append(measured_raw)
            normalized_geometries.append(measured_normalized)
            for name in village_stats:
                village_stats[name].extend(stats[n][name])
        for indices in village_stats.values():
            indices.sort()
        villages.append({"village": group["name"], "areas": village_areas(mask, normalized_geometries), "raw_areas": village_areas(mask, raw_geometries), "conditioned_areas": village_areas(local_geometry(mask, group["ring"][0]), [local_geometry(g, group["ring"][0]) for g in normalized_geometries]), "conditioned_raw_areas": village_areas(local_geometry(mask, group["ring"][0]), [local_geometry(g, group["ring"][0]) for g in raw_geometries]), "cell_stats": village_stats, "cell_counts": {name: len(indices) for name, indices in village_stats.items()}})
    summary = {"registered_keys": len(differences), "raw_components": sum(d["raw"]["components"] for d in differences), "normalized_components": sum(d["normalized"]["components"] for d in differences), "raw_holes": sum(d["raw"]["holes"] for d in differences), "normalized_holes": sum(d["normalized"]["holes"] for d in differences), "component_count_changed_keys": sum(d["component_delta"] != 0 for d in differences), "hole_count_changed_keys": sum(d["hole_delta"] != 0 for d in differences), "removed_area_m2": sum(d["removed_area_m2"] for d in differences), "added_area_m2": sum(d["added_area_m2"] for d in differences), "symmetric_difference_area_m2": sum(d["symmetric_difference_area_m2"] for d in differences)}
    for field in ["removed_area_m2", "added_area_m2", "symmetric_difference_area_m2", "partition_residual_m2", "net_area_residual_m2"]:
        summary["conditioned_"+field] = sum(d["conditioned_measurements"][field] for d in differences)
    summary["maximum_absolute_conditioned_partition_residual_m2"] = max((abs(d["conditioned_measurements"]["partition_residual_m2"]) for d in differences), default=0)
    summary["partition_residual_m2"] = sum(d["partition_residual_m2"] for d in differences)
    summary["net_area_residual_m2"] = sum(d["net_area_residual_m2"] for d in differences)
    summary["maximum_absolute_partition_residual_m2"] = max((abs(d["partition_residual_m2"]) for d in differences), default=0)
    maximum = max(differences, key=lambda d: d["sampled_boundary_hausdorff_m"], default=None)
    summary["maximum_sampled_boundary_hausdorff"] = None if maximum is None else {"village": maximum["village"], "neighborhood": maximum["neighborhood"], "distance_m": maximum["sampled_boundary_hausdorff_m"]}
    common = {"schema_version": 1, "coordinate_reference_system": "EPSG:3826", "sources": envelope["sources"], "engine": versions, "normalization_policy": POLICY}
    return {"raw": {**common, "type": "MetricNeighborhoodCollection", "stage": "raw", "entries": raw_entries}, "normalized": {**common, "type": "MetricNeighborhoodCollection", "stage": "normalized", "entries": normalized_entries}, "differences": {**common, "type": "MetricNormalizationDifferenceReport", "measurement_precision": "WKB-reloaded full-double copies; precision model cleared before area overlays", "measurement_limitations": "Floating overlay operations can violate partition identities; preserve both directional differences, symmetric difference and residuals separately. None is claimed to be an exact unique changed area.", "distance_measure": "GEOS discrete bidirectional boundary Hausdorff; densify=0.25; not a continuous maximum bound; removed interior boundaries are included", "summary": summary, "entries": differences, "villages": villages}, "quality": villages}


def metric_geometry(coordinates):
    ps = [Polygon(p[0], p[1:]) for p in coordinates]
    return ps[0] if len(ps) == 1 else MultiPolygon(ps)


def numerical_measures(reference, observed, sampling):
    missing = shapely.difference(reference, observed, grid_size=0).area
    extra = shapely.difference(observed, reference, grid_size=0).area
    symmetric = shapely.symmetric_difference(reference, observed, grid_size=0).area
    boundary = float(shapely.hausdorff_distance(shapely.segmentize(reference.boundary, sampling["maxChordM"]), shapely.segmentize(observed.boundary, sampling["maxChordM"]), densify=0.25))
    return {"missing_m2": missing, "extra_m2": extra, "symmetric_difference_m2": symmetric, "partition_residual_m2": missing+extra-symmetric, "net_area_residual_m2": observed.area-reference.area-(extra-missing), "reference_perimeter_m": reference.length, "maximum_sampled_boundary_deviation_m": boundary}


def check_numerical(reference, observed, sampling, context):
    measures = numerical_measures(reference, observed, sampling)
    uncertainty = sampling["maxDeviationM"]
    threshold = 0.001 * reference.length + 0.000001
    area_uncertainty = uncertainty * reference.length
    if measures["missing_m2"]+measures["extra_m2"] > threshold+area_uncertainty or measures["maximum_sampled_boundary_deviation_m"] > 0.001+uncertainty:
        raise ValueError(f"{context}: normalized-to-output coverage deviation exceeds tolerance: {measures}")
    refine = measures["missing_m2"]+measures["extra_m2"]+area_uncertainty > threshold or measures["maximum_sampled_boundary_deviation_m"]+uncertainty > 0.001
    return measures, refine


def validate_parts(reference, observed, sampling, context):
    left, right = parts(reference), parts(observed)
    if len(left) != len(right):
        raise ValueError(f"{context}: positive-area component count changed {len(left)} -> {len(right)}")
    available = set(range(len(right)))
    refine = False
    for part, polygon in enumerate(left):
        overlap, selected = max(((shapely.intersection(polygon, right[i], grid_size=0).area, i) for i in available), default=(0,None))
        if selected is None or overlap <= 0:
            raise ValueError(f"{context} part {part}: positive-area component disappeared")
        result = right[selected]
        available.remove(selected)
        if len(polygon.interiors) != len(result.interiors):
            raise ValueError(f"{context} part {part}: hole count changed")
        _, near = check_numerical(polygon, result, sampling, f"{context} part {part}")
        refine |= near
        holes = set(range(len(result.interiors)))
        for hole, ring in enumerate(polygon.interiors):
            original_hole = Polygon(ring)
            overlap, matched = max(((shapely.intersection(original_hole, Polygon(result.interiors[i]), grid_size=0).area,i) for i in holes),default=(0,None))
            if matched is None or overlap <= 0:
                raise ValueError(f"{context} part {part} ring {hole+1}: positive-area hole disappeared")
            holes.remove(matched)
            _, near = check_numerical(original_hole, Polygon(result.interiors[matched]), sampling, f"{context} part {part} ring {hole+1}")
            refine |= near
    return refine


def run_validation(envelope):
    check_versions()
    results, refine = [], []
    for entry in envelope["entries"]:
        context = f"{entry['village']} 鄰 {entry['neighborhood']}"
        world_reference = metric_geometry(entry["reference"])
        world_observed = metric_geometry(entry["observed"])
        origin = entry["mask"][0]
        reference = local_geometry(world_reference, origin)
        observed = local_geometry(world_observed, origin)
        if not reference.is_valid or not observed.is_valid:
            raise ValueError(context + ": invalid normalized metric or sampled output geometry")
        sampling = entry["sampling"]
        near = validate_parts(reference, observed, sampling, context)
        measures, need_refine = check_numerical(reference, observed, sampling, context)
        near |= need_refine
        mask = local_geometry(Polygon(entry["mask"]), origin)
        outside = shapely.difference(observed, mask, grid_size=0)
        coordinates = shapely.get_coordinates(outside)
        distance = float(max(shapely.distance(shapely.points(coordinates), mask.boundary),default=0.0))
        if distance > 0.001 + sampling["maxDeviationM"]:
            raise ValueError(f"{context}: output extends outside original displayed mask by {distance} m")
        near |= distance + sampling["maxDeviationM"] > 0.001
        if near:
            refine.append([entry["village"],entry["neighborhood"]])
        else:
            results.append({"village":entry["village"],"neighborhood":entry["neighborhood"],**measures,"world_measurements":numerical_measures(world_reference, world_observed, sampling),"measurement_origin_3826":origin,"measurement_origin_exactness":"Sterbenz subtraction bounds checked for every ordinate","outside_mask_m2":outside.area,"maximum_sampled_outside_mask_distance_m":distance,"components":len(parts(observed)),"holes":sum(len(p.interiors) for p in parts(observed)),"sampling":sampling,"boundary_measure":"GEOS discrete Hausdorff, boundaries segmentized to maxChordM, densify=0.25; geographic edges sampled before this batch"})
    return {"validation":results,"refine":refine}


if __name__ == "__main__":
    try:
        envelope = json.load(sys.stdin)
        result = run_validation(envelope) if envelope.get("operation") == "validate" else run(envelope)
        json.dump(result, sys.stdout, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)
        sys.stdout.write("\n")
    except Exception as error:
        traceback.print_exc(file=sys.stderr)
        sys.exit(1)
