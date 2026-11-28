"""Small helpers for adding to the shared exercise library and equipment list."""

import re

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Equipment, Exercise


def next_custom_id(db: Session, taken: set[str] = frozenset()) -> str:
    """The next free custom exercise id (CX0001, CX0002...), skipping ids in `taken`."""
    ids = set(db.scalars(select(Exercise.id).where(Exercise.id.like("CX%"))).all()) | set(taken)
    numbers = [int(i[2:]) for i in ids if i[2:].isdigit()]
    return f"CX{(max(numbers, default=0) + 1):04d}"


def unique_slug(db: Session, name: str, taken: set[str] = frozenset()) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:40] or "equipment"
    existing = set(db.scalars(select(Equipment.slug)).all()) | set(taken)
    slug, n = base, 2
    while slug in existing:
        slug, n = f"{base}-{n}", n + 1
    return slug
