"""The current IDS release and WEO GDP, read through the Development Finance Observatory."""

from __future__ import annotations

import logging
from collections import defaultdict
from collections.abc import Iterable, Mapping
from datetime import date
from typing import TYPE_CHECKING, Any

from pipeline.config import View
from pipeline.countries import ISO3
from pipeline.errors import DataError
from pipeline.panel import Panel, Series, check_actuals
from pipeline.provenance import Ledger
from pipeline.sources.reads import Reads

if TYPE_CHECKING:
    import dfo
    import pandas as pd

log = logging.getLogger("pipeline")

# The IDS series code of each reading. A reading by creditor answers creditor by
# creditor (`open_roles` holds `provider`); the others read all creditors together.
CODES = {
    "service": "DT.TDS.DPPG.CD",
    "service_multilateral": "DT.TDS.MLAT.CD",
    "service_bilateral": "DT.TDS.BLAT.CD",
    "principal": "DT.AMT.DPPG.CD",
    "principal_multilateral": "DT.AMT.MLAT.CD",
    "principal_bilateral": "DT.AMT.BLAT.CD",
    "disbursements": "DT.DIS.DPPG.CD",
    "disbursements_multilateral": "DT.DIS.MLAT.CD",
    "disbursements_bilateral": "DT.DIS.BLAT.CD",
    "stock": "DT.DOD.DPPG.CD",
    "imf_stock": "DT.DOD.DIMF.CD",
    "imf_disbursements": "DT.DIS.DIMF.CD",
    "imf_interest": "DT.INT.DIMF.CD",
    "imf_principal": "DT.AMT.DIMF.CD",
    "service_private": "DT.TDS.PRVT.CD",
    "concessional_stock": "DT.DOD.ALLC.CD",
    "grant_element": "DT.GRE.DPPG",
    "rate_official": "DT.INR.OFFT",
    "rate_private": "DT.INR.PRVT",
    "maturity_official": "DT.MAT.OFFT",
    "maturity_private": "DT.MAT.PRVT",
    "grace_official": "DT.GPA.OFFT",
    "grace_private": "DT.GPA.PRVT",
    "commitments_official": "DT.COM.OFFT.CD",
    "commitments_private": "DT.COM.PRVT.CD",
    "service_by_creditor": "DT.TDS.DPPG.CD",
    "principal_by_creditor": "DT.AMT.DPPG.CD",
    "disbursements_by_creditor": "DT.DIS.DPPG.CD",
    "service_bilateral_by_creditor": "DT.TDS.BLAT.CD",
    "principal_bilateral_by_creditor": "DT.AMT.BLAT.CD",
    "disbursements_bilateral_by_creditor": "DT.DIS.BLAT.CD",
}
DFO_KEYS = {
    "service": "ppg_service",
    "service_multilateral": "mlat_service",
    "service_bilateral": "blat_service",
    "principal": "ppg_principal",
    "principal_multilateral": "mlat_principal",
    "principal_bilateral": "blat_principal",
    "disbursements": "ppg_disb",
    "disbursements_multilateral": "mlat_disb",
    "disbursements_bilateral": "blat_disb",
    "stock": "ppg_stock",
    "imf_stock": "imf_stock",
    "imf_disbursements": "imf_disb",
    "imf_interest": "imf_interest",
    "imf_principal": "imf_principal",
    "service_private": "prvt_service",
    "gdp": "gdp",
    "concessional_stock": "ppg_concessional_stock",
    "grant_element": "ppg_grant_element",
    "rate_official": "inr_offt",
    "rate_private": "inr_prvt",
    "maturity_official": "mat_offt",
    "maturity_private": "mat_prvt",
    "grace_official": "gpa_offt",
    "grace_private": "gpa_prvt",
    "commitments_official": "com_offt",
    "commitments_private": "com_prvt",
}
# Readings by single creditor, kept for China's part: all Chinese creditors, and the
# bilateral (official) part.
CHINA_KEYS = {
    "service_by_creditor": "china_service",
    "principal_by_creditor": "china_principal",
    "disbursements_by_creditor": "china_disb",
    "service_bilateral_by_creditor": "china_blat_service",
    "principal_bilateral_by_creditor": "china_blat_principal",
    "disbursements_bilateral_by_creditor": "china_blat_disb",
}
IDS_NODE = "provenance/WorldBankInternationalDebtStatistics"
CHINA = "country/CHN"
IMF = "InternationalMonetaryFund"
# The reading of IMF WEO, which has no IDS series code.
GDP = "gdp"

type Collected = dict[str, dict[str, Series]]


