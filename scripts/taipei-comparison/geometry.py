"""Taipei's authorized application of metric-grid-1e-6-v1.

The coordinator explicitly selected per-cell clipping then normalization before
neighbour union for this experiment (2026-12-11). Official masks are untouched.
"""
from shapely import set_precision, from_wkb, to_wkb

POLICY = 'metric-grid-1e-6-v1'
GRID_METERS = .000001


def clip_and_normalize(cell, mask):
    """Return (raw clipped geometry, normalized geometry), or fail on overlay.

    A raw cell may be invalid outside its village mask; GEOS intersection must
    succeed and yield valid geometry. No buffer/make_valid or other repair.
    WKB roundtrip clears the precision model so later overlays cannot snap the
    untouched official polygons to the estimate's grid.
    """
    clipped = cell.intersection(mask)
    if not clipped.is_valid:
        raise ValueError('invalid cell after intersection with original village mask')
    normalized = set_precision(clipped, grid_size=GRID_METERS, mode='valid_output')
    if not normalized.is_valid:
        raise ValueError('invalid normalized cell')
    if clipped.area>0 and normalized.area<=0:
        raise ValueError('positive clipped cell disappeared during normalization')
    return clipped, from_wkb(to_wkb(normalized))
