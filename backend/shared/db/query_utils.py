"""Shared Microsoft SQL Server query utilities (parameter-limit chunking & optional pagination)."""
from __future__ import annotations

from collections.abc import Iterable, Iterator
from typing import Any, TypeVar

from django.db.models import QuerySet

T = TypeVar("T")

# Microsoft SQL Server ODBC hard limit is 2100 parameters per statement.
# Default chunk size of 900 leaves ample parameter headroom for extra WHERE clauses,
# annotations, and ordering/offset parameters.
SQLSERVER_SAFE_IN_CHUNK_SIZE = 900


def chunked_unique_values(
    values: Iterable[T],
    *,
    chunk_size: int = SQLSERVER_SAFE_IN_CHUNK_SIZE,
) -> Iterator[list[T]]:
    """Deduplicate values preserving insertion order and yield bounded chunks."""
    if chunk_size < 1:
        raise ValueError("chunk_size must be >= 1")
    seen: set[Any] = set()
    batch: list[T] = []
    for item in values:
        if item in seen:
            continue
        seen.add(item)
        batch.append(item)
        if len(batch) >= chunk_size:
            yield batch
            batch = []
    if batch:
        yield batch


def chunked_in_queryset_list(
    queryset: QuerySet,
    field_lookup: str,
    values: Iterable[Any],
    *,
    chunk_size: int = SQLSERVER_SAFE_IN_CHUNK_SIZE,
) -> list[Any]:
    """Evaluate `queryset.filter(**{f'{field_lookup}__in': chunk})` safely across SQL Server chunks.

    - Returns `[]` immediately with 0 queries when `values` is empty.
    - Deduplicates input values before querying.
    - Preserves union semantics without exceeding SQL Server's 2100 ODBC parameter limit.
    """
    results: list[Any] = []
    lookup_key = field_lookup if field_lookup.endswith("__in") else f"{field_lookup}__in"
    for chunk in chunked_unique_values(values, chunk_size=chunk_size):
        results.extend(queryset.filter(**{lookup_key: chunk}))
    return results


def parse_optional_pagination(
    request,
    *,
    default_page_size: int = 50,
    max_page_size: int = 200,
) -> tuple[bool, int, int]:
    """Parse optional `page` / `pageSize` query params without breaking unpaginated callers.

    Returns `(is_paginated, page, page_size)`.
    Pagination is activated when either `page` or `pageSize` is explicitly provided.
    Invalid or out-of-range values are clamped safely.
    """
    raw_page = request.query_params.get("page")
    raw_size = request.query_params.get("pageSize")
    if raw_page is None and raw_size is None:
        return False, 1, default_page_size
    try:
        page = max(1, int(raw_page or 1))
    except (TypeError, ValueError):
        page = 1
    try:
        page_size = int(raw_size or default_page_size)
    except (TypeError, ValueError):
        page_size = default_page_size
    page_size = max(1, min(page_size, max_page_size))
    return True, page, page_size


def slice_optional_pagination(
    queryset: QuerySet,
    request,
    *,
    default_page_size: int = 50,
    max_page_size: int = 200,
) -> tuple[list[Any], dict[str, int] | None]:
    """Slice a deterministically ordered queryset when `page`/`pageSize` params are present.

    Returns `(items, pagination_meta)` where `pagination_meta` is `None` when the caller
    did not request pagination (preserving 100% backward compatibility with existing frontend APIs).
    """
    is_paginated, page, page_size = parse_optional_pagination(
        request, default_page_size=default_page_size, max_page_size=max_page_size
    )
    if not is_paginated:
        return list(queryset), None
    total = queryset.count()
    offset = (page - 1) * page_size
    items = list(queryset[offset : offset + page_size])
    total_pages = max(1, (total + page_size - 1) // page_size)
    return items, {
        "page": page,
        "pageSize": page_size,
        "total": total,
        "totalPages": total_pages,
    }
