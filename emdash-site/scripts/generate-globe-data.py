"""Generate compact globe data from Natural Earth 1:110m GeoJSON files.

Usage: python3 scripts/generate-globe-data.py LAND.geojson COUNTRIES.geojson
Sources:
https://github.com/nvkelso/natural-earth-vector/tree/master/geojson
https://www.naturalearthdata.com/about/terms-of-use/
"""
import json
import math
import sys
from pathlib import Path

land = json.loads(Path(sys.argv[1]).read_text())
countries = json.loads(Path(sys.argv[2]).read_text())
output = Path(__file__).resolve().parents[1] / "src" / "data"

polygons = []
coastlines = []
for feature in land["features"]:
    geometry = feature["geometry"]
    shapes = geometry["coordinates"] if geometry["type"] == "MultiPolygon" else [geometry["coordinates"]]
    for shape in shapes:
        outer = shape[0]
        if max(p[1] for p in outer) < -60:
            continue
        xs, ys = zip(*[(p[0], p[1]) for p in outer])
        polygons.append((min(xs), min(ys), max(xs), max(ys), shape))
        for ring in shape:
            coordinates = []
            for lon, lat, *_ in ring:
                pair = [round(lon * 10), round(lat * 10)]
                if not coordinates or coordinates[-1] != pair:
                    coordinates.append(pair)
            if len(coordinates) > 2:
                coastlines.append(coordinates)

def inside_ring(lon, lat, ring):
    inside = False
    previous = ring[-1]
    for current in ring:
        x1, y1 = previous[:2]
        x2, y2 = current[:2]
        if (y1 > lat) != (y2 > lat) and lon < (x2 - x1) * (lat - y1) / (y2 - y1) + x1:
            inside = not inside
        previous = current
    return inside

dots = []
for row in range(83):
    lat = -58 + row * 1.7
    step = 1.7 / max(.18, math.cos(math.radians(lat)))
    lon = -180 + (step / 2 if row % 2 else 0)
    while lon < 180:
        for west, south, east, north, rings in polygons:
            if west <= lon <= east and south <= lat <= north:
                if inside_ring(lon, lat, rings[0]) and not any(inside_ring(lon, lat, hole) for hole in rings[1:]):
                    dots.append([round(lon * 10), round(lat * 10)])
                    break
        lon += step

locations = {}
for feature in countries["features"]:
    props = feature["properties"]
    lon, lat = props.get("LABEL_X"), props.get("LABEL_Y")
    if not isinstance(lon, (int, float)) or not isinstance(lat, (int, float)):
        continue
    for key in ("ADMIN", "NAME", "NAME_EN", "NAME_LONG"):
        name = props.get(key)
        if name:
            locations.setdefault(name.lower(), [round(lon, 3), round(lat, 3)])

for name, value in (("globe-land.json", {"dots": dots, "coastlines": coastlines}), ("globe-locations.json", locations)):
    (output / name).write_text(json.dumps(value, separators=(",", ":")) + "\n")
print(f"Generated {len(dots)} land dots and {len(locations)} location names.")
