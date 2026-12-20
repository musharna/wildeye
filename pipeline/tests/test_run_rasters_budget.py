"""run_rasters.sh's run timeout against the retry budget in pipeline.raster. On 2026-12-18 and 12-19 crw-bleaching and
oisst (coastwatch ERDDAP) spent ~25 min in retries and `timeout 1800` killed the run before 9 later products refreshed."""

import re
from pathlib import Path

import pytest

from pipeline import raster

WRAPPER = Path(__file__).resolve().parents[1] / "run_rasters.sh"
NORMAL_RUN_S = (
    20 * 60
)  # every product on a good morning: 11-19 min (cron_rasters.log, 2026-12)
# the MSI crontab (outside the repo) starts the run at 10:40 UTC and deploy_pages.sh at 13:00 UTC
DEPLOY_SLACK_S = (13 * 60 - (10 * 60 + 40)) * 60


def run_timeout_s(text: str) -> int:
    m = re.search(r"^exec timeout (\d+) ", text, re.MULTILINE)
    if not m:
        raise ValueError(
            "run_rasters.sh no longer runs the pipeline under `exec timeout N`"
        )
    return int(m.group(1))


def retry_chain_s() -> int:
    """One product whose every try fails just before the fetch deadline, with the waits between tries."""
    waits = sum(raster.RETRY_WAIT_S * a for a in range(1, raster.RETRY_ATTEMPTS))
    return raster.RETRY_ATTEMPTS * raster.FETCH_DEADLINE_S + waits


def test_run_timeout_outlasts_two_products_exhausting_retries_and_ends_before_the_deploy():
    timeout = run_timeout_s(WRAPPER.read_text())
    assert timeout >= 2 * retry_chain_s() + NORMAL_RUN_S, (timeout, retry_chain_s())
    assert timeout <= DEPLOY_SLACK_S, (timeout, DEPLOY_SLACK_S)


def test_timeout_parser_reads_the_wrapper_line_and_refuses_a_wrapper_without_one():
    assert (
        run_timeout_s('exec timeout 1800 "$PY" -m pipeline.raster --out public/data\n')
        == 1800
    )
    with pytest.raises(ValueError, match="exec timeout N"):
        run_timeout_s('exec "$PY" -m pipeline.raster --out public/data\n')
