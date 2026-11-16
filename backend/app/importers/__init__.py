"""File importers: parse(bytes, fileName) → RawPrimitives (docs/PLAN.md §4, Parsing)."""
from .common import ImportFailure
from .parse import parse

__all__ = ["ImportFailure", "parse"]
