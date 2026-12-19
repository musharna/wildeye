import hashlib
import json

import pytest
from shapely.geometry import box

from pipeline.land import LAND_ZIP_SHA256, Land, fetch_land_zip
from pipeline.tracks import (
    GROUPS,
    MARINE_GROUPS,
    apply_publication_lag,
    build_collection,
    carry_forward,
    clean,
    collect_erddap,
    collect_movebank,
    downsample,
    list_erddap_datasets,
    process_dataset,
    segment,
    select_datasets,
    species_of,
    split_antimeridian,
    split_land,
    split_marine,
    to_features,
)

H = 3600.0


def fx(t, lat, lon, cls="1", animal="A"):
    return {"t": t, "lat": lat, "lon": lon, "cls": cls, "animal": animal}


def test_species_and_selection_newest_per_species_with_exclusion():
    ids = [
        "atn_1_ribbon-seal_trajectory_20100101-20100301",
        "atn_2_ribbon-seal_trajectory_20160101-20160301",
        "atn_3_ribbon-seal_trajectory_20140101-20140301",
        "atn_4_false-killer-whale_trajectory_20130101-20130301",
    ]
    assert species_of(ids[3]) == "false-killer-whale"
    assert select_datasets(ids, 2) == [
        "atn_4_false-killer-whale_trajectory_20130101-20130301",
        "atn_3_ribbon-seal_trajectory_20140101-20140301",
        "atn_2_ribbon-seal_trajectory_20160101-20160301",
    ]
    assert select_datasets(ids, 5, exclude={"ribbon-seal"}) == [ids[3]]


def test_clean_sorts_drops_class_Z_and_impossible_speed_keeping_the_earlier_fix():
    fixes = [
        fx(2 * H, 0, 0.1),
        fx(0, 0, 0),
        fx(H, 0, 0.05),
        fx(H + 1, 5, 0, cls="Z"),
        fx(3 * H, 3.0, 0),
    ]  # last = 330 km in 1 h
    out = clean(fixes, max_speed_ms=10)
    assert [f["t"] for f in out] == [0, H, 2 * H]
    assert all(f["cls"] != "Z" for f in out)
    # positive control: a plausible fix survives
    assert len(clean([fx(0, 0, 0), fx(H, 0, 0.1)])) == 2


def test_downsample_keeps_endpoints_and_hourly_budget():
    fixes = [fx(i * 600, 0, i * 0.001) for i in range(13)]  # every 10 min for 2 h
    out = downsample(fixes, min_gap_s=H)
    assert [f["t"] for f in out] == [0, 6 * 600, 12 * 600]
    assert downsample(fixes[:2], H) == fixes[:2]


def test_segment_splits_on_long_gaps_and_antimeridian_is_split_with_crossing_points():
    fixes = [
        fx(0, 60, 179.0),
        fx(H, 60, 179.8),
        fx(2 * H, 60, -179.6),
        fx(30 * H, 61, -179.0),
    ]
    segs = segment(fixes, gap_h=24)
    assert [len(s) for s in segs] == [3, 1]
    parts = split_antimeridian(segs[0])
    assert len(parts) == 2
    assert parts[0][-1]["lon"] == 180.0 and parts[1][0]["lon"] == -180.0
    assert (
        abs(parts[0][-1]["t"] - parts[1][0]["t"]) < 1e-9
        and H < parts[0][-1]["t"] < 2 * H
    )
    assert (
        60 <= parts[0][-1]["lat"] <= 60
    )  # lat interpolated between equal lats stays 60
    # positive control: a non-crossing segment is untouched
    assert split_antimeridian([fx(0, 0, 10), fx(H, 0, 11)]) == [
        [fx(0, 0, 10), fx(H, 0, 11)]
    ]


