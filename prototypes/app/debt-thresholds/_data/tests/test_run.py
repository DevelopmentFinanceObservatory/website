"""Offline tests of `main`'s order: checks, then the reference data."""

import importlib
import sys
from contextlib import nullcontext
from pathlib import Path
from types import SimpleNamespace

import pytest

from pipeline.errors import DataError

events: list[str] = []


@pytest.fixture
def run(monkeypatch) -> SimpleNamespace:
    """`pipeline.run` with the SDK, the network reads and the builds stubbed.

    The module imports httpx, which the test environment lacks, so it is imported
    afresh over a stub and dropped again after the test. Its `outcome` sets the
    checks' result.
    """
    monkeypatch.setitem(sys.modules, "httpx", SimpleNamespace(Client=object))
    monkeypatch.delitem(sys.modules, "pipeline.run", raising=False)
    module = importlib.import_module("pipeline.run")
    monkeypatch.setitem(sys.modules, "pipeline.run", module)
    events.clear()
    outcome: dict = {"code": 0, "raise": None}

    def build_thresholds(out: Path, **_: object) -> int:
        events.append("thresholds")
        if outcome["raise"]:
            raise DataError(outcome["raise"])
        return outcome["code"]

    def write_reference(out: Path, **_: object) -> None:
        events.append(f"reference into {out}")

    stubs = {
        "dfo": SimpleNamespace(Client=lambda **_: nullcontext(object()), __version__="0.12.0"),
        "httpx": SimpleNamespace(Client=lambda: nullcontext(object())),
        "ids_release": lambda client: "November 2026",
        "view_snapshots": lambda *_, **__: {},
        "build_thresholds": build_thresholds,
        "build_transfer_fixture": lambda *_, **__: events.append("transfers"),
        "write_reference": write_reference,
    }
    for name, stub in stubs.items():
        monkeypatch.setattr(module, name, stub)
    return SimpleNamespace(main=module.main, outcome=outcome)


def test_refresh_writes_the_reference_data_after_the_checks(run, tmp_path: Path) -> None:
    assert run.main(["--refresh", "--out", str(tmp_path)]) == 0
    assert events == ["thresholds", "transfers", f"reference into {tmp_path}"]


@pytest.mark.parametrize("outcome", [{"code": 1}, {"raise": "actual stocks end in 2023"}])
def test_a_refresh_that_fails_its_checks_keeps_the_reference_data(run, tmp_path, outcome) -> None:
    run.outcome.update(outcome)
    assert run.main(["--refresh", "--out", str(tmp_path)]) == 1
    assert not [event for event in events if event.startswith("reference")]


def test_a_plain_run_builds_on_the_committed_reference_data(run, tmp_path: Path) -> None:
    assert run.main(["--out", str(tmp_path)]) == 0
    assert events == ["thresholds", "transfers"]


def test_a_refresh_rebuilds_every_output(run) -> None:
    with pytest.raises(SystemExit) as exit_:
        run.main(["--refresh", "--only", "transfers"])
    assert exit_.value.code == 2
    assert events == []
