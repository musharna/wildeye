"""Biodiversity hotspots pipeline: the pinned Zenodo zip, the 36-hotspot rule, outer limits, the land premise gate, the
budget (spec 2026-10-07-hotspots-design.md)."""

import hashlib
import io
import itertools
import json
import math
import os
import random
import re
import zipfile
from pathlib import Path

import pytest
import shapefile
from shapely import STRtree
from shapely.geometry import MultiPolygon, Point, Polygon, box, shape
from shapely.geometry.polygon import orient

from pipeline import hotspots as hs

CACHE = Path(os.environ.get("WILDEYE_CACHE", Path.home() / ".cache" / "wildeye"))
REAL_ZIP = CACHE / "hotspots" / hs.ZIP_NAME
LAND_ZIP = CACHE / "ne_10m_land.zip"


def square(i):
    """Hotspot i's synthetic land: a 1° square on the equator, 2° apart."""
    return box(i * 2, 0, i * 2 + 1, 1)


def ring_around(i):
    """An outer limit around hotspot i's square: a 1.8° box with the square cut out, as the source's outer limits
    exclude their hotspot's land."""
    return box(i * 2 - 0.4, -0.4, i * 2 + 1.4, 1.4).difference(square(i))


def area_rows(names=hs.NAMES):
    return [
        (n, "hotspot area", square(i).__geo_interface__) for i, n in enumerate(names)
    ]


def make_zip(path, rows):
    shp, shx, dbf = io.BytesIO(), io.BytesIO(), io.BytesIO()
    w = shapefile.Writer(shp=shp, shx=shx, dbf=dbf, shapeType=shapefile.POLYGON)
    w.field("NAME", "C", 45)
    w.field("Type", "C", 25)
    for name, kind, geom in rows:
        g = shape(geom)
        rings = []
        for p in getattr(g, "geoms", [g]):
            p = orient(
                p, sign=-1.0
            )  # shapefile outer rings run clockwise, holes anticlockwise
            rings.append(list(p.exterior.coords))
            rings.extend(list(h.coords) for h in p.interiors)
        w.poly(rings)
        w.record(name, kind)
    w.close()
    with zipfile.ZipFile(path, "w") as z:
        for ext, buf in (("shp", shp), ("shx", shx), ("dbf", dbf)):
            z.writestr(f"hotspots_2016_1.{ext}", buf.getvalue())
    return path


# Hotspot pairs whose areas or outer limits have vertices in the same or an adjacent 2° cell (longitude wrapping at
# ±180°), read from the built public/data/hotspots.geojson (2016.1, 2026-12-10): the pairs a viewer sees side by side.
MAP_NEIGHBOURS = (
    ("Atlantic Forest", "Cerrado"),
    ("California Floristic Province", "Madrean Pine-Oak Woodlands"),
    ("Cape Floristic Region", "Maputaland-Pondoland-Albany"),
    ("Cape Floristic Region", "Succulent Karoo"),
    ("Caribbean Islands", "Mesoamerica"),
    ("Caribbean Islands", "North American Coastal Plain"),
    ("Caribbean Islands", "Tropical Andes"),
    ("Caucasus", "Irano-Anatolian"),
    ("Caucasus", "Mediterranean Basin"),
    ("Cerrado", "Tropical Andes"),
    ("Chilean Winter Rainfall and Valdivian Forests", "Tropical Andes"),
    ("Coastal Forests of Eastern Africa", "Eastern Afromontane"),
    ("Coastal Forests of Eastern Africa", "Horn of Africa"),
    ("Coastal Forests of Eastern Africa", "Madagascar and the Indian Ocean Islands"),
    ("Coastal Forests of Eastern Africa", "Maputaland-Pondoland-Albany"),
    ("East Melanesian Islands", "New Caledonia"),
    ("East Melanesian Islands", "Polynesia-Micronesia"),
    ("Eastern Afromontane", "Horn of Africa"),
    ("Eastern Afromontane", "Maputaland-Pondoland-Albany"),
    ("Himalaya", "Indo-Burma"),
    ("Himalaya", "Mountains of Central Asia"),
    ("Himalaya", "Mountains of Southwest China"),
    ("Indo-Burma", "Mountains of Southwest China"),
    ("Indo-Burma", "Philippines"),
    ("Indo-Burma", "Sundaland"),
    ("Irano-Anatolian", "Mediterranean Basin"),
    ("Japan", "Philippines"),
    ("Japan", "Polynesia-Micronesia"),
    ("Madrean Pine-Oak Woodlands", "Mesoamerica"),
    ("Madrean Pine-Oak Woodlands", "North American Coastal Plain"),
    ("Maputaland-Pondoland-Albany", "Succulent Karoo"),
    ("Mesoamerica", "North American Coastal Plain"),
    ("Mesoamerica", "Tropical Andes"),
    ("Mesoamerica", "Tumbes-Choco-Magdalena"),
    ("New Zealand", "Polynesia-Micronesia"),
    ("Philippines", "Polynesia-Micronesia"),
    ("Philippines", "Sundaland"),
    ("Philippines", "Wallacea"),
    ("Polynesia-Micronesia", "Wallacea"),
    ("Sundaland", "Wallacea"),
    ("Tropical Andes", "Tumbes-Choco-Magdalena"),
)