def test_split_land_breaks_a_segment_only_at_the_steps_the_predicate_flags():
    seg = [fx(0, 0, 0), fx(H, 0, 1), fx(2 * H, 0, 2), fx(3 * H, 0, 3)]
    flagged = lambda p, f: p["lon"] == 1 and f["lon"] == 2
    assert split_land(seg, flagged) == [seg[:2], seg[2:]], (
        "a break: no crossing point is invented"
    )
    # positive control: nothing flagged, nothing split
    assert split_land(seg, lambda p, f: False) == [seg]
    assert split_land([], flagged) == []


def test_land_flags_a_step_between_two_at_sea_fixes_that_crosses_land_and_nothing_else():
    land = Land([box(0, 0, 1, 1)])  # a 1° island
    sea_w, sea_e = {"lon": -1, "lat": 0.5}, {"lon": 2, "lat": 0.5}
    assert land.crosses(sea_w, sea_e), "at sea, across the island, at sea"
    assert not land.crosses(sea_w, {"lon": 0.5, "lat": 0.5}), (
        "hauled out on the island: a real fix, kept"
    )
    assert not land.crosses({"lon": 0.5, "lat": 0.5}, sea_e), "leaving the island"
    assert not land.crosses({"lon": -1, "lat": 2}, {"lon": 2, "lat": 2}), (
        "passing north of it"
    )
    assert not Land([]).crosses(sea_w, sea_e)


def test_split_marine_splits_seals_and_whales_never_birds_and_refuses_a_marine_track_without_land():
    land = Land([box(0, 0, 1, 1)])
    seg = [fx(0, 0.5, -1), fx(H, 0.5, 2), fx(2 * H, 0.5, 3)]
    assert MARINE_GROUPS == ("whales & dolphins", "seals")
    for group in MARINE_GROUPS:
        assert split_marine([seg], group, land) == ([seg[:1], seg[1:]], 1)
    assert split_marine([seg], "birds", land) == ([seg], 0), (
        "a bird flies over the island"
    )
    assert split_marine([seg], "land mammals", None) == ([seg], 0), (
        "no land needed for land animals"
    )
    with pytest.raises(ValueError, match="land"):
        split_marine([seg], "seals", None)


def test_fetch_land_zip_keeps_only_the_pinned_file(tmp_path):
    blob = b"PK\x03\x04 a zip"
    good = hashlib.sha256(blob).hexdigest()
    path = tmp_path / "ne_10m_land.zip"
    with pytest.raises(ValueError, match="sha256"):
        fetch_land_zip(path, fetch_bytes=lambda url: blob, sha256="0" * 64)
    assert not path.exists(), "a file that is not the pinned one is never written"
    assert fetch_land_zip(path, fetch_bytes=lambda url: blob, sha256=good) == path
    assert path.read_bytes() == blob
    # cached: not fetched again, and still checked
    assert (
        fetch_land_zip(
            path, fetch_bytes=lambda url: pytest.fail("fetched again"), sha256=good
        )
        == path
    )
    with pytest.raises(ValueError, match="sha256"):
        fetch_land_zip(path, fetch_bytes=lambda url: blob, sha256="1" * 64)
    assert len(LAND_ZIP_SHA256) == 64


def test_publication_lag_and_feature_validation():
    now = 100 * 86400.0
    fixes = [fx(0, 0, 0), fx(now - 8 * 86400, 0, 1), fx(now - 1 * 86400, 0, 2)]
    kept = apply_publication_lag(fixes, 7, now)
    assert [f["t"] for f in kept] == [0, now - 8 * 86400]
    src = {"id": "atn", "name": "ATN"}
    info = {
        "species": "x",
        "sci": "X y",
        "institution": "I",
        "citation": "C",
        "license": "L",
        "url": "u",
        "title": "T",
    }
    feats = to_features(
        "d", src, info, [kept, [fx(0, 0, 0)]]
    )  # single-fix segment dropped
    assert len(feats) == 1
    p = feats[0]["properties"]
    assert (
        p["n"] == 2 and len(p["times"]) == len(feats[0]["geometry"]["coordinates"]) == 2
    )
    assert (
        p["start"] == "1970-01-01T00:00:00Z"
        and p["citation"] == "C"
        and p["license"] == "L"
    )
    json.dumps(feats)


