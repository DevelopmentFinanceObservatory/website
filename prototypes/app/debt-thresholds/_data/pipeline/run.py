"""The command line entry point of the data step: reads the sources and writes the files git keeps.

`main` is the only place that reads the clock, opens the HTTP clients, sets up
logging or exits. Every DFO read is a dataset refs.json names, at its latest
version (`pipeline.sources.reads`). A plain run takes the US rate and IDA status
reference.json holds; `--refresh` reads the current view's again and writes the
file once every check passes. `--out` writes into another folder, for a trial run.

The step builds both base years, so a refresh keeps only inputs that pass every
check, but commits only what comes from outside DFO: the 2024 view, whose IDS
release the DFO does not hold, and the inputs the page's build needs beside its
DFO reads. The build makes the 2025 view from the latest data DFO holds
(`pipeline.stored`). The step writes, into the output folder:

- `coverage.md`: the countries by series for the 2024 view, the creditor-group
  guard and the lending-terms fallback. The run returns 1 when more than
  `MAX_MISSING` countries lack a core series in it.
- `thresholds-2024.json`: an envelope whose `data` is the 2024 view as
  `pipeline.build.view_data` shapes it; the page merges it with the built 2025
  view into `ThresholdsData` (`types.ts`).
- `inputs-2024.json`: an envelope whose `data` maps ISO3 code to the `inputs`
  dict `pipeline.project.project_service` takes for 2024, shaped as that
  module's docstring describes. Two keys are extra: `contracted_disbursements`,
  the IDS projected disbursements on commitments already made, by creditor
  group, from the base year + 1 to the end year; and `projection_error`, the
  message `project_service` raised for the country, or null.
- `weo-2025.json`: the IMF WEO series of the 2025 view, by ISO3 code, series key
  and year, which the build reads beside the DFO.
- `reference.json`: the US rate and IDA status each view is built on. A refresh
  keeps the archived view's values, so the 2024 view does not move.
- the page's transfers parity fixture (`TRANSFERS_FIXTURE`): real net-transfers
  rows and `pipeline.transfers`' output for them, for the page's parity test.
  A run with `--out` writes it into that folder.

refs.json, which holds each read's dataset, is written by hand: a change of a
definition is a change of the dataset (README.md, "Register a dataset"). Each other
JSON file in `_data` names its sources in `provenance.outside`,
which `pnpm check:data` requires of a build-read page.

IDS projects service on all commitments already made, including the parts not
yet disbursed, and projects the disbursements of those parts. The schedule in
`contracted` therefore covers loans whose disbursements also fund part of each
year's need; `contracted_disbursements` carries them for the projection to net.
"""

import argparse
import json
import logging
import sys
from collections.abc import Mapping, Sequence
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

import dfo
import httpx

from pipeline.build import assemble_view, view_data
from pipeline.config import MAX_MISSING, Paths, View, views
from pipeline.coverage import listed, render_coverage
from pipeline.errors import DataError
from pipeline.output import write_envelope, write_text
from pipeline.provenance import Ledger, base_provenance, outside_provenance, utc_stamp
from pipeline.sources.dfo_api import fetch_dfo, ids_release
from pipeline.sources.ids_bulk import load_ids
from pipeline.sources.reads import Reads
from pipeline.sources.reference import (
    Snapshot,
    load_capacity,
    record_reference,
    snapshot_values,
    view_snapshots,
)
from pipeline.sources.transfers import read_net_transfers
from pipeline.sources.weo import WEO_SERIES, load_weo
from pipeline.transfers import (
    countries_without_values,
    parity_fixture,
    parse_groups,
    transfers_by_country,
)

log = logging.getLogger("pipeline")

# How often DFO's client sends a refused request again, as the page's build does.
MAX_RETRIES = 8

# The page's transfers parity test reads this fixture, outside `_data`, so
# `pnpm check:data` does not take its DFO rows for page data.
TRANSFERS_FIXTURE = Paths.default().out.parent / "_lib" / "fixtures" / "transfers-parity.json"

QUERIES = {
    "reference.json": (
        "debt-thresholds reference reads: FRED GS10 and World Bank lending categories by base year"
    ),
    "thresholds": (
        "External public debt (PPG, and IMF credit for service): stock, service, principal "
        "and disbursements by creditor group, GDP and revenue, for the 58 countries in "
        "FDL's March 2026 note, base year {base}, on the releases FDL used"
    ),
    "inputs": "The projection inputs of each of the 58 countries, base year {base}",
    "weo": "IMF WEO series of the 58 countries for base year {base}: {series}",
    "fixture": (
        "Net-transfers rows of seven countries, one without rows, from the transfers dataset, with "
        "pipeline.transfers' output for them"
    ),
}


