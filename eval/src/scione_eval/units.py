"""Unit parsing and conversion for the evaluator.

DELIBERATE DUPLICATION. This does not import the unit table from
`scione.structured.comparison`, even though that module has one. If the
evaluator shared the system's unit code, a bug in that table would be
invisible to evaluation — both sides would agree while both were wrong.
An independent implementation is the point, not an oversight.

Two consequences worth knowing:
  - Where this table and the system's disagree, that disagreement is a
    finding, not a bug in this file. Report it.
  - The system's table currently handles °C only and has no affine
    conversion, so °F cannot be compared there. This file does support it,
    which is how we detect the gap.
"""
from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
import re


@dataclass(frozen=True)
class Unit:
    """A unit expressed as an affine map onto its dimension's base unit.

    value_in_base = value * scale + offset
    """

    dimension: str
    scale: Decimal
    offset: Decimal = Decimal(0)


# Base units: temperature -> °C, duration -> h, length -> µm, mass -> g,
# pressure -> bar, angle -> degree, fraction -> %, count -> dimensionless.
_UNITS: dict[str, Unit] = {
    # temperature
    "°c": Unit("temperature", Decimal(1)),
    "c": Unit("temperature", Decimal(1)),
    "degc": Unit("temperature", Decimal(1)),
    "celsius": Unit("temperature", Decimal(1)),
    "k": Unit("temperature", Decimal(1), Decimal("-273.15")),
    "kelvin": Unit("temperature", Decimal(1), Decimal("-273.15")),
    # °F is affine: C = (F - 32) * 5/9  ->  scale 5/9, offset -160/9
    "°f": Unit("temperature", Decimal(5) / Decimal(9), Decimal(-160) / Decimal(9)),
    "f": Unit("temperature", Decimal(5) / Decimal(9), Decimal(-160) / Decimal(9)),
    "degf": Unit("temperature", Decimal(5) / Decimal(9), Decimal(-160) / Decimal(9)),
    "fahrenheit": Unit("temperature", Decimal(5) / Decimal(9), Decimal(-160) / Decimal(9)),
    # duration
    "h": Unit("duration", Decimal(1)),
    "hr": Unit("duration", Decimal(1)),
    "hrs": Unit("duration", Decimal(1)),
    "hour": Unit("duration", Decimal(1)),
    "hours": Unit("duration", Decimal(1)),
    "min": Unit("duration", Decimal(1) / Decimal(60)),
    "mins": Unit("duration", Decimal(1) / Decimal(60)),
    "minute": Unit("duration", Decimal(1) / Decimal(60)),
    "minutes": Unit("duration", Decimal(1) / Decimal(60)),
    "s": Unit("duration", Decimal(1) / Decimal(3600)),
    "sec": Unit("duration", Decimal(1) / Decimal(3600)),
    "secs": Unit("duration", Decimal(1) / Decimal(3600)),
    "second": Unit("duration", Decimal(1) / Decimal(3600)),
    "seconds": Unit("duration", Decimal(1) / Decimal(3600)),
    "d": Unit("duration", Decimal(24)),
    "day": Unit("duration", Decimal(24)),
    "days": Unit("duration", Decimal(24)),
    "week": Unit("duration", Decimal(168)),
    "weeks": Unit("duration", Decimal(168)),
    # length
    "µm": Unit("length", Decimal(1)),
    "μm": Unit("length", Decimal(1)),
    "um": Unit("length", Decimal(1)),
    "micron": Unit("length", Decimal(1)),
    "microns": Unit("length", Decimal(1)),
    "mm": Unit("length", Decimal(1000)),
    "cm": Unit("length", Decimal(10000)),
    "m": Unit("length", Decimal(1000000)),
    "in": Unit("length", Decimal("25400")),
    "inch": Unit("length", Decimal("25400")),
    "mil": Unit("length", Decimal("25.4")),
    # mass
    "g": Unit("mass", Decimal(1)),
    "mg": Unit("mass", Decimal(1) / Decimal(1000)),
    "kg": Unit("mass", Decimal(1000)),
    # pressure
    "bar": Unit("pressure", Decimal(1)),
    "mbar": Unit("pressure", Decimal(1) / Decimal(1000)),
    "kpa": Unit("pressure", Decimal(1) / Decimal(100)),
    "mpa": Unit("pressure", Decimal(10)),
    "pa": Unit("pressure", Decimal(1) / Decimal(100000)),
    "psi": Unit("pressure", Decimal("0.0689476")),
    # angle
    "°": Unit("angle", Decimal(1)),
    "deg": Unit("angle", Decimal(1)),
    "degree": Unit("angle", Decimal(1)),
    "degrees": Unit("angle", Decimal(1)),
    # fraction
    "%": Unit("fraction", Decimal(1)),
    "pct": Unit("fraction", Decimal(1)),
    "percent": Unit("fraction", Decimal(1)),
    "%rh": Unit("fraction", Decimal(1)),
    # counts — dimensionless but named, so a bare number compares equal
    "cycle": Unit("count", Decimal(1)),
    "cycles": Unit("count", Decimal(1)),
    "location": Unit("count", Decimal(1)),
    "locations": Unit("count", Decimal(1)),
    "panel": Unit("count", Decimal(1)),
    "panels": Unit("count", Decimal(1)),
    "specimen": Unit("count", Decimal(1)),
    "specimens": Unit("count", Decimal(1)),
}

_NUMBER = re.compile(
    r"(?P<num>[-+]?\d{1,3}(?:,\d{3})+(?:\.\d+)?|[-+]?\d*\.?\d+)"
    r"\s*(?P<unit>°?[A-Za-z%µμ]+\.?|%)?"
)


def canonical_unit(raw: str | None) -> Unit | None:
    """Resolve a unit string, or None if it is unknown or absent."""
    if raw is None:
        return None
    key = raw.strip().lower().rstrip(".")
    key = key.replace(" ", "")
    if not key:
        return None
    return _UNITS.get(key)


def to_base(value: Decimal, unit: Unit | None) -> Decimal:
    """Convert a value into its dimension's base unit."""
    if unit is None:
        return value
    return value * unit.scale + unit.offset


def parse_quantity(text: str | None) -> tuple[Decimal, Unit | None] | None:
    """Pull the first number (and its unit, if any) out of free text.

    Returns None when there is no parseable number. Thousands separators are
    accepted, so "1,000 h" parses as 1000 hours — unlike a strict exact-match
    scorer, which would treat "1,000" and "1000" as different strings.
    """
    if not text:
        return None
    match = _NUMBER.search(text)
    if not match:
        return None
    raw_number = match.group("num").replace(",", "").replace("+", "")
    try:
        value = Decimal(raw_number)
    except InvalidOperation:
        return None
    return value, canonical_unit(match.group("unit"))


def comparable(left_unit: Unit | None, right_unit: Unit | None) -> bool:
    """True when two units share a dimension, or neither carries one."""
    if left_unit is None and right_unit is None:
        return True
    if left_unit is None or right_unit is None:
        # A bare number may be compared with a count ("3" vs "3 cycles"),
        # but never with a physical quantity ("240" vs "240 h").
        known = left_unit or right_unit
        return known.dimension == "count"
    return left_unit.dimension == right_unit.dimension
