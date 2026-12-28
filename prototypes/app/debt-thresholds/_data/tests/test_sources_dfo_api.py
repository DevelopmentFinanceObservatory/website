"""Offline tests for the DFO helpers and the datasets refs.json names."""

import json
from collections import defaultdict
from pathlib import Path
from types import SimpleNamespace

import pandas as pd
import pytest

from pipeline.errors import DataError
from pipeline.sources.dfo_api import (
    CHINA,
    CHINA_KEYS,
    CODES,
    DFO_KEYS,
    GDP,
    IDS_NODE,
    IMF,
    Collected,
    by_creditor,
    check_roles,
    ids_release,
    put,
)


def test_put_stores_one_value_per_country_year():
    collected: Collected = {"KEN": defaultdict(dict)}
    put(collected, [("KEN", 2020, 1.5), ("KEN", 2021, 2)], "ppg_stock")
    assert collected["KEN"]["ppg_stock"] == {2020: 1.5, 2021: 2.0}


def test_put_refuses_several_rows_per_country_year():
    collected: Collected = {"KEN": defaultdict(dict)}
    with pytest.raises(DataError, match="several rows per country-year for ppg_stock"):
        put(collected, [("KEN", 2020, 1.0), ("KEN", 2020, 2.0)], "ppg_stock")


REFS = json.loads((Path(__file__).parent.parent / "refs.json").read_text())["data"]


def test_refs_hold_every_reading_the_fetch_maps_once_under_its_series_code():
    keys = [*CODES, GDP]
    assert sorted(keys) == sorted([*DFO_KEYS, *CHINA_KEYS])
    assert {key: REFS[key].get("code") for key in keys} == {**CODES, GDP: None}


def rows(*cells: tuple[str, str, str, float | None]) -> pd.DataFrame:
    """A by-creditor frame of (debtor, creditor, year, value) rows, years as text."""
    return pd.DataFrame(
        [
            {
                "financingRecipient": f"country/{iso3}",
                "financingProvider": creditor,
                "time_period": year,
                "value": value,
            }
            for iso3, creditor, year, value in cells
        ]
    )


def test_by_creditor_cuts_china_and_sums_creditors_for_service():
    cells = [
        ("KEN", CHINA, "2020", 2.0),
        ("KEN", "country/FRA", "2020", 7.0),
        ("KEN", CHINA, "2021", None),
        ("XXX", CHINA, "2020", 1.0),
    ]
    sums: dict = defaultdict(dict)
    frame = by_creditor("service_by_creditor", rows(*cells), sums)
    assert list(frame[["iso3", "year", "value"]].itertuples(index=False, name=None)) == [
        ("KEN", 2020, 2.0)
    ]
    assert sums == {"KEN": {2020: 9.0}}
    by_creditor("principal_by_creditor", rows(*cells), sums := defaultdict(dict))
    assert sums == {}


def test_by_creditor_refuses_imf_among_creditors():
    # A row without a value still names the IMF as a creditor.
    with pytest.raises(DataError, match="IMF is among the creditors"):
        by_creditor("service_by_creditor", rows(("KEN", IMF, "2020", None)), defaultdict(dict))


@pytest.mark.parametrize("key", list(REFS))
def test_check_roles_accepts_every_committed_reading(key: str) -> None:
    check_roles(key, REFS[key]["definition"])


@pytest.mark.parametrize(
    ("key", "change"),
    [
        # An all-creditor code read creditor by creditor.
        ("service", {"open_roles": ["provider"]}),
        # The IMF is in the code; a bound provider is another dataset.
        ("imf_stock", {"roles": {"recipient": ["country/KEN"], "provider": [IMF]}}),
        # A by-creditor code read as the total.
        ("service_by_creditor", {"open_roles": []}),
        ("service_by_creditor", {"roles": {"recipient": ["country/KEN"], "provider": [IMF]}}),
        ("gdp", {"roles": {"recipient": ["country/KEN"]}}),
    ],
)
def test_check_roles_refuses_a_drifted_role(key: str, change: dict) -> None:
    with pytest.raises(DataError, match=f"definition of {key} binds"):
        check_roles(key, {**REFS[key]["definition"], **change})


def node(documentation: dict | None) -> SimpleNamespace:
    """A client whose node read answers `documentation`."""
    answer = SimpleNamespace(json=lambda: {"id": IDS_NODE, "documentation": documentation})
    return SimpleNamespace(request=lambda method, path, *, params: answer)


def test_ids_release_names_the_month_of_the_last_refresh():
    held = {"licence": {"last_update": "2026-11-18"}}
    assert ids_release(node(held)) == "November 2026"


@pytest.mark.parametrize("documentation", [None, {}, {"licence": {"last_update": None}}])
def test_ids_release_refuses_a_source_without_a_refresh_date(documentation):
    with pytest.raises(DataError, match="no last refresh date"):
        ids_release(node(documentation))