def fetch_dfo(view: View, *, reads: Reads, ledger: Ledger) -> tuple[Panel, dict[str, Series]]:
    """Return the current IDS release and WEO GDP through the DFO, one dataset per reading.

    The result is the panel and, per ISO3, the sum of debt service over single
    creditors, for the guard. Each reading is recorded in `ledger`. Raises
    `DataError` when a dataset takes other roles than `check_roles` expects, or
    when the release's actual debt stocks do not end in the base year.
    """
    collected: Collected = {iso3: defaultdict(dict) for iso3 in ISO3}
    creditor_sums: dict[str, Series] = defaultdict(dict)

    for key in [*CODES, GDP]:
        check_roles(key, reads.definition(key))
        frame = reads.fetch(key).to_pandas()
        if key in CHINA_KEYS:
            used = by_creditor(key, frame, creditor_sums)
            put(collected, _rows(used), CHINA_KEYS[key])
        else:
            used = _with_years(frame, key)
            put(collected, _rows(used), DFO_KEYS[key])
        [version] = reads.sources[key]
        ledger.read(
            {
                "key": key,
                "code": CODES.get(key),
                "specId": version["specId"],
                "version": version["contentVersion"],
                "rows": len(used),
            }
        )
        log.info("DFO %s: %d rows used", key, len(used))

    panel = {iso3: dict(keys) for iso3, keys in collected.items()}
    check_actuals(panel, view.base, source=f"the DFO's IDS {view.ids} release")
    return panel, dict(creditor_sums)


def check_roles(key: str, definition: Mapping[str, Any]) -> None:
    """Raise `DataError` when a reading's definition binds or leaves open other roles
    than the step reads it by.

    GDP binds the place it is about. A reading by creditor binds the debtors and
    leaves `provider` open, so its rows run creditor by creditor. Every other reading,
    net transfers included, binds the debtors and leaves `provider` out, so it reads
    all creditors together; the IMF readings name the IMF through their series code.
    """
    found = (sorted(definition.get("roles") or {}), sorted(definition.get("open_roles") or ()))
    if key == GDP:
        expected = (["place"], [])
    elif key in CHINA_KEYS:
        expected = (["recipient"], ["provider"])
    else:
        expected = (["recipient"], [])
    if found != expected:
        raise DataError(
            f"the definition of {key} binds {found[0]} and leaves {found[1]} open, where "
            f"the step reads it binding {expected[0]} with {expected[1]} open."
        )


def by_creditor(key: str, frame: pd.DataFrame, creditor_sums: dict[str, Series]) -> pd.DataFrame:
    """Return China's rows of a by-creditor reading's `frame`.

    For `service_by_creditor`, also store each country-year's sum over single
    creditors in `creditor_sums`. Raises `DataError` when the IMF is among the
    creditors, since PPG debt leaves IMF credit out.
    """
    if (frame["financingProvider"] == IMF).any():
        raise DataError(f"the IMF is among the creditors in {key}.")
    rows = _with_years(frame, key)
    if key == "service_by_creditor":
        for (iso3, year), total in rows.groupby(["iso3", "year"])["value"].sum().items():
            creditor_sums[iso3][int(year)] = float(total)
    return rows[rows["financingProvider"] == CHINA]


def _with_years(frame: pd.DataFrame, key: str) -> pd.DataFrame:
    """Return the frame's rows with a value for the 58 countries, with `iso3` and `year`."""
    place = "observationAbout" if key == GDP else "financingRecipient"
    frame["iso3"] = frame[place].str.removeprefix("country/")
    # DFO writes years as text.
    frame["year"] = frame["time_period"].astype(str).astype(int)
    return frame[frame["iso3"].isin(ISO3) & frame["value"].notna()]


def _rows(frame) -> Iterable[tuple[str, int, float]]:
    """Return the (iso3, year, value) rows of a DFO frame."""
    return frame[["iso3", "year", "value"]].itertuples(index=False)


def put(collected: Collected, rows: Iterable[tuple[str, int, float]], key: str) -> None:
    """Store one value per country-year under `key`; raise `DataError` on several."""
    rows = list(rows)
    if len({(iso3, int(year)) for iso3, year, _ in rows}) < len(rows):
        raise DataError(f"the DFO returned several rows per country-year for {key}.")
    for iso3, year, amount in rows:
        collected[iso3][key][int(year)] = float(amount)


def ids_release(client: dfo.Client) -> str:
    """Return the IDS release the DFO holds, as a month and year, from its last refresh date.

    Raises `DataError` when DFO states no refresh date for the source.
    """
    node: Any = client.request("GET", "/graph/node/detail", params={"id": IDS_NODE}).json()
    licence = (node.get("documentation") or {}).get("licence") or {}
    refreshed = licence.get("last_update")
    if not refreshed:
        raise DataError(f"DFO states no last refresh date for {IDS_NODE}.")
    return date.fromisoformat(refreshed).strftime("%B %Y")