# The mean Esri World Imagery colour under each hotspot: 80 random points inside its area, read from zoom-3 tiles
# (services.arcgisonline.com World_Imagery, 2026-12-10). Open sea: the Atlantic, Indian and Pacific on the 1280x800 globe.
HOTSPOT_GROUND = {
    "Atlantic Forest": (88, 94, 42),
    "California Floristic Province": (119, 108, 62),
    "Cape Floristic Region": (126, 112, 71),
    "Caribbean Islands": (79, 100, 66),
    "Caucasus": (116, 116, 66),
    "Cerrado": (100, 97, 44),
    "Chilean Winter Rainfall and Valdivian Forests": (107, 105, 67),
    "Coastal Forests of Eastern Africa": (89, 92, 50),
    "East Melanesian Islands": (35, 83, 55),
    "Eastern Afromontane": (129, 114, 61),
    "Forests of East Australia": (80, 85, 52),
    "Guinean Forests of West Africa": (63, 80, 28),
    "Himalaya": (103, 101, 60),
    "Horn of Africa": (196, 162, 121),
    "Indo-Burma": (89, 98, 51),
    "Irano-Anatolian": (187, 160, 115),
    "Japan": (60, 83, 42),
    "Madagascar and the Indian Ocean Islands": (111, 103, 53),
    "Madrean Pine-Oak Woodlands": (130, 109, 65),
    "Maputaland-Pondoland-Albany": (111, 96, 57),
    "Mediterranean Basin": (160, 141, 99),
    "Mesoamerica": (78, 88, 44),
    "Mountains of Central Asia": (170, 154, 109),
    "Mountains of Southwest China": (82, 77, 24),
    "New Caledonia": (53, 82, 58),
    "New Zealand": (83, 95, 57),
    "North American Coastal Plain": (74, 88, 41),
    "Philippines": (62, 95, 56),
    "Polynesia-Micronesia": (27, 77, 88),
    "Southwest Australia": (105, 100, 68),
    "Succulent Karoo": (185, 147, 100),
    "Sundaland": (61, 84, 38),
    "Tropical Andes": (130, 115, 63),
    "Tumbes-Choco-Magdalena": (73, 98, 54),
    "Wallacea": (53, 85, 46),
    "Western Ghats and Sri Lanka": (110, 106, 61),
}
IMAGERY_SEA = (
    (13, 91, 118),
    (24, 93, 120),
    (16, 109, 136),
    (65, 146, 159),
)  # open sea x3, shallow Java Sea (critic 21)
# the globe renders imagery lighter and greyer than the tiles: rendered = k * tile + c per sRGB channel, fitted on shots of
# the live globe; it predicts the fills critic 21 sampled from shots within 2.8-5.5 CIEDE2000
RENDER_FIT = ((0.856, 27.1), (0.735, 55.3), (0.878, 53.2))


