"""Each DFO read as a dataset refs.json names, fetched at its latest version.

A dataset's id is the hash of its definition, so what a read asks for is fixed by
the id and only its version moves. DFO builds a version that is due before it
answers, so a read never returns one DFO holds to be out of date. A version whose
warnings say DFO left out rows is refused.
"""

from __future__ import annotations

import logging
from collections.abc import Mapping
from typing import TYPE_CHECKING, Any

from pipeline.errors import DataError

if TYPE_CHECKING:
    import dfo

type Record = dict[str, Any]

# The warnings of a version that say DFO left out rows it was asked for, as
# LEFT_OUT_CODES in lib/liveRead.ts lists them. No read of this pipeline expects one.
LEFT_OUT_CODES = frozenset(
    {
        "combinations_missing",
        "currency_unmapped_omitted",
        "deflator_missing_omitted",
        "empty_result",
        "members_left_out",
        "observations_withdrawn",
        "un_system_unavailable",
        "withheld_by_registry",
    }
)


# The rows have less than the definition asks for, as COVERAGE_CODE in lib/liveRead.ts says.
COVERAGE_CODE = "coverage_below_scope"

log = logging.getLogger("pipeline")


class Reads:
    """The reads of one run: fetches each one and keeps the version it read.

    `refs` is the `data` of refs.json, by read key.
    """

    def __init__(self, client: dfo.Client, *, refs: Mapping[str, Record]) -> None:
        self.client = client
        self._refs = refs
        # The dataset versions behind each read, by read key, as the page's build
        # compares them (`StoredVersion` in lib/versions.ts).
        self.sources: dict[str, list[Record]] = {}

    def fetch(self, key: str) -> dfo.Dataset:
        """Return the latest version of the read `key`'s dataset and record it.

        Raises `DataError` when the version's warnings say rows were left out.
        """
        data = self.client.fetch(self._entry(key)["dataset"])
        left_out = [notice for notice in data.warnings if notice.code in LEFT_OUT_CODES]
        if left_out:
            reasons = "; ".join(f"{notice.code}, {notice.message}" for notice in left_out)
            raise DataError(f"The version of {key} lacks rows: {reasons}")
        for notice in data.warnings:
            if notice.code == COVERAGE_CODE:
                log.info("%s: %s: %s", key, notice.code, notice.message)
        member = data.ref.members[0]
        self.sources[key] = [{"specId": member.dataset, "contentVersion": member.version}]
        return data

    def definition(self, key: str) -> Record:
        """Return the definition of the read `key`'s dataset, without a request."""
        return self._entry(key)["definition"]

    def _entry(self, key: str) -> Record:
        entry = self._refs.get(key)
        if entry is None:
            raise DataError(f"refs.json has no read {key!r}.")
        return entry