def test_process_dataset_end_to_end_with_stubbed_erddap():
    src = {
        "id": "atn",
        "name": "ATN",
        "base": "https://x/erddap",
        "min_fixes": 3,
        "min_gap_s": H,
        "segment_gap_h": 24,
        "max_speed_ms": 10,
        "drop_location_classes": ["Z"],
        "min_age_days": 7,
    }

    def fetch(url, timeout=90):
        if "/info/" in url:
            return {
                "table": {
                    "rows": [
                        [
                            "attribute",
                            "NC_GLOBAL",
                            "animal_common_name",
                            "String",
                            "spotted seal",
                        ],
                        ["attribute", "NC_GLOBAL", "license", "String", "free"],
                        ["attribute", "NC_GLOBAL", "citation", "String", "cite me"],
                    ]
                }
            }
        rows = [
            ["A", "2018-04-20T00:00:00Z", 60.0, 179.5, "1"],
            ["A", "2018-04-20T02:00:00Z", 60.1, -179.7, "2"],
            ["A", "2018-04-20T04:00:00Z", 60.2, -179.0, "B"],
            ["A", "2018-04-20T04:30:00Z", 70.0, -170.0, "Z"],
        ]
        return {
            "table": {
                "columnNames": [
                    "deploy_id",
                    "time",
                    "latitude",
                    "longitude",
                    "location_class",
                ],
                "rows": rows,
            }
        }

    feats, st = process_dataset(
        src | {"groups": {"spotted seal": "seals"}},
        "atn_1_spotted-seal_trajectory_20180420-20180501",
        fetch,
        now=2e9,
        land=Land([]),
    )
    assert {f["properties"]["group"] for f in feats} == {"seals"}
    assert st["land_splits"] == 0
    # an island between the last two kept fixes (-179.7 and -179.0 at 60.1-60.2 N) splits the seal's second part
    islanded, st_land = process_dataset(
        src | {"groups": {"spotted seal": "seals"}},
        "atn_1_spotted-seal_trajectory_20180420-20180501",
        fetch,
        now=2e9,
        land=Land([box(-179.5, 59.0, -179.2, 61.0)]),
    )
    assert st_land["land_splits"] == 1 and st_land["segments"] == st["segments"] + 1
    assert len(islanded) == len(feats), (
        "the split-off single fix is no line, so it is dropped as before"
    )
    with pytest.raises(ValueError, match="land"):
        process_dataset(
            src | {"groups": {"spotted seal": "seals"}},
            "atn_1_spotted-seal_trajectory_20180420-20180501",
            fetch,
            now=2e9,
        )
    unmapped, _ = process_dataset(
        src,
        "atn_1_spotted-seal_trajectory_20180420-20180501",
        fetch,
        now=2e9,
        land=Land([]),
    )
    assert {f["properties"]["group"] for f in unmapped} == {None}
    assert st["raw"] == 4 and st["kept"] == 3 and st["segments"] == 2
    assert feats[0]["geometry"]["coordinates"][-1][0] == 180.0
    assert (
        feats[0]["properties"]["species"] == "spotted seal"
        and feats[0]["properties"]["license"] == "free"
    )
    few, st2 = process_dataset(
        src | {"groups": {"spotted seal": "seals"}},
        "atn_2_spotted-seal_trajectory_20180420-20180501",
        lambda u, timeout=90: (
            fetch(u)
            if "/info/" in u
            else {
                "table": {
                    "columnNames": [
                        "deploy_id",
                        "time",
                        "latitude",
                        "longitude",
                        "location_class",
                    ],
                    "rows": [],
                }
            }
        ),
        now=2e9,
        land=Land([]),
    )
    assert few == [] and st2["dropped"] == "too few fixes"


