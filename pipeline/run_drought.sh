#!/usr/bin/env bash
# pipeline/run_drought.sh — daily cron: refresh public/data/drought.geojson. Each map is released Thursday 8:30 am New York; the
# Thursday 11:10 UTC run was before that and always got last week's map. Daily also covers a holiday release or a failed run
# (U.S. Drought Monitor D0–D4, newest 5 weekly releases; no key needed)
set -euo pipefail
cd "$(dirname "$0")/.."
# cron PATH has no miniconda; bare python3 there lacks the deps (2026-09-11 outage)
PY="${WILDEYE_PYTHON:-$HOME/miniconda3/bin/python3}"
exec timeout 900 "$PY" -B -m pipeline.drought --out public/data/drought.geojson
