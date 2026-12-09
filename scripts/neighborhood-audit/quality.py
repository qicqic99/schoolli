"""Compare declared quality measurements with independently rebuilt stage/frame values."""
import math

AREA_FIELDS = {
    'mask_area_m2': 'mask_area_m2',
    'coverage_area_m2': 'coverage_area_including_outside_m2',
    'inside_mask_area_m2': 'coverage_inside_mask_area_m2',
    'outside_mask_area_m2': 'outside_original_mask_area_m2',
    'uncovered_area_m2': 'leave_blank_area_m2',
    'multiplicity_excess_area_m2': 'multiplicity_excess_area_m2',
    'coverage_partition_residual_m2': 'coverage_partition_residual_m2',
    'mask_partition_residual_m2': 'mask_partition_residual_m2',
}
STAGES = [('areas', 'normalized', False), ('raw_areas', 'raw', False),
          ('conditioned_areas', 'normalized', True), ('conditioned_raw_areas', 'raw', True)]
QUALITY_POLICY = {
    'city_aggregation': 'sum_of_village_measurements',
    'stage': 'areas/conditioned_areas are normalized; raw_areas/conditioned_raw_areas are raw',
    'coverage': 'entire covered geometry, including outside-mask area; inside/outside are separate fields',
    'overlap': 'multiplicity excess, not pairwise overlap',
    'world_absolute_tolerance_per_village_m2': 0.0001,
    'conditioned_absolute_tolerance_per_village_m2': 0.000001,
    'relative_tolerance': 1e-12,
    'tolerance_formula': 'village_count * frame_absolute_tolerance + relative_tolerance * abs(independent_value)',
    'reason': 'Sequential and batch floating overlays can differ; world/conditioned residuals remain reported. This metadata comparison does not change normalized-to-output geometry gates.',
}


def compare_declared_quality(metadata, artifact_villages, reference):
    comparisons, mismatches = [], []
    villages = {v['village']: v for v in reference['villages']}

    def compare(areas, expected, location, local, count=1):
        for declared_field, independent_field in AREA_FIELDS.items():
            actual = areas.get(declared_field) if isinstance(areas, dict) else None
            value = expected[independent_field]
            absolute = QUALITY_POLICY['conditioned_absolute_tolerance_per_village_m2' if local else 'world_absolute_tolerance_per_village_m2']
            tolerance = count * absolute + QUALITY_POLICY['relative_tolerance'] * abs(value)
            valid = isinstance(actual, (int, float)) and not isinstance(actual, bool) and math.isfinite(actual)
            difference = actual - value if valid else None
            comparison = {'location': f'{location}.{declared_field}', 'declared_m2': actual,
                          'independent_m2': value, 'difference_m2': difference, 'tolerance_m2': tolerance}
            comparisons.append(comparison)
            if not valid or abs(difference) > tolerance:
                mismatches.append({**comparison, 'reason': 'missing/invalid metric' if not valid else 'measurement mismatch'})

    for table_name, rows in [('metadata.villages', metadata.get('villages')), ('normalization_differences.villages', artifact_villages)]:
        declared = {v['village']: v for v in rows} if isinstance(rows, list) else {}
        if not isinstance(rows, list) or len(rows) != len(villages) or set(declared) != set(villages):
            mismatches.append({'location': table_name, 'reason': 'missing/duplicate village quality rows'})
            continue
        for name, village in villages.items():
            for field, stage, local in STAGES:
                independent = village[stage]
                if local:
                    independent = independent['exact_local_translation_diagnostics']
                compare(declared[name].get(field), independent, f'{table_name}[{name}].{field}', local)

    for field, local in [('areas', False), ('conditioned_areas', True)]:
        stage = 'normalized_exact_local_translation_diagnostics' if local else 'normalized'
        compare(metadata.get(field), reference['city']['sum_of_villages'][stage], f'metadata.{field}', local, len(villages))
    overlap = metadata.get('overlap_measure', {})
    if overlap.get('type') != 'multiplicity_excess' or overlap.get('city_aggregation') != QUALITY_POLICY['city_aggregation']:
        mismatches.append({'location': 'metadata.overlap_measure', 'reason': 'measurement definition mismatch'})
    return {'policy': QUALITY_POLICY, 'comparisons': comparisons, 'mismatches': mismatches,
            'status': 'passed' if not mismatches else 'failed'}