def test_list_erddap_datasets_filters_by_match():
    t = {
        "table": {
            "columnNames": ["x", "Dataset ID"],
            "rows": [
                ["", "atn_1_a_trajectory_1"],
                ["", "allDatasets"],
                ["", "atn_2_b_trajectory_2"],
            ],
        }
    }
    assert list_erddap_datasets(
        "https://x/erddap", "_trajectory_", lambda u, timeout=90: t
    ) == ["atn_1_a_trajectory_1", "atn_2_b_trajectory_2"]


def test_config_is_well_formed():
    from pathlib import Path

    cfg = json.loads((Path(__file__).parents[1] / "tracks.json").read_text())
    for s in cfg:
        for k in (
            "id",
            "kind",
            "name",
            "base",
            "match",
            "max_per_species",
            "min_fixes",
            "min_age_days",
        ):
            assert k in s, k


DAY = 86400.0
NOW = 1_790_000_000.0  # 2026-09-21


def _feat(dataset, group="birds", species="white stork"):
    return {
        "type": "Feature",
        "geometry": {"type": "LineString", "coordinates": [[0, 0], [1, 1]]},
        "properties": {
            "dataset": dataset,
            "species": species,
            "group": group,
            "source": "movebank",
        },
    }


def _prev(fetched_days_ago):
    iso = (
        __import__("datetime")
        .datetime.fromtimestamp(
            NOW - fetched_days_ago * DAY, __import__("datetime").UTC
        )
        .strftime("%Y-%m-%dT%H:%M:%SZ")
    )
    return {
        "datasets": {
            "mb:7": {"kept": 3, "fetched_at": iso},
            "mb:8": {"kept": 1, "fetched_at": iso},
        },
        "features": [_feat("mb:7:a"), _feat("mb:7:b"), _feat("mb:8:a"), _feat("atn_1")],
    }


def test_carry_forward_reuses_the_last_good_copy_up_to_28_days_then_drops():
    feats, st, fail = carry_forward("mb:7", _prev(7), NOW, "URLError(timeout)")
    assert [f["properties"]["dataset"] for f in feats] == ["mb:7:a", "mb:7:b"], (
        "only this study's features, not mb:8 or ATN"
    )
    assert (
        st["carried"] is True
        and st["fetched_at"] == _prev(7)["datasets"]["mb:7"]["fetched_at"]
    ), "age keeps counting from the real fetch"
    assert fail == {"error": "URLError(timeout)", "carried_from": st["fetched_at"]}
    stale, _, fail2 = carry_forward("mb:7", _prev(29), NOW, "E")
    assert stale == [] and "older than 28" in fail2["dropped"] and fail2["error"] == "E"
    none, _, fail3 = carry_forward("mb:7", None, NOW, "E")
    assert none == [] and "no previous" in fail3["dropped"]
    unaged, _, fail4 = carry_forward(
        "mb:7",
        {"datasets": {"mb:7": {"kept": 3}}, "features": [_feat("mb:7:a")]},
        NOW,
        "E",
    )
    assert unaged == [] and "no previous" in fail4["dropped"]


def test_collect_movebank_retries_once_at_the_end_then_carries():
    calls = []

    def process(src, study, now=None):
        calls.append(study["id"])
        if study["id"] == 7 and calls.count(7) == 1:
            raise TimeoutError("blip")  # fails once, retry succeeds
        if study["id"] == 8:
            raise TimeoutError("down")  # fails twice → carried
        return [_feat(f"mb:{study['id']}:x")], {"kept": 2}

    src = {"id": "movebank", "studies": [{"id": 7}, {"id": 8}, {"id": 9}]}
    feats, per, fails = collect_movebank(
        src, src["studies"], _prev(7), NOW, process, sleep=0, retry_pause=0
    )
    assert calls == [7, 8, 9, 7, 8], (
        "one pass, then one retry each for the failures, at the end"
    )
    assert sorted({f["properties"]["dataset"] for f in feats}) == [
        "mb:7:x",
        "mb:8:a",
        "mb:9:x",
    ]
    assert (
        per["mb:7"]["fetched_at"] == per["mb:9"]["fetched_at"] == "2026-09-21T14:13:20Z"
        and per["mb:8"]["carried"] is True
    )
    assert (
        set(fails) == {"mb:8"}
        and fails["mb:8"]["error"] == "TimeoutError('down')"
        and "carried_from" in fails["mb:8"]
    )


