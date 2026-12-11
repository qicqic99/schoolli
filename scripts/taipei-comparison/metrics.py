"""Area comparison in EPSG:3826. No I/O and no geometry repair.

compare accepts merged official units (id, member keys, geometry), estimated
neighbourhood geometry keyed by village:neighbourhood, and a shared village
mask. It returns areas, nullable rates and per-unit IoU clipped to domain D.
"""
from shapely import union_all, STRtree

DISTRICT_AREA_TOLERANCE_M2 = .01


def multi_coverage(geometries):
    """Union of area covered by at least two input units (not multiplicity excess)."""
    tree = STRtree(geometries)
    overlaps = []
    for i, geometry in enumerate(geometries):
        for j in tree.query(geometry, predicate="intersects"):
            if j > i:
                overlap = geometry.intersection(geometries[j])
                if overlap.area > 0:
                    overlaps.append(overlap)
    return union_all(overlaps)


def clipped_area(geometry, mask):
    """Measure disjoint components separately to avoid city-wide noding."""
    from shapely import get_parts
    parts = list(get_parts(geometry))
    tree = STRtree(parts)
    return sum(parts[i].intersection(mask).area for i in tree.query(mask,predicate='intersects'))


def compare(units, estimated, shared_mask, global_multi=None, district_masks=None):
    """Compare area partitions, indexing disjoint official pieces for overlays.

    D is represented by its official-unit pieces after global overlap removal.
    The pieces are disjoint in area, so sums equal the area of their union. This
    avoids intersecting every tiny estimate with an entire city's complex D.

    global_multi optionally supplies the full-city overlap union for a subset.
    district_masks maps district codes to a partition of shared_mask. When used,
    every unit needs districtCode; district area totals and foreign official
    fragments are returned. Fail if district sums differ from city totals by
    more than DISTRICT_AREA_TOLERANCE_M2. Inputs are never modified; no I/O.
    """
    official_geometries = [u['geometry'] for u in units]
    predicted_geometries = list(estimated.values())
    official = union_all(official_geometries)
    official_multi = multi_coverage(official_geometries)
    estimated_multi = multi_coverage(predicted_geometries)
    multiple = union_all([official_multi, estimated_multi])
    if global_multi is not None:
        # The caller supplies the full-city union, a superset of this subset's
        # overlaps. Re-unioning that complex geometry is unnecessary.
        multiple = global_multi
    # Index components: disconnected microscopic overlaps otherwise give a
    # city-sized bounding box and defeat the spatial index.
    from shapely import get_parts
    overlap_parts = list(get_parts(multiple))
    overlap_tree = STRtree(overlap_parts)
    def relevant_union(geometries, tree, geometry):
        return union_all([geometries[i] for i in tree.query(geometry, predicate='intersects')])
    domains = []
    for geometry in official_geometries:
        local = geometry.intersection(shared_mask)
        overlaps = relevant_union(overlap_parts, overlap_tree, local)
        domains.append(local.difference(overlaps))
    domain_tree = STRtree(domains)
    estimate_tree = STRtree(predicted_geometries)
    coverage = union_all(predicted_geometries)
    rows, covered = [], 0
    district_areas = {code: {key:0.0 for key in ['domainArea','agreementArea','coveredArea']} for code in (district_masks or {})}
    foreign_areas = {code: {key:0.0 for key in ['domainArea','agreementArea','coveredArea']} for code in (district_masks or {})}
    for unit, actual in zip(units, domains):
        predicted = union_all([estimated[k] for k in unit['members'] if k in estimated])
        # Each D piece is disjoint in positive area. Sum local intersections,
        # including pieces of other official units for the IoU union term.
        predicted_area = sum(predicted.intersection(domains[i]).area
                             for i in domain_tree.query(predicted, predicate='intersects'))
        agreement_geometry = actual.intersection(predicted)
        intersection = agreement_geometry.area
        combined = actual.area+predicted_area-intersection
        local_coverage = relevant_union(predicted_geometries, estimate_tree, actual)
        covered_geometry = actual.intersection(local_coverage)
        covered += covered_geometry.area
        for code, mask in (district_masks or {}).items():
            if not actual.intersects(mask):
                continue
            fragment = actual.intersection(mask)
            fragment_values = {'domainArea':fragment.area,
                'agreementArea':agreement_geometry.intersection(mask).area,
                'coveredArea':covered_geometry.intersection(mask).area}
            for key,value in fragment_values.items():
                district_areas[code][key] += value
                if unit['districtCode'] != code:
                    foreign_areas[code][key] += value
        rows.append({'id': unit['id'], 'intersectionArea': intersection,
                     'symmetricDifferenceArea': actual.area+predicted_area-2*intersection,
                     'iou': intersection/combined if combined else None})
    area = sum(g.area for g in domains)
    agreement = sum(r['intersectionArea'] for r in rows)
    wrong = covered-agreement
    uncovered = area-covered
    candidate = official.intersection(shared_mask)
    removed = clipped_area(multiple,candidate)
    result = {'candidateDomainArea': candidate.area, 'removedMultiCoverageArea': removed,
            'officialMultiCoverageArea': official_multi.area,
            'estimatedMultiCoverageArea': estimated_multi.area,
            'multiCoverageArea': multiple.area, 'domainArea': area,
            'agreementArea': agreement, 'wrongArea': wrong, 'uncoveredArea': uncovered,
            'agreementRate': agreement/area if area else None,
            'wrongRate': wrong/area if area else None,
            'uncoveredRate': uncovered/area if area else None,
            'estimatedOutsideDomainArea': coverage.area-covered, 'units': rows}
    if district_masks is not None:
        for code, values in district_areas.items():
            for counts in [values,foreign_areas[code]]:
                counts['wrongArea'] = counts['coveredArea']-counts['agreementArea']
                counts['uncoveredArea'] = counts['domainArea']-counts.pop('coveredArea')
            area = values['domainArea']
            for field in ['agreement','wrong','uncovered']:
                values[field+'Rate'] = values[field+'Area']/area if area else None
            mask = district_masks[code]
            values['estimatedOutsideDomainArea'] = clipped_area(coverage,mask)-values['agreementArea']-values['wrongArea']
            values['officialMultiCoverageArea'] = clipped_area(official_multi,mask)
            values['estimatedMultiCoverageArea'] = clipped_area(estimated_multi,mask)
            values['multiCoverageArea'] = clipped_area(multiple,mask)
            values['removedMultiCoverageArea'] = clipped_area(multiple,candidate.intersection(mask))
            values['foreignOfficialFragments'] = foreign_areas[code]
        result['districts'] = district_areas
        residuals = {key:sum(d[key] for d in district_areas.values())-result[key]
                     for key in ['domainArea','agreementArea','wrongArea','uncoveredArea']}
        if any(abs(v)>DISTRICT_AREA_TOLERANCE_M2 for v in residuals.values()):
            raise ValueError(f'district partition exceeds {DISTRICT_AREA_TOLERANCE_M2} m²: {residuals}')
        result['districtPartition'] = {'absoluteToleranceM2':DISTRICT_AREA_TOLERANCE_M2,'sumMinusCitywideM2':residuals}
    return result

