"""Net transfers on external debt, read through the Development Finance Observatory."""

from __future__ import annotations

from typing import Any

from pipeline.sources.dfo_api import check_roles
from pipeline.sources.reads import Reads

KEY = "transfers"


def read_net_transfers(*, reads: Reads) -> list[dict[str, Any]]:
    """Return the IDS net-transfers rows for the countries the `transfers` dataset binds.

    `pipeline.transfers.transfers_by_country` turns the rows into the page's series.
    """
    check_roles(KEY, reads.definition(KEY))
    return reads.fetch(KEY).to_arrow().to_pylist()