def test_licence_refusal_is_not_an_error_and_is_never_carried():
    def process(src, study, now=None):
        return [], {"dropped": "licence CC_BY_NC not in ('CC_0', 'CC_BY')"}

    src = {"id": "movebank", "studies": [{"id": 7}]}
    feats, per, fails = collect_movebank(
        src, src["studies"], _prev(1), NOW, process, sleep=0, retry_pause=0
    )
    assert feats == [] and fails == {} and "CC_BY_NC" in per["mb:7"]["dropped"]


def test_build_collection_groups_and_byte_cap():
    feats = [_feat("mb:7:a", "birds"), _feat("atn_1", "seals", "harbor seal")]
    gj = build_collection(
        [{"id": "a", "name": "A", "base": "b"}], feats, {}, {}, max_bytes=10_000
    )
    assert gj["groups"] == ["seals", "birds"] and gj["groups"] == [
        g for g in GROUPS if g in ("seals", "birds")
    ]
    assert gj["species"] == ["harbor seal", "white stork"]
    with pytest.raises(SystemExit, match="no group.*harbor seal"):
        build_collection(
            [],
            [feats[0], _feat("atn_1", None, "harbor seal")],
            {},
            {},
            max_bytes=10_000,
        )
    with pytest.raises(SystemExit, match="no group.*hare"):
        build_collection([], [_feat("x", "rodents", "hare")], {}, {}, max_bytes=10_000)
    with pytest.raises(SystemExit, match="exceeds"):
        build_collection([], feats, {}, {}, max_bytes=200)
    with pytest.raises(SystemExit, match="no tracks"):
        build_collection([], [], {}, {}, max_bytes=10_000)


def test_config_groups_windows_and_caps():
    from pathlib import Path

    from pipeline.movebank import study_window

    cfg = {
        s["id"]: s
        for s in json.loads((Path(__file__).parents[1] / "tracks.json").read_text())
    }
    assert set(cfg["atn"]["groups"].values()) <= set(GROUPS)
    mb = cfg["movebank"]
    assert "days" not in mb, "the window is per study (A38)"
    assert mb["max_individuals"] == 12
    ids = [st["id"] for st in mb["studies"]]
    assert len(ids) == len(set(ids)) == 13
    for st in mb["studies"]:
        assert st["group"] in GROUPS, st["id"]
        study_window(st, NOW)  # raises on a bad window


def test_a_study_that_yields_no_tracks_is_flagged_not_silent():
    def process(src, study, now=None):
        if study["id"] == 7:
            return [], {"kept": 0, "window": ["2026-07-28", None]}
        return [_feat("mb:9:x")], {"kept": 2}

    src = {"id": "movebank", "studies": [{"id": 7}, {"id": 9}]}
    feats, _per, fails = collect_movebank(
        src, src["studies"], None, NOW, process, sleep=0, retry_pause=0
    )
    assert (
        set(fails) == {"mb:7"}
        and "no tracks" in fails["mb:7"]["empty"]
        and "2026-07-28" in fails["mb:7"]["empty"]
    )
    assert [f["properties"]["dataset"] for f in feats] == [
        "mb:9:x"
    ] and "mb:9" not in fails


