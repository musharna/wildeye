#!/usr/bin/env bash
# pipeline/run_rasters.sh — daily cron: refresh public/data/rasters/*.png + rasters.json (ERDDAP ~3.5 min/product)
set -euo pipefail
cd "$(dirname "$0")/.."
# cron PATH has no miniconda; bare python3 there lacks boto3/numpy (2026-09-11 outage)
PY="${WILDEYE_PYTHON:-$HOME/miniconda3/bin/python3}"
# Copernicus Marine credentials (cmems-* products) live outside the repo
if [ -f "$HOME/.config/wildeye/env" ]; then set -a; . "$HOME/.config/wildeye/env"; set +a; fi
# 2 h: room for two products to exhaust their retries (~32 min each) plus a normal run, and the cron's 10:40 UTC
# start still ends before deploy_pages.sh at 13:00 UTC (pipeline/tests/test_run_rasters_budget.py)
exec timeout 7200 "$PY" -m pipeline.raster --out public/data