def merge_units(records):
    """Merge repeated keys and transitively intersecting member lists.

    Member keys include the village code. Overlapping geometries alone never
    merge units. Source ids remain available for the exception report.
    """
    parent = list(range(len(records)))
    def root(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i
    owner, official_owner = {}, {}
    for i, record in enumerate(records):
        official_key = record.get("officialKey")
        if official_key is not None:
            if official_key in official_owner:
                parent[root(i)] = root(official_owner[official_key])
            official_owner[official_key] = i
        for key in record['members']:
            if key in owner:
                parent[root(i)] = root(owner[key])
            owner[key] = i
    groups = {}
    for i, record in enumerate(records):
        groups.setdefault(root(i), []).append(record)
    result = []
    for group in groups.values():
        members = sorted({key for r in group for key in r['members']})
        result.append({'id': ','.join(members), 'members': members,
                       'sourceIds': sorted(r['id'] for r in group),
                       'geometry': union_all([r['geometry'] for r in group])})
    return sorted(result, key=lambda r: r['id'])


def distribution(values):
    """Nearest-rank order statistics; null values represent zero denominators."""
    from math import ceil
    ordered = sorted(v for v in values if v is not None)
    def rank(p):
        return ordered[max(0, ceil(p*len(ordered))-1)] if ordered else None
    return {'count': len(ordered), 'min': rank(0), 'q1': rank(.25),
            'median': rank(.5), 'q3': rank(.75), 'max': rank(1)}


def seed_inventory(units, address_keys, seed_keys):
    """Count absent seeds per neighbourhood; admit merged units with any seed."""
    official_keys = {key for unit in units for key in unit['members']}
    partial, eligible = [], []
    for unit in units:
        members = set(unit['members'])
        if members & seed_keys:
            eligible.append(unit['id'])
            if members-seed_keys:
                partial.append(unit['id'])
    return {'officialWithoutAddresses': sorted(official_keys-address_keys),
            'addressesWithoutSeeds': sorted(address_keys-seed_keys),
            'addressesWithoutOfficial': sorted(address_keys-official_keys),
            'missingSeedNeighbors': sorted(official_keys-seed_keys),
            'partiallySeededUnits': sorted(partial), 'eligibleUnits': sorted(eligible)}