def test_movebank_phase_has_a_time_budget_so_a_hanging_outage_still_ends_in_carry():
    # live 2026-09-25: a blackholed network made every attempt hang its full 120 s timeout, so 13 studies x 2
    # attempts would pass run_tracks.sh's 3000 s guard and the run would die before writing anything
    clock = [0.0]
    calls = []

    def hang(src, study, now=None):
        calls.append(study["id"])
        clock[0] += 120
        raise TimeoutError("timed out")

    studies = [{"id": i} for i in (7, 8, 9, 10)]
    prev = _prev(7)
    prev["datasets"] |= {
        f"mb:{i}": {"kept": 1, "fetched_at": prev["datasets"]["mb:7"]["fetched_at"]}
        for i in (9, 10)
    }
    prev["features"] += [_feat("mb:9:a"), _feat("mb:10:a")]
    feats, _per, fails = collect_movebank(
        {"id": "movebank"},
        studies,
        prev,
        NOW,
        hang,
        sleep=0,
        retry_pause=0,
        budget_s=250,
        clock=lambda: clock[0],
    )
    assert calls == [7, 8, 9], (
        "attempts stop once 250 s are spent (the one in flight finishes)"
    )
    assert set(fails) == {"mb:7", "mb:8", "mb:9", "mb:10"} and all(
        "carried_from" in f for f in fails.values()
    )
    assert (
        "budget" in fails["mb:10"]["error"] and "TimeoutError" in fails["mb:7"]["error"]
    )
    assert sorted({f["properties"]["dataset"] for f in feats}) == [
        "mb:10:a",
        "mb:7:a",
        "mb:7:b",
        "mb:8:a",
        "mb:9:a",
    ]
    # positive control: a healthy phase under budget attempts every study once
    calls.clear()
    clock[0] = 0.0

    def ok(src, study, now=None):
        calls.append(study["id"])
        clock[0] += 10
        return [_feat(f"mb:{study['id']}:x")], {"kept": 1}

    _, _, fails2 = collect_movebank(
        {"id": "movebank"},
        studies,
        None,
        NOW,
        ok,
        sleep=0,
        retry_pause=0,
        budget_s=250,
        clock=lambda: clock[0],
    )
    assert calls == [7, 8, 9, 10] and fails2 == {}


def _atn_prev(generated_days_ago, fetched_days_ago=None):
    def iso(d):
        return (
            __import__("datetime")
            .datetime.fromtimestamp(NOW - d * DAY, __import__("datetime").UTC)
            .strftime("%Y-%m-%dT%H:%M:%SZ")
        )

    def atn(d):
        f = _feat(d, "seals", "harbor seal")
        return f | {"properties": f["properties"] | {"source": "atn"}}

    st = {"kept": 4} | (
        {"fetched_at": iso(fetched_days_ago)} if fetched_days_ago is not None else {}
    )
    return {
        "generated_at": iso(generated_days_ago),
        "datasets": {"atn_1": st, "atn_2": dict(st)},
        "features": [atn("atn_1"), atn("atn_1"), atn("atn_2"), _feat("mb:7:a")],
    }


def test_an_erddap_source_that_cannot_be_listed_is_carried_not_fatal_and_a_live_one_is_fetched():
    """2026-12-14: atn.ioos.us/erddap answered 404 and the whole tracks run died before Movebank."""
    src = {
        "id": "atn",
        "base": "https://example.invalid/erddap",
        "match": "_trajectory_",
        "max_per_species": 2,
    }

    def dead(base, match):
        raise OSError("HTTP Error 404: Not Found")

    feats, per, fails, ok = collect_erddap(
        src, _atn_prev(7), NOW, list_datasets=dead, sleep=0
    )
    assert ok is False
    assert [f["properties"]["dataset"] for f in feats] == ["atn_1", "atn_1", "atn_2"], (
        "this source's tracks only, never Movebank's"
    )
    assert per["atn_1"]["carried"] is True and set(fails) == {"atn_1", "atn_2"}
    assert (
        fails["atn_1"]["error"] == "OSError('HTTP Error 404: Not Found')"
        and fails["atn_1"]["carried_from"] == _atn_prev(7)["generated_at"]
    )

    # positive control: a source that lists fetches fresh, stamps the fetch time, carries nothing
    def live(base, match):
        return ["atn_9_harbor-seal_trajectory_2025"]

    seen_now = []

    def proc(s, d, now=None, land=None):
        seen_now.append(now)
        return [_feat(d, "seals", "harbor seal")], {
            "raw": 9,
            "kept": 5,
            "species": "harbor seal",
        }

    feats2, per2, fails2, ok2 = collect_erddap(
        src, _atn_prev(7), NOW, list_datasets=live, process=proc, sleep=0
    )
    assert (
        ok2 is True
        and fails2 == {}
        and [f["properties"]["dataset"] for f in feats2]
        == ["atn_9_harbor-seal_trajectory_2025"]
    )
    assert (
        per2["atn_9_harbor-seal_trajectory_2025"]["fetched_at"]
        == "2026-09-21T14:13:20Z"
        and "carried" not in per2["atn_9_harbor-seal_trajectory_2025"]
    )
    assert seen_now == [NOW], (
        "the run's clock reaches the fetch (publication lag), not wall time"
    )