def main(argv: Sequence[str] | None = None) -> int:
    """Run the data step and return the process exit code."""
    parser = argparse.ArgumentParser(description="Build the debt-thresholds data files.")
    parser.add_argument("--out", type=Path, help="output folder (default _data)")
    parser.add_argument(
        "--only", choices=("thresholds", "transfers"), help="build one part of the step's files"
    )
    parser.add_argument(
        "--refresh", action="store_true", help="read the US rate and IDA status again"
    )
    args = parser.parse_args(argv)
    if args.only and args.refresh:
        # reference.json carries the `retrieved` stamp of every output, so a refresh
        # rebuilds them all.
        parser.error("--only builds on the committed reference data; refresh without it")
    committed_dir = Paths.default().out
    out = args.out or committed_dir
    fixture = TRANSFERS_FIXTURE if out == committed_dir else out / TRANSFERS_FIXTURE.name

    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(logging.Formatter("fetch.py: %(message)s"))
    log.handlers[:] = [handler]
    log.setLevel(logging.INFO)
    log.propagate = False

    out.mkdir(parents=True, exist_ok=True)
    try:
        refs = read_data(committed_dir / "refs.json")
        if refs is None:
            raise DataError("refs.json is missing.")
        reference = read_data(committed_dir / "reference.json")
        if args.refresh:
            retrieved = utc_stamp(datetime.now(UTC))
        elif reference is None:
            raise DataError("reference.json is missing; run with --refresh.")
        else:
            retrieved = read_retrieved(committed_dir / "reference.json")
        today = date.fromisoformat(retrieved[:10])

        with (
            dfo.Client(timeout=900.0, max_retries=MAX_RETRIES, data_api="v2") as dfo_client,
            httpx.Client() as client,
        ):
            reads = Reads(dfo_client, refs=refs)
            release = ids_release(dfo_client)
            both = views(today, current_ids=release)
            snapshots = view_snapshots(
                both,
                (reference or {}).get("views", {}),
                refresh=args.refresh,
                client=client,
                today=today,
            )
            code = 0
            if args.only != "transfers":
                code = build_thresholds(
                    out,
                    reads=reads,
                    client=client,
                    snapshots=snapshots,
                    ids=release,
                    retrieved=retrieved,
                )
            if args.only != "thresholds":
                build_transfer_fixture(fixture, reads=reads, retrieved=retrieved)
    except DataError as error:
        print(f"fetch.py: {error}", file=sys.stderr)
        return 1

    if args.refresh:
        if code != 0:
            print("fetch.py: the checks failed, so reference.json is unchanged.", file=sys.stderr)
            return code
        write_reference(out, snapshots=snapshots, both=both, retrieved=retrieved)
    if out != committed_dir:
        log.info("wrote the outputs into %s.", out)
    return code


def read_data(path: Path) -> Any:
    """Return the `data` of a committed envelope, or None when the file is not there."""
    return json.loads(path.read_text())["data"] if path.exists() else None


def read_retrieved(path: Path) -> str:
    """Return the `provenance.retrieved` stamp of a committed envelope."""
    return json.loads(path.read_text())["provenance"]["retrieved"]


def write_reference(
    out: Path, *, snapshots: Mapping[str, Snapshot], both: Sequence[View], retrieved: str
) -> None:
    """Write reference.json, the US rate and IDA status each view is built on."""
    ledger = Ledger()
    for view in both:
        record_reference(ledger, view, snapshots[str(view.base)])
    write_envelope(
        out / "reference.json",
        outside_provenance(
            ledger.preloads,
            sdk_version=dfo.__version__,
            query=QUERIES["reference.json"],
            retrieved=retrieved,
        ),
        {"views": dict(snapshots)},
    )


