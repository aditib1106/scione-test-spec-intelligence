"""Map the answer key's parameter names onto the product's parameter registry.

The answer key was written for a human to read, so it names things the way the
document does: `cycle_low_temperature`, `conditioning_humidity`. The product
carries the same facts as a registry parameter plus a stage: `temperature` at
stage `thermal_cycle`, `relative_humidity` at stage `conditioning`.

Without this mapping every requested claim normalizes to "unresolved" and the
comparison can only answer "needs information" -- which looks like a product
failure and is not one. So the mapping is part of the evaluation, not a
workaround, and it is reviewable: each line is a human decision about what the
document meant, with DRAFT marking the ones nobody has checked yet.

Each entry maps a key parameter name to (registry parameter id, stage).
A stage of None keeps the product's default for that parameter.
"""
from __future__ import annotations

#: Reviewed by: nobody yet. Every line below is DRAFT.
MAPPING: dict[str, tuple[str, str | None]] = {
    # ---- sample preparation, shared across specs
    "cure_time": ("duration", "curing"),
    "cure_metal_temperature": ("temperature", "curing"),
    "conditioning_time": ("duration", "conditioning"),
    "conditioning_temperature": ("temperature", "conditioning"),
    "conditioning_humidity": ("relative_humidity", "conditioning"),
    "ageing_before_cutting": ("duration", "conditioning"),

    # ---- thermal cycling (CSP-EN-301)
    "thermal_cycles": ("cycles", "thermal_cycle"),
    "cycle_low_temperature": ("temperature", "thermal_cycle"),
    "cycle_high_temperature": ("temperature", "thermal_cycle"),
    "cycle_low_dwell": ("duration", "thermal_cycle"),
    "cycle_high_dwell": ("duration", "thermal_cycle"),
    "recovery_between_transfers": ("duration", "recovery"),
    "recovery_temperature": ("temperature", "recovery"),
    "recovery_time": ("duration", "recovery"),

    # ---- adhesion
    "adhesion_class_iso": ("adhesion_class", None),
    "detached_area": ("detached_grid_area", None),
    "scribe_cut_length": ("scribe_length", None),
    "cut_spacing": ("spacing", None),

    # ---- gloss and colour
    "gloss_angle": ("measurement_angle", "measurement"),
    "gloss_mean_as_delivered": ("gloss", "initial"),
    "gloss_retention_after_cycling_each_location": ("gloss_retention", "after_cycle"),
    "gloss_spread_between_locations": ("gloss_spread", None),
    "colour_difference_dE_ab": ("color_difference", None),
    "illuminant": ("illuminant", None),
    "measurement_locations": ("measurement_locations", None),

    # ---- film thickness
    "topcoat_thickness": ("topcoat_thickness", None),
    "total_dry_film_build": ("film_thickness", None),
    "total_film_build_target": ("film_thickness", None),
    "measurement_points": ("measurement_locations", None),

    # ---- corrosion creep (CSP-EN-302)
    "exposure_duration": ("duration", "exposure"),
    "creep_maximum_any_station": ("coating_creep", None),
    "creep_panel_mean": ("coating_creep", None),
    "measurement_stations": ("measurement_locations", None),

    # ---- mechanical (CSP-EN-303, 304, 308)
    "compression": ("load", None),
    "compression_duration": ("duration", "compression"),
    "compression_temperature": ("temperature", "compression"),
    "test_temperature": ("temperature", "measurement"),
    "transfer_time_from_chamber": ("duration", "measurement"),
    "specimen_count": ("specimen_count", None),
    "bar_thickness": ("specimen_length", None),
}

#: Key names deliberately left unmapped, with the reason. These are facts the
#: product cannot carry today; they belong in the coverage report, not here.
UNMAPPED: dict[str, str] = {
    "timing": "A wording requirement ('before and after cycling'), not a quantity.",
    "full_flake_lifting_at_scored_square": "Qualitative acceptance wording.",
    "cut_through_to_bare_metal": "Qualitative acceptance wording.",
    "comparison_reference": "Names the reference panel; no quantity.",
    "measured_quantities": "Lists what to report; no quantity.",
    "flag_any_point_below": "A reporting duty, not a limit.",
    "creep_reporting": "A reporting duty, not a limit.",
}


def apply(parameter: str) -> tuple[str | None, str | None, bool]:
    """Return (registry parameter id, stage, mapped?) for a key parameter name."""
    if parameter in MAPPING:
        pid, stage = MAPPING[parameter]
        return pid, stage, True
    return None, None, False