def test_a_carried_erddap_source_ages_from_its_real_fetch_and_drops_after_28_days():
    src = {"id": "atn", "base": "b", "match": "_trajectory_", "max_per_species": 2}

    def dead(base, match):
        raise OSError("down")

    # an older file has no fetched_at for ERDDAP datasets: its generated_at is the fetch time
    feats, per, _, _ = collect_erddap(
        src, _atn_prev(29), NOW, list_datasets=dead, sleep=0
    )
    assert feats == [] and per == {}
    # a carried copy keeps its real fetch time even though the file it sits in was written yesterday
    feats2, _, fails2, _ = collect_erddap(
        src, _atn_prev(1, fetched_days_ago=29), NOW, list_datasets=dead, sleep=0
    )
    assert feats2 == [] and "older than 28" in fails2["atn_1"]["dropped"]
    feats3, per3, _, _ = collect_erddap(
        src, _atn_prev(1, fetched_days_ago=27), NOW, list_datasets=dead, sleep=0
    )
    assert (
        len(feats3) == 3
        and per3["atn_1"]["fetched_at"]
        == _atn_prev(1, 27)["datasets"]["atn_1"]["fetched_at"]
    )
    # nothing on record: nothing carried, and the failure still says so
    feats4, _, fails4, ok4 = collect_erddap(src, None, NOW, list_datasets=dead, sleep=0)
    assert (
        feats4 == []
        and ok4 is False
        and fails4
        == {
            "atn": {
                "error": "OSError('down')",
                "dropped": "no previous good fetch on record",
            }
        }
    )


def test_main_writes_the_file_then_fails_naming_a_source_that_could_not_be_listed(
    tmp_path, monkeypatch
):
    import pipeline.land
    import pipeline.tracks as tr

    monkeypatch.setattr(pipeline.land, "load_land", lambda cache: None)

    def stub(listed):
        def collect(src, prev, now, **kw):
            fails = {} if listed else {"atn_1": {"error": "E", "carried_from": "x"}}
            return (
                [_feat("atn_1", "seals", "harbor seal")],
                {"atn_1": {"kept": 1}},
                fails,
                listed,
            )

        return collect

    out = tmp_path / "tracks.geojson"
    argv = ["--out", str(out), "--sources", "atn", "--sleep", "0"]
    monkeypatch.setattr(tr, "collect_erddap", stub(False))
    with pytest.raises(SystemExit, match=r"\['atn'\] could not be listed"):
        tr.main(argv)
    written = json.loads(out.read_text())
    assert [f["properties"]["dataset"] for f in written["features"]] == ["atn_1"], (
        "written before failing"
    )
    assert written["failures"] == {"atn_1": {"error": "E", "carried_from": "x"}}
    out.unlink()
    monkeypatch.setattr(
        tr, "collect_erddap", stub(True)
    )  # positive control: a listed source ends clean
    tr.main(argv)
    assert json.loads(out.read_text())["failures"] == {}
