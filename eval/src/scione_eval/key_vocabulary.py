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
    # The lab declares the applied compression as `compression` at the
    # compression stage, not as a generic load.
    "compression": ("compression", "compression"),
    "compression_duration": ("duration", "compression"),
    "compression_temperature": ("temperature", "compression"),
    "test_temperature": ("temperature", "measurement"),
    "transfer_time_from_chamber": ("transfer_time", "cold_conditioning"),
    "specimen_count": ("specimen_count", None),
    "bar_thickness": ("specimen_length", None),

    # ---- durations, by the stage they belong to
    "interruption_logging_threshold": ("duration", "exposure"),
    "conditioning": ("duration", "conditioning"),
    "oven_ageing_duration": ("duration", "oven_ageing"),
    "water_soak_duration": ("duration", "soak"),
    "surface_dry_before_test": ("duration", "drying"),
    "reading_time": ("duration", "measurement"),
    "cold_hold_time": ("duration", "cold"),
    "pre_test_hold": ("duration", "conditioning"),
    "final_hold_duration": ("duration", "final_hold"),
    "dwell_time": ("duration", "measurement"),

    # ---- temperatures, by the stage and the medium
    "oven_ageing_temperature": ("temperature", "oven_ageing"),
    "water_soak_temperature": ("water_temperature", "soak"),
    "wash_temperature": ("water_temperature", "wash"),
    "dry_conditioning_temperature": ("air_temperature", "conditioning"),
    "measurement_temperature": ("temperature", "measurement"),
    "sample_storage_temperature": ("temperature", "storage"),
    "cold_temperature": ("temperature", "cold"),
    "room_temperature": ("air_temperature", "measurement"),
    "final_hold_temperature": ("temperature", "final_hold"),
    "measure_after_cooling_to": ("temperature", "measurement"),

    # ---- lengths the document measures along a specimen
    "track_length": ("distance", None),
    "contact_wrap_length": ("distance", None),
    "reference_length": ("gauge_length", "initial"),
    "gauge_line_length": ("gauge_length", "initial"),

    # ---- forces, energies, hardness
    "rub_force": ("force", None),
    "bracket_set_mean_absorbed_energy": ("impact_energy", None),
    "lowest_individual_bar": ("impact_energy", None),
    "hardness_traverse": ("vickers_hardness", None),

    # ---- counts and equipment
    "temperature_cycles": ("cycles", "thermal_cycle"),
    "instrument": ("equipment", None),

    # ---- film thickness reported
    "flag_any_point_below": ("film_thickness", None),
}

#: Key names left unmapped because the registry has no parameter that MEANS
#: this, even though it has one with the same unit. Mapping on the unit alone
#: would assert a false identity: a compression set is not a gloss retention,
#: and a crack length is not a coating creep. The product cannot carry these
#: facts today, and that belongs in the coverage report, not in a mapping.
NO_REGISTRY_PARAMETER: dict[str, str] = {
    "compression_set_lot_mean": "Compression set; the only % parameters are gloss "
                                "retention, detached grid area and elongation.",
    "compression_set_any_specimen": "Compression set; see above.",
    "aged_compression_set_lot_mean": "Compression set; see above.",
    "aged_compression_set_any_coupon": "Compression set; see above.",
    "dimensional_change_warp_and_weft": "Textile dimensional change has no parameter.",
    "md_retention": "Tensile retention after ageing has no parameter.",
    "td_retention": "Tensile retention after ageing has no parameter.",
    "retention_upper_limit": "Tensile retention after ageing has no parameter.",
    "flexural_stress": "Flexural stress is not the registry's `pressure`.",
    "deflection_criterion": "Deflection under load has no parameter.",
    "crack_length_limit": "A crack length is not a coating creep or a thickness.",
    "edge_curl_above_level_plate": "Edge curl has no parameter.",
    "blistering_distance_from_panel_edge": "`distance` is a condition; this is a limit.",
    "as_received_thickness": "`film_thickness` is a reporting parameter; this is "
                             "a preparation measurement.",
}

#: Key names left unmapped because they are wording, not a quantity.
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


def why_unmapped(parameter: str) -> str | None:
    """Why this parameter carries no registry identity, where that is known."""
    return NO_REGISTRY_PARAMETER.get(parameter) or UNMAPPED.get(parameter)