def build_thresholds(
    out: Path,
    *,
    reads: Reads,
    client: httpx.Client,
    snapshots: Mapping[str, Snapshot],
    ids: str,
    retrieved: str,
) -> int:
    """Build both views and write the 2024 view's files and the 2025 view's WEO series.

    Return the exit code: 1 when more than `MAX_MISSING` countries lack a core
    series in the 2024 view, which the page falls back to.
    """
    today = date.fromisoformat(retrieved[:10])
    defaults = Paths.default()
    paths = Paths(out=out, cache=defaults.cache)
    archived, current = views(today, current_ids=ids)
    notes = Ledger()
    capacity = load_capacity(defaults.out / "capacity.csv", ledger=notes)

    def assemble(view: View, ledger: Ledger, weo_ledger: Ledger, *, use_dfo: bool):
        snapshot = snapshots[str(view.base)]
        us_rate, ida = snapshot_values(snapshot)
        record_reference(ledger, view, snapshot)
        if use_dfo:
            panel, creditor_sums = fetch_dfo(view, reads=reads, ledger=ledger)
        else:
            panel, creditor_sums = load_ids(view, paths=paths, client=client, ledger=ledger), {}
        weo = load_weo(view, ledger=weo_ledger)
        built = assemble_view(
            view,
            panel,
            creditor_sums=creditor_sums,
            weo=weo,
            us_rate=us_rate,
            ida=ida,
            capacity=capacity,
        )
        return built, weo

    old_ledger = Ledger()
    old, _ = assemble(archived, old_ledger, old_ledger, use_dfo=False)
    old_ledger.preload(
        {
            "name": "IMF-World Bank debt sustainability analyses, as capacity.csv records them",
            "baseYear": archived.base,
            "source": "capacity.csv",
        }
    )
    # The current view is built for its checks, so a refresh keeps only inputs that
    # pass them; the page's build makes it again from the latest data DFO holds.
    weo_ledger = Ledger()
    new, weo = assemble(current, Ledger(), weo_ledger, use_dfo=True)

    write_text(
        out / "coverage.md",
        render_coverage(
            {archived.base: old.coverage},
            {archived.base: old.missing},
            checks={archived.base: old.check},
            notes=notes.notes,
            views=(archived,),
            today=today,
        ),
    )
    sdk = dfo.__version__

    def provenance(ledger: Ledger, query: str) -> dict:
        return outside_provenance(
            ledger.preloads, sdk_version=sdk, query=query, retrieved=retrieved
        )

    base = archived.base
    write_envelope(
        out / f"thresholds-{base}.json",
        provenance(old_ledger, QUERIES["thresholds"].format(base=base)),
        view_data(archived, old.bases),
    )
    write_envelope(
        out / f"inputs-{base}.json",
        provenance(old_ledger, QUERIES["inputs"].format(base=base)),
        old.inputs,
    )
    write_envelope(
        out / f"weo-{current.base}.json",
        provenance(
            weo_ledger,
            QUERIES["weo"].format(base=current.base, series=", ".join(WEO_SERIES.values())),
        ),
        {
            iso3: {key: series_json(keys.get(key, {})) for key in WEO_SERIES}
            for iso3, keys in weo.items()
        },
    )
    log.info(
        "wrote coverage.md, thresholds-%d.json, inputs-%d.json, weo-%d.json.",
        base,
        base,
        current.base,
    )
    log.info(
        "the %d view, which the build makes again: %s",
        current.base,
        listed("countries lacking a core series", new.missing).removeprefix("- "),
    )

    if len(old.missing) > MAX_MISSING:
        print(
            f"fetch.py: {len(old.missing)} countries lack a core series in {base}: "
            f"{', '.join(old.missing)}.",
            file=sys.stderr,
        )
        return 1
    return 0


def series_json(values: Mapping[int, float]) -> dict[str, float]:
    """Return a series by year with the years as JSON keys, oldest first."""
    return {str(year): values[year] for year in sorted(values)}


def build_transfer_fixture(path: Path, *, reads: Reads, retrieved: str) -> None:
    """Read the transfers dataset and write the page's parity fixture from groups.csv and it."""
    with (Paths.default().out / "groups.csv").open(newline="") as lines:
        members = parse_groups(lines)
    rows = read_net_transfers(reads=reads)
    years, countries = transfers_by_country(rows, members)
    path.parent.mkdir(parents=True, exist_ok=True)
    write_envelope(
        path,
        base_provenance(sdk_version=dfo.__version__, query=QUERIES["fixture"], retrieved=retrieved),
        parity_fixture(rows, members),
    )
    missing = countries_without_values(countries)
    log.info("net transfers: %d countries, %d-%d.", len(countries), years[0], years[-1])
    log.info("no IDS values: %s.", ", ".join(missing) or "none")