def _lab(hexc):
    """sRGB hex -> CIELAB (D65)."""
    rgb = [int(hexc[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    r, g, b = [((c + 0.055) / 1.055) ** 2.4 if c > 0.04045 else c / 12.92 for c in rgb]
    x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047
    y = 0.2126 * r + 0.7152 * g + 0.0722 * b
    z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883
    f = [v ** (1 / 3) if v > 0.008856 else 7.787 * v + 16 / 116 for v in (x, y, z)]
    return 116 * f[1] - 16, 500 * (f[0] - f[1]), 200 * (f[1] - f[2])


def _deuteranope(hexc):
    """The colour as a deuteranope sees it (Machado, Oliveira & Fernandes 2009, severity 1)."""
    m = (
        (0.367322, 0.860646, -0.227968),
        (0.280085, 0.672501, 0.047413),
        (-0.011820, 0.042940, 0.968881),
    )
    rgb = [int(hexc[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    lin = [((c + 0.055) / 1.055) ** 2.4 if c > 0.04045 else c / 12.92 for c in rgb]
    out = [min(max(sum(k * c for k, c in zip(row, lin)), 0.0), 1.0) for row in m]
    enc = [12.92 * c if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055 for c in out]
    return "#" + "".join(f"{round(c * 255):02x}" for c in enc)


def _de2000(lab1, lab2):
    """CIEDE2000 colour difference (Sharma, Wu & Dalal 2005)."""
    (l1, a1, b1), (l2, a2, b2) = lab1, lab2
    cbar = (math.hypot(a1, b1) + math.hypot(a2, b2)) / 2
    g = 0.5 * (1 - math.sqrt(cbar**7 / (cbar**7 + 25**7)))
    a1p, a2p = (1 + g) * a1, (1 + g) * a2
    c1p, c2p = math.hypot(a1p, b1), math.hypot(a2p, b2)
    h1p = math.degrees(math.atan2(b1, a1p)) % 360 if c1p else 0.0
    h2p = math.degrees(math.atan2(b2, a2p)) % 360 if c2p else 0.0
    dh = 0.0 if c1p * c2p == 0 else (h2p - h1p + 180) % 360 - 180
    dhp = 2 * math.sqrt(c1p * c2p) * math.sin(math.radians(dh / 2))
    lbp, cbp = (l1 + l2) / 2, (c1p + c2p) / 2
    if c1p * c2p == 0:
        hbp = h1p + h2p
    elif abs(h1p - h2p) > 180:
        hbp = (h1p + h2p + 360) / 2 if h1p + h2p < 360 else (h1p + h2p - 360) / 2
    else:
        hbp = (h1p + h2p) / 2
    t = (
        1
        - 0.17 * math.cos(math.radians(hbp - 30))
        + 0.24 * math.cos(math.radians(2 * hbp))
        + 0.32 * math.cos(math.radians(3 * hbp + 6))
        - 0.20 * math.cos(math.radians(4 * hbp - 63))
    )
    rt = (
        -2
        * math.sqrt(cbp**7 / (cbp**7 + 25**7))
        * math.sin(math.radians(60 * math.exp(-(((hbp - 275) / 25) ** 2))))
    )
    sl = 1 + 0.015 * (lbp - 50) ** 2 / math.sqrt(20 + (lbp - 50) ** 2)
    sc, sh = 1 + 0.045 * cbp, 1 + 0.015 * cbp * t
    dl, dc, dhh = (l2 - l1) / sl, (c2p - c1p) / sc, dhp / sh
    return math.sqrt(dl**2 + dc**2 + dhh**2 + rt * dc * dhh)


def test_the_names_are_the_36_hotspots_each_with_its_own_colour():
    assert len(hs.NAMES) == 36 and len(set(hs.NAMES)) == 36
    assert list(hs.NAMES) == sorted(hs.NAMES)
    # the 2011 addition and the 2016.1 addition (README)
    assert {"Forests of East Australia", "North American Coastal Plain"} <= set(
        hs.NAMES
    )
    colours = [hs.colour(n) for n in hs.NAMES]
    assert len(set(colours)) == 36 and all(
        re.fullmatch(r"#[0-9a-f]{6}", c) for c in colours
    )
    # positive control for the distance: two of Sharma, Wu & Dalal's (2005) CIEDE2000 test pairs
    assert round(_de2000((50.0, 2.6772, -79.7751), (50.0, 0.0, -82.7485)), 4) == 2.0425
    assert round(_de2000((50.0, 0.0, 0.0), (50.0, -1.0, 2.0)), 4) == 2.3669
    lab = {n: _lab(hs.colour(n)) for n in hs.NAMES}
    names = list(hs.NAMES)
    # no two hotspots are near-duplicates (the golden-angle hues had 41 pairs under 10, the closest 1.8); hotspots far apart on
    # the globe are never seen side by side, so the tight bounds are for neighbours
    closest = min(
        (_de2000(lab[a], lab[b]), a, b)
        for i, a in enumerate(names)
        for b in names[i + 1 :]
    )
    assert closest[0] >= 6, closest
    assert len(MAP_NEIGHBOURS) == 41 and {n for p in MAP_NEIGHBOURS for n in p} <= set(
        names
    )
    # names next to each other in the legend differ (the legend draws the raw colours)
    legend = min((_de2000(lab[a], lab[b]), a, b) for a, b in itertools.pairwise(names))
    assert legend[0] >= 20, legend
    # and the colours span the hue circle, two or more in each 60° sector: one family of reds and violets could be told apart
    # only by lightness, so a region could not be matched to its legend swatch (critic 15)
    sectors = [0] * 6
    for L, a, b in lab.values():
        sectors[int(math.degrees(math.atan2(b, a)) % 360 // 60)] += 1
    assert min(sectors) >= 2, sectors

    # and none is pale: at 35% over imagery a light, low-chroma fill reads as haze, cloud or snow (critic 16: pale cyan
    # Madrean Pine-Oak, khaki Mountains of Southwest China)
    pale = [n for n, (L, a, b) in lab.items() if L >= 78 and math.hypot(a, b) < 40]
    assert pale == [], pale
    # nor greyed at any lightness: the chroma-30 grey-lilac Coastal Forests read as haze at 35% and still at 50% (critics 18, 19)
    grey = [n for n, (L, a, b) in lab.items() if math.hypot(a, b) < 35]
    assert grey == [], grey
    # judged as seen, blended at the app's fill opacity over the rendered imagery under each hotspot: hotspots side by side on the
    # map differ, also to a deuteranope (golden-angle hues: Philippines beside Wallacea 10.4; raw distances mispredicted it, pink
    # Coastal Forests of Eastern Africa beside violet Horn of Africa were 25.6 apart raw and one pink blended, critics 20-21), and
    # each fill shows over its own ground and does not read as sea (critic 12: blue Wallacea read as sea, olive
    # Maputaland-Pondoland-Albany vanished on brown land; critic 21: teal Wallacea read as the shallow Java Sea)
    alpha = float(
        re.search(
            r"export const FILL_ALPHA = ([0-9.]+);",
            (Path(__file__).parents[2] / "src/data/hotspots.js").read_text(),
        ).group(1)
    )
    assert alpha == 0.5
    assert set(HOTSPOT_GROUND) == set(names)

    def hexc(rgb):
        return "#" + "".join(f"{round(min(max(c, 0), 255)):02x}" for c in rgb)

    ground = {
        n: [k * g + c for g, (k, c) in zip(HOTSPOT_GROUND[n], RENDER_FIT)]
        for n in names
    }
    seen = {
        n: hexc(
            alpha * int(hs.colour(n)[i : i + 2], 16) + (1 - alpha) * g
            for i, g in zip((1, 3, 5), ground[n])
        )
        for n in names
    }
    near = min(
        (
            min(
                _de2000(_lab(seen[a]), _lab(seen[b])),
                _de2000(_lab(_deuteranope(seen[a])), _lab(_deuteranope(seen[b]))),
            ),
            a,
            b,
        )
        for a, b in MAP_NEIGHBOURS
    )
    assert near[0] >= 18, near
    for n in names:
        shows = _de2000(_lab(seen[n]), _lab(hexc(ground[n])))
        assert shows >= 17, (n, shows)
        sea = min(_de2000(_lab(seen[n]), _lab(hexc(s))) for s in IMAGERY_SEA)
        assert sea >= 17, (n, sea)
    # a strip along a coast in a sea hue reads as surf or shallow water whatever its distance from sea (critic 22: pale-blue
    # Succulent Karoo, while bluer-measuring Irano-Anatolian and Madrean Pine-Oak read as land); sea hues are 215-243
    strips = (
        "Coastal Forests of Eastern Africa",
        "North American Coastal Plain",
        "Succulent Karoo",
    )
    watery = [
        n
        for n in strips
        if 180 <= math.degrees(math.atan2(lab[n][2], lab[n][1])) % 360 <= 300
    ]
    assert watery == [], watery
    with pytest.raises(ValueError, match="'Amazonia' is not one of the 36 hotspots"):
        hs.colour("Amazonia")


def test_build_writes_each_area_with_its_unsimplified_area_and_each_outer_limit_in_its_hotspots_colour():
    first, second = hs.NAMES[0], hs.NAMES[1]
    islet = box(
        0.5, 3, 0.52, 3.02
    )  # 0.0004 deg²: under min_area, so dropped from the drawing but not from the area
    rows = area_rows()
    rows[0] = (
        first,
        "hotspot area",
        MultiPolygon([square(0), islet]).__geo_interface__,
    )
    # rows in reverse name order: the output is sorted by name, not kept in the file's order
    rows = rows[::-1] + [
        (second, "outer limit", ring_around(1).__geo_interface__),
        (first, "outer limit", ring_around(0).__geo_interface__),
    ]
    feats, counts = hs.build(rows, tol=0.0001, min_area=0.001)
    assert counts["areas"] == 36 and counts["outer_limits"] == 2
    kinds = [(f["properties"]["kind"], f["properties"]["name"]) for f in feats]
    assert kinds == [("area", n) for n in hs.NAMES] + [
        ("outer", first),
        ("outer", second),
    ]
    a0 = feats[0]["properties"]
    assert (
        a0["color"] == hs.colour(first)
        and feats[36]["properties"]["color"] == a0["color"]
    )
    one = feats[1]["properties"]["area_km2"]
    assert one == pytest.approx(12364, rel=0.002), "a 1° square on the equator"
    assert a0["area_km2"] == pytest.approx(one * 1.0004, abs=2), (
        "the islet counts in the area"
    )
    assert shape(feats[0]["geometry"]).geom_type == "Polygon", "but is not drawn"
    assert "area_km2" not in feats[36]["properties"], (
        "an outer limit is not part of the hotspot: no area"
    )
    outer = shape(feats[36]["geometry"])
    assert outer.covers(Point(-0.2, 0.5)) and not outer.covers(Point(0.5, 0.5)), (
        "the hotspot's land stays a hole"
    )


def test_anything_but_the_36_areas_once_each_stops_the_build():
    rows = area_rows()
    assert hs.build(rows)[1]["areas"] == 36  # positive control
    with pytest.raises(ValueError, match=r"hotspot areas missing: \['Japan'\]"):
        hs.build([r for r in rows if r[0] != "Japan"])
    with pytest.raises(ValueError, match="'Japan' hotspot area appears twice"):
        hs.build(rows + [r for r in rows if r[0] == "Japan"])
    with pytest.raises(ValueError, match="'Amazonia' is not one of the 36 hotspots"):
        hs.build(rows + [("Amazonia", "hotspot area", square(40).__geo_interface__)])
    with pytest.raises(ValueError, match="'Amazonia' is not one of the 36 hotspots"):
        hs.build(
            rows + [("Amazonia", "outer limit", ring_around(40).__geo_interface__)]
        )
    with pytest.raises(ValueError, match="'Japan' outer limit appears twice"):
        hs.build(
            rows + [("Japan", "outer limit", ring_around(0).__geo_interface__)] * 2
        )
    with pytest.raises(
        ValueError,
        match="'Japan': type 'buffer' is neither 'hotspot area' nor 'outer limit'",
    ):
        hs.build(rows + [("Japan", "buffer", ring_around(0).__geo_interface__)])


def test_a_hotspot_part_wider_than_cesium_draws_is_cut_but_an_outer_limit_is_kept_whole():
    wide = box(-170, 10, -60, 20)  # 110° of longitude
    rows = area_rows()
    rows[5] = (hs.NAMES[5], "hotspot area", wide.__geo_interface__)
    rows.append(
        (
            hs.NAMES[5],
            "outer limit",
            box(-171, 9, -59, 21).difference(wide).__geo_interface__,
        )
    )
    feats, _ = hs.build(rows, tol=0.0001, min_area=0.0001)
    cut = shape(feats[5]["geometry"])
    assert [round(p.bounds[0]) for p in cut.geoms] == [-170, -90], (
        "cut at -90°, a multiple of 90° from -180°"
    )
    assert cut.symmetric_difference(wide).area < 1e-9
    assert shape(feats[36]["geometry"]).geom_type == "Polygon", (
        "an outline needs no cut: a cut would draw as a limit"
    )
    assert shape(feats[4]["geometry"]).equals(square(4)), (
        "positive control: a 1° hotspot is kept whole"
    )


def test_an_invalid_source_shape_is_repaired_before_its_area_is_taken():
    # a bowtie: as given, its two lobes cancel in the ring area; repaired, they are two triangles of 0.25 deg² each
    bowtie = {
        "type": "Polygon",
        "coordinates": [[[0, 0], [1, 1], [1, 0], [0, 1], [0, 0]]],
    }
    rows = area_rows()
    rows[0] = (hs.NAMES[0], "hotspot area", bowtie)
    feats, counts = hs.build(rows, tol=0.0001, min_area=0.0001)
    assert counts["invalid_in"] == 1, "counted"
    assert feats[0]["properties"]["area_km2"] == pytest.approx(12364 / 2, rel=0.002)
    assert shape(feats[0]["geometry"]).is_valid
    assert feats[1]["properties"]["area_km2"] == pytest.approx(12364, rel=0.002), (
        "positive control: a valid square"
    )


def test_an_outer_limit_crossing_180_unsplit_stops_the_build_and_one_split_there_passes():
    rows = area_rows()
    split = MultiPolygon(
        [box(178, 0, 180, 2), box(-180, 0, -178, 2)]
    )  # as the source gives New Zealand's
    feats, counts = hs.build(
        rows + [(hs.NAMES[0], "outer limit", split.__geo_interface__)],
        tol=0.0001,
        min_area=0.0001,
    )
    assert (
        counts["outer_limits"] == 1 and len(shape(feats[36]["geometry"]).geoms) == 2
    )  # positive control
    unsplit = {
        "type": "Polygon",
        "coordinates": [[[178, 0], [-178, 0], [-178, 2], [178, 2], [178, 0]]],
    }
    with pytest.raises(
        ValueError,
        match=f"{hs.NAMES[0]!r} outer limit: an edge spans 356° of longitude",
    ):
        hs.build(
            rows + [(hs.NAMES[0], "outer limit", unsplit)], tol=0.0001, min_area=0.0001
        )


def test_an_invalid_cut_strip_stops_the_build(monkeypatch):
    rows = area_rows()
    assert hs.build(rows)[1]["areas"] == 36  # positive control
    bowtie = Polygon([(0, 0), (1, 1), (1, 0), (0, 1), (0, 0)])
    monkeypatch.setattr(hs, "split_wide", lambda g, width: MultiPolygon([bowtie]))
    with pytest.raises(
        ValueError, match=f"{hs.NAMES[0]!r} hotspot area: a cut strip is invalid"
    ):
        hs.build(rows)


def test_an_invalid_simplified_shape_stops_the_build(monkeypatch):
    rows = area_rows()
    assert hs.build(rows)[1]["areas"] == 36  # positive control
    bowtie = {
        "type": "Polygon",
        "coordinates": [[[0, 0], [1, 1], [1, 0], [0, 1], [0, 0]]],
    }
    monkeypatch.setattr(hs, "simplify_geometry", lambda g, tol, min_area: bowtie)
    with pytest.raises(
        ValueError,
        match=f"{hs.NAMES[0]!r} hotspot area: simplified geometry is invalid",
    ):
        hs.build(rows)


def test_land_share_is_the_share_of_hotspot_area_on_land_and_the_premise_gate_needs_no_shift_clearly_best():
    geoms = [square(i) for i in range(36)]
    land = [square(i) for i in range(36)]
    assert hs.land_share(geoms, land) == pytest.approx(1.0)
    assert hs.land_share(geoms, land, 1, 1) == 0.0, (
        "shifted 1° E and N, a 1° square touches its land at a corner only"
    )
    assert hs.land_share(geoms, land, 0.5, 0) == pytest.approx(0.5, rel=1e-3)
    assert hs.land_share(geoms, land[:18]) == pytest.approx(0.5, rel=1e-3), (
        "land under half the squares"
    )
    ok = hs.premise(geoms, land)
    assert ok == {
        "land_share": pytest.approx(1.0),
        "land_share_shifted": 0.0,
        "shift_deg": [1.0, 1.0],
    }
    with pytest.raises(
        ValueError, match=r"only 50\.0% of hotspot area is on land at no shift"
    ):
        hs.premise(geoms, land[:18])
    with pytest.raises(
        ValueError, match=r"not clearly better than shifted 1° E, 1° N \(100\.0%\)"
    ):
        hs.premise(
            geoms, [box(-10, -10, 80, 10)]
        )  # land everywhere: the shifted control scores the same

    # the margin's edge: land over every square, plus a band north of them covering a share f of each shifted square
    def banded(f):
        return [box(-1, 0, 80, 1), box(-1, 1, 80, 1 + f)]

    assert hs.land_share(geoms, banded(0.951), 1, 1) == pytest.approx(0.951, abs=0.001)
    with pytest.raises(ValueError, match="not clearly better"):
        hs.premise(geoms, banded(0.951))  # 4.9 points better
    assert hs.premise(geoms, banded(0.94))["land_share_shifted"] == pytest.approx(
        0.94, abs=0.001
    ), "6 points better passes"


def test_the_zip_is_used_only_when_its_md5_is_zenodos(tmp_path):
    src = make_zip(tmp_path / "src.zip", area_rows())
    good = hashlib.md5(src.read_bytes(), usedforsecurity=False).hexdigest()
    calls = []

    def fetch_to(url, path):
        calls.append(url)
        path.write_bytes(src.read_bytes())

    cache = tmp_path / "cache"
    p = hs.fetch(cache, fetch_to=fetch_to, want=good)
    assert p.read_bytes() == src.read_bytes() and calls == [hs.FILE_URL]
    assert hs.fetch(cache, fetch_to=fetch_to, want=good) == p and len(calls) == 1, (
        "cached"
    )
    with pytest.raises(ValueError, match="is not Zenodo's"):
        hs.fetch(cache, fetch_to=fetch_to, want="0" * 32)
    p.unlink()
    with pytest.raises(ValueError, match="is not Zenodo's"):
        hs.fetch(cache, fetch_to=fetch_to, want="0" * 32)
    assert not p.exists() and not list(cache.glob("*.part")), (
        "a refused download leaves nothing"
    )


def test_read_rows_gives_name_type_and_shape_per_row(tmp_path):
    rows = area_rows()[:2] + [
        (hs.NAMES[0], "outer limit", ring_around(0).__geo_interface__)
    ]
    got = list(hs.read_rows(make_zip(tmp_path / "z.zip", rows)))
    assert [(n, k) for n, k, _ in got] == [(n, k) for n, k, _ in rows]
    assert shape(got[2][2]).equals(ring_around(0)), "holes survive the round trip"


def test_main_writes_the_collection_and_nothing_when_over_budget_or_off_land(tmp_path):
    src = make_zip(
        tmp_path / "src.zip",
        area_rows() + [(hs.NAMES[3], "outer limit", ring_around(3).__geo_interface__)],
    )
    good = hashlib.md5(src.read_bytes(), usedforsecurity=False).hexdigest()

    def fetch_to(url, path):
        path.write_bytes(src.read_bytes())

    land = [square(i) for i in range(36)]
    out = tmp_path / "out" / "hotspots.geojson"
    args = [
        "--cache",
        str(tmp_path / "cache"),
        "--out",
        str(out),
        "--tol",
        "0.0001",
        "--min-area",
        "0.0001",
    ]
    assert hs.main(args, fetch_to=fetch_to, want=good, land=land) == 0
    d = json.loads(out.read_text())
    assert len(d["features"]) == 37 and d["source"]["licence"].startswith(
        "CC BY-SA 4.0"
    )
    assert (
        "CC BY-SA 4.0" in d["source"]["note"] and "outer limit" in d["source"]["note"]
    )
    assert (
        d["counts"]["land_share"] == pytest.approx(1.0)
        and d["counts"]["land_share_shifted"] == 0.0
    )
    assert (
        d["counts"]["tol_deg"] == 0.0001
        and d["features"][36]["properties"]["kind"] == "outer"
    )
    before = out.read_bytes()
    with pytest.raises(SystemExit, match="over the 1,000 B budget: nothing written"):
        hs.main([*args, "--budget", "1000"], fetch_to=fetch_to, want=good, land=land)
    with pytest.raises(ValueError, match="hotspot area is on land at no shift"):
        hs.main(args, fetch_to=fetch_to, want=good, land=land[:10])
    assert out.read_bytes() == before


# Pre-registered from scripts/qa_hotspots_truth.py (GDAL + shapely on the raw zip, not this pipeline), 2026-10-07:
# (lat, lon) → (hotspot areas, outer limits) holding the point. Every point is ≥ 0.04° from any raw boundary.
POINTS = {
    "borneo": ((0.5, 114.0), ["Sundaland"], []),
    "cusco": ((-13.5, -72.0), ["Tropical Andes"], []),
    "viti-levu": ((-17.8, 178.0), ["Polynesia-Micronesia"], []),
    "banda-sea": ((-5.5, 127.0), [], ["Wallacea"]),
    "koro-sea": ((-17.5, 179.5), [], ["Polynesia-Micronesia"]),
    "fiji-east-of-180": ((-17.0, -179.5), [], ["Polynesia-Micronesia"]),
    "caribbean-sea": ((15.0, -75.0), [], []),
    "amazon": ((-3.0, -60.0), [], []),
    "edge-in-2": ((20.8146, -100.9382), ["Madrean Pine-Oak Woodlands"], []),
    "edge-out-8": ((32.2499, -109.0958), [], []),
    "edge-out-6": ((18.6584, -72.7865), [], ["Caribbean Islands"]),
    "antimeridian-in-1": ((-44.0142, -176.5207), ["New Zealand"], []),
    "antimeridian-out-1": ((-40.8595, 176.291), [], ["New Zealand"]),
}
# geodesic WGS 84 areas from the same script (km²); the pipeline's are spherical, so they agree to under 1%
TRUTH_KM2 = {
    "Sundaland": 1494436,
    "Polynesia-Micronesia": 47102,
    "Cerrado": 2024824,
    "New Zealand": 270590,
}


# Not skipped when the cache is empty: main downloads both inputs through the pinned fetchers (Zenodo md5, Natural
# Earth sha256), so a fresh CI runner checks the published shapes against the real source too.
def test_real_release_reads_the_raw_answer_at_pinned_and_random_points(tmp_path):
    out = tmp_path / "hotspots.geojson"
    assert hs.main(["--cache", str(CACHE), "--out", str(out)]) == 0
    assert REAL_ZIP.exists() and LAND_ZIP.exists()
    assert out.stat().st_size <= hs.BUDGET_BYTES
    d = json.loads(out.read_text())
    c = d["counts"]
    assert c["areas"] == 36 and c["outer_limits"] == 17
    assert c["land_share"] > 0.99 and c["land_share_shifted"] < 0.85, (
        "measured 99.43% and 83.29% on 2026-10-07"
    )
    area = {
        f["properties"]["name"]: shape(f["geometry"])
        for f in d["features"]
        if f["properties"]["kind"] == "area"
    }
    outer = {
        f["properties"]["name"]: shape(f["geometry"])
        for f in d["features"]
        if f["properties"]["kind"] == "outer"
    }
    assert sorted(area) == list(hs.NAMES)
    # outer limits are drawn as lines: no edge may cross ±180° (measured: largest step 6.3°, widest part 75.3°)
    assert max(hs._max_lon_step(g) for g in outer.values()) < 10
    parts = [
        p for g in (*area.values(), *outer.values()) for p in getattr(g, "geoms", [g])
    ]
    assert all(p.is_valid for p in parts)
    km2 = {
        f["properties"]["name"]: f["properties"]["area_km2"]
        for f in d["features"]
        if f["properties"]["kind"] == "area"
    }
    for name, want in TRUTH_KM2.items():
        assert km2[name] == pytest.approx(want, rel=0.01), name

    raw_area, raw_outer = {}, {}
    for name, kind, geom in hs.read_rows(REAL_ZIP):
        (raw_area if kind == "hotspot area" else raw_outer)[name] = shape(geom).buffer(
            0
        )
    hits = lambda shapes, p: sorted(n for n, g in shapes.items() if g.covers(p))
    for name, ((lat, lon), want_area, want_outer) in POINTS.items():
        p = Point(lon, lat)
        assert (hits(raw_area, p), hits(raw_outer, p)) == (want_area, want_outer), (
            f"{name}: raw shapes"
        )
        assert (hits(area, p), hits(outer, p)) == (want_area, want_outer), (
            f"{name}: published shapes"
        )

    # The spec's numbers, written here and not read from the module, so a changed tolerance or islet threshold fails:
    # 0.02° simplification on a 0.001° grid, parts under 0.0005 deg² not drawn (a test that reads hs.DEFAULT_TOL
    # moves with the mutant it should catch: tol 0.05 and min_area 0.01 both survived it).
    # (1) Random points more than 0.025° from every raw boundary read on the published shapes what they read on the
    # raw ones: none of 3,000 differ (measured 0 of 6,000 on 2026-10-07; tol 0.05 gives 4 of 6,000).
    edges = STRtree([g.boundary for g in (*raw_area.values(), *raw_outer.values())])
    rng = random.Random(7)
    checked = differ = 0
    while checked < 3000:
        name = rng.choice(hs.NAMES)
        x0, y0, x1, y1 = raw_area[name].bounds
        p = Point(rng.uniform(x0, x1), rng.uniform(y0, y1))
        if len(edges.query(p, predicate="dwithin", distance=0.025)):
            continue
        checked += 1
        differ += (hits(raw_area, p), hits(raw_outer, p)) != (
            hits(area, p),
            hits(outer, p),
        )
    assert differ == 0, differ
    # (2) Islands of 0.002 deg² (about 25 km²) or more are drawn: the published hotspot covers the island's
    # representative point for all but a few that simplification thins (24 of 1,910 measured on 2026-10-07, the largest
    # a 0.02 deg² sliver of Madrean Pine-Oak Woodlands; tol 0.03 misses 85, tol 0.05 260, min_area 0.01 1,021).
    islands = [
        (n, q)
        for n, g in raw_area.items()
        for q in getattr(g, "geoms", [g])
        if q.area >= 0.002
    ]
    missed = [
        (n, round(q.area, 4))
        for n, q in islands
        if not area[n].covers(q.representative_point())
    ]
    assert len(islands) == 1910 and len(missed) <= 30, (len(islands), missed[:10])
