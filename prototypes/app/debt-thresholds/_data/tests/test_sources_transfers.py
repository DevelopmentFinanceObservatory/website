"""Offline test of the net-transfers read, with the SDK stubbed."""

import copy
import json
from pathlib import Path
from types import SimpleNamespace

import pytest
from dfo.errors import NotFoundError, ServerError

from pipeline.errors import DataError
from pipeline.sources import reads as reads_module
from pipeline.sources.reads import READ_ATTEMPTS, Reads
from pipeline.sources.transfers import KEY, read_net_transfers

REFS = json.loads((Path(__file__).parent.parent / "refs.json").read_text())["data"]


def client(asked: list[str], *warned: str) -> SimpleNamespace:
    """A client whose versions carry a warning of each code in `warned`."""

    def fetch(dataset: str) -> SimpleNamespace:
        asked.append(dataset)
        return SimpleNamespace(
            ref=SimpleNamespace(members=[SimpleNamespace(dataset=dataset, version="cv_1")]),
            warnings=tuple(SimpleNamespace(code=code, message="m") for code in warned),
            to_arrow=lambda: SimpleNamespace(to_pylist=lambda: [{"value": 1.0}]),
        )

    return SimpleNamespace(fetch=fetch)


def test_read_net_transfers_reads_the_committed_dataset_and_records_its_version() -> None:
    asked: list[str] = []
    reads = Reads(client(asked), refs=REFS)
    dataset = REFS[KEY]["dataset"]
    assert read_net_transfers(reads=reads) == [{"value": 1.0}]
    assert asked == [dataset]
    assert reads.sources == {KEY: [{"specId": dataset, "contentVersion": "cv_1"}]}


def test_read_net_transfers_refuses_a_dataset_by_creditor_before_it_reads() -> None:
    asked: list[str] = []
    refs = copy.deepcopy(REFS)
    refs[KEY]["definition"]["open_roles"] = ["provider"]
    with pytest.raises(DataError, match="definition of transfers binds"):
        read_net_transfers(reads=Reads(client(asked), refs=refs))
    assert asked == []


def test_a_version_that_lacks_rows_is_refused_and_not_recorded() -> None:
    reads = Reads(client([], "coverage_below_scope", "deflator_missing_omitted"), refs=REFS)
    with pytest.raises(DataError, match="deflator_missing_omitted") as refused:
        read_net_transfers(reads=reads)
    # Coverage below the definition's is logged and refuses nothing.
    assert "coverage_below_scope" not in str(refused.value)
    assert reads.sources == {}


def test_coverage_below_the_definition_is_logged_and_read(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level("INFO", logger="pipeline")
    reads = Reads(client([], "coverage_below_scope"), refs=REFS)
    assert read_net_transfers(reads=reads) == [{"value": 1.0}]
    assert "transfers: coverage_below_scope" in caplog.text


def test_a_read_refs_json_lacks_is_refused() -> None:
    with pytest.raises(DataError, match="no read 'transfers'"):
        read_net_transfers(reads=Reads(client([]), refs={}))


BUSY = ServerError("busy", code="service_unavailable", retryable=True, retry_after=1.0)
MISSING = NotFoundError("missing", code="not_found", retryable=False)


@pytest.mark.parametrize(
    ("failures", "within", "waits", "raised"),
    [
        ([BUSY, BUSY], 600.0, [10.0, 20.0], None),
        ([BUSY] * READ_ATTEMPTS, 600.0, [10.0, 20.0, 40.0], ServerError),
        # The second wait would pass the time the attempts share.
        ([BUSY] * READ_ATTEMPTS, 25.0, [10.0], ServerError),
        ([MISSING], 600.0, [], NotFoundError),
        # The data step sets no time, so it takes each read once.
        ([BUSY], None, [], ServerError),
    ],
)
def test_a_read_that_can_succeed_later_is_taken_again_inside_its_time(
    monkeypatch: pytest.MonkeyPatch,
    failures: list[Exception],
    within: float | None,
    waits: list[float],
    raised: type[Exception] | None,
) -> None:
    slept: list[float] = []
    timeouts: list[float | None] = []
    monkeypatch.setattr(reads_module, "sleep", slept.append)
    monkeypatch.setattr(reads_module, "monotonic", lambda: sum(slept))
    left = list(failures)
    served = client([])

    def fetch(dataset: str, *, timeout: float | None = None) -> SimpleNamespace:
        timeouts.append(timeout)
        if left:
            raise left.pop(0)
        return served.fetch(dataset)

    reads = Reads(SimpleNamespace(fetch=fetch), refs=REFS, retry_within=within)
    if raised is None:
        assert read_net_transfers(reads=reads) == [{"value": 1.0}]
    else:
        with pytest.raises(raised):
            read_net_transfers(reads=reads)
    assert slept == waits
    if within is not None:
        assert timeouts == [within - sum(waits[:taken]) for taken in range(len(waits) + 1)]
