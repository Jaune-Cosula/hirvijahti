#!/usr/bin/env python3
"""Build a compact Hirvijahti map package from MML Maastotietokanta (GPKG).

Outputs:
  map.json          metadata, terrain legend, vectors, labels
  terrain.bin       uint8 terrain grid, row-major, south-to-north
  elevation.bin     uint16 elevation grid in decimetres, same order
  preview_terrain.png
  preview_hillshade.png
  README.txt
"""
import argparse
import json
import math
import os
import struct
import sys
import zlib
from array import array
from collections import deque, defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mml_common import (  # noqa: E402
    geom_bbox,
    iter_features,
    iter_lines,
    iter_polygons,
    parse_json_point,
)

CELL = 15.0
X0, X1 = 434300.0, 439300.0
Y0, Y1 = 6731500.0, 6736500.0
NAME = 'Riihioja 5 km'

TERRAIN = {
    0: 'VESI',
    1: 'SUO',
    2: 'SOISTUMA',
    3: 'PELTO',
    4: 'KALLIO',
    5: 'TIE',
    6: 'METSATIE',
    7: 'PELTOTIE',
    8: 'POLKU',
    9: 'KUUSIKKO',
    10: 'MANNIKKO',
    11: 'SEKAMETSA',
    12: 'RAKENNUS',
    13: 'RAUTATIE',
}
CODE = {name: code for code, name in TERRAIN.items()}

COLORS = {
    0: (111, 168, 201),
    1: (185, 163, 124),
    2: (122, 132, 91),
    3: (232, 217, 138),
    4: (184, 180, 170),
    5: (176, 160, 136),
    6: (169, 139, 99),
    7: (196, 167, 106),
    8: (122, 98, 71),
    9: (63, 107, 69),
    10: (93, 125, 74),
    11: (79, 116, 72),
    12: (157, 59, 50),
    13: (88, 88, 88),
}


class Grid:
    def __init__(self, x0, y0, x1, y1, cell, fill):
        self.x0, self.y0, self.x1, self.y1, self.cell = x0, y0, x1, y1, cell
        self.nx = int(math.ceil((x1 - x0) / cell))
        self.ny = int(math.ceil((y1 - y0) / cell))
        self.data = bytearray([fill]) * (self.nx * self.ny)

    def idx(self, c, r):
        return r * self.nx + c

    def inside(self, c, r):
        return 0 <= c < self.nx and 0 <= r < self.ny

    def set(self, c, r, code):
        if self.inside(c, r):
            self.data[self.idx(c, r)] = code

    def world_to_cell(self, x, y):
        c = int(math.floor((x - self.x0) / self.cell))
        r = int(math.floor((y - self.y0) / self.cell))
        return max(0, min(self.nx - 1, c)), max(0, min(self.ny - 1, r))

    def contains_world(self, x, y):
        return self.x0 <= x <= self.x1 and self.y0 <= y <= self.y1

    def intersects_bbox(self, b):
        return b is not None and not (b[2] < self.x0 or b[0] > self.x1 or b[3] < self.y0 or b[1] > self.y1)

    def cell_center(self, c, r):
        return self.x0 + (c + 0.5) * self.cell, self.y0 + (r + 0.5) * self.cell

    def get_world(self, x, y):
        c, r = self.world_to_cell(x, y)
        return self.data[self.idx(c, r)]


def ring_edges(ring):
    for i in range(len(ring) - 1):
        yield ring[i], ring[i + 1]
    if len(ring) > 2 and (ring[0][0] != ring[-1][0] or ring[0][1] != ring[-1][1]):
        yield ring[-1], ring[0]


def polygon_cells(g, grid):
    """Yield cells whose centre is inside the polygon (even-odd, holes supported)."""
    for rings in iter_polygons(g):
        if not rings:
            continue
        ys = [p[1] for ring in rings for p in ring]
        if not ys:
            continue
        ymin, ymax = min(ys), max(ys)
        r0 = max(0, int(math.floor((ymin - grid.y0) / grid.cell)))
        r1 = min(grid.ny - 1, int(math.ceil((ymax - grid.y0) / grid.cell)))
        for r in range(r0, r1 + 1):
            yc = grid.y0 + (r + 0.5) * grid.cell
            xs = []
            for ring in rings:
                for (x1, y1), (x2, y2) in ring_edges(ring):
                    if (y1 > yc) != (y2 > yc):
                        xs.append(x1 + (yc - y1) * (x2 - x1) / (y2 - y1))
            if len(xs) < 2:
                continue
            xs.sort()
            for i in range(0, len(xs) - 1, 2):
                xa, xb = xs[i], xs[i + 1]
                c0 = max(0, int(math.ceil((xa - grid.x0) / grid.cell - 0.5)))
                c1 = min(grid.nx - 1, int(math.floor((xb - grid.x0) / grid.cell - 0.5)))
                for c in range(c0, c1 + 1):
                    yield c, r


def fill_polygons(con, table, code, grid, where=None):
    sql = 'select * from "%s"' % table if where is None else 'select * from "%s" where %s' % (table, where)
    # use geometry column only to keep memory low
    cols = [r[1] for r in con.execute('pragma table_info("%s")' % table)]
    gi = cols.index('geom')
    for row in con.execute(sql):
        blob = row[gi]
        # decode through helper: construct a fake single-column row
        from mml_common import parse_gpkg
        g = parse_gpkg(blob)
        if g is None or not grid.intersects_bbox(geom_bbox(g)):
            continue
        for c, r in polygon_cells(g, grid):
            grid.set(c, r, code)


def draw_points(con, table, code, grid):
    cols = [r[1] for r in con.execute('pragma table_info("%s")' % table)]
    if 'sijainti_piste' in cols:
        for (sj,) in con.execute('select "sijainti_piste" from "%s"' % table):
            p = parse_json_point(sj)
            if p and grid.contains_world(*p):
                c, r = grid.world_to_cell(*p)
                grid.set(c, r, code)
    else:
        from mml_common import parse_gpkg
        gi = cols.index('geom')
        for row in con.execute('select * from "%s"' % table):
            g = parse_gpkg(row[gi])
            if g is None or g[0] != 'Point':
                continue
            c, r = grid.world_to_cell(*g[1][0])
            grid.set(c, r, code)


def draw_lines(con, table, code, grid, width=0, attr_cols=()):
    from mml_common import parse_gpkg
    cols = [r[1] for r in con.execute('pragma table_info("%s")' % table)]
    gi = cols.index('geom')
    sel = 'select * from "%s"' % table
    step = grid.cell * 0.5
    for row in con.execute(sel):
        g = parse_gpkg(row[gi])
        if g is None or not grid.intersects_bbox(geom_bbox(g)):
            continue
        for pts in iter_lines(g):
            for i in range(len(pts) - 1):
                x1, y1 = pts[i]
                x2, y2 = pts[i + 1]
                d = math.hypot(x2 - x1, y2 - y1)
                n = max(1, int(math.ceil(d / step)))
                for k in range(n + 1):
                    t = k / n
                    x = x1 + (x2 - x1) * t
                    y = y1 + (y2 - y1) * t
                    if not grid.contains_world(x, y):
                        continue
                    c, r = grid.world_to_cell(x, y)
                    if width <= 0:
                        grid.set(c, r, code)
                    else:
                        for dc in range(-width, width + 1):
                            for dr in range(-width, width + 1):
                                if dc * dc + dr * dr <= width * width + 0.2:
                                    grid.set(c + dc, r + dr, code)


def road_code(kd, tienro):
    if tienro:
        return CODE['TIE']
    if kd in (12121, 12122):
        return CODE['TIE']
    if kd in (12131, 12132, 12313):
        return CODE['METSATIE']
    if kd == 12141:
        return CODE['PELTOTIE']
    if kd in (12314, 12316):
        return CODE['POLKU']
    return CODE['METSATIE']


def assign_forest_types(con, grid):
    points = []
    for g, (kd,) in iter_features(con, 'metsamaankasvillisuus', ('kohdeluokka',)):
        if g[0] != 'Point':
            continue
        x, y = g[1][0]
        if kd == 32713:
            typ = CODE['KUUSIKKO']
        elif kd == 32714:
            typ = CODE['MANNIKKO']
        else:
            typ = CODE['SEKAMETSA']
        points.append((x, y, typ))
    if not points:
        return
    bin_size = 250.0
    bins = defaultdict(list)
    for x, y, typ in points:
        bins[(int(math.floor(x / bin_size)), int(math.floor(y / bin_size)))].append((x, y, typ))

    def nearest_typ(x, y):
        bx = int(math.floor(x / bin_size))
        by = int(math.floor(y / bin_size))
        best = None
        best_d2 = 500.0 * 500.0
        for rad in (1, 2):
            for dx in range(-rad, rad + 1):
                for dy in range(-rad, rad + 1):
                    for px, py, typ in bins.get((bx + dx, by + dy), ()):
                        d2 = (px - x) ** 2 + (py - y) ** 2
                        if d2 < best_d2:
                            best_d2 = d2
                            best = typ
            if best is not None:
                break
        return best

    for r in range(grid.ny):
        for c in range(grid.nx):
            i = grid.idx(c, r)
            if grid.data[i] != CODE['SEKAMETSA']:
                continue
            x, y = grid.cell_center(c, r)
            typ = nearest_typ(x, y)
            if typ is not None and typ != CODE['SEKAMETSA']:
                grid.data[i] = typ


def seed_elevation(con, grid):
    n = grid.nx * grid.ny
    seed_sum = [0.0] * n
    seed_count = [0] * n
    fixed = bytearray(n)

    def seed(c, r, val, override=False):
        if not grid.inside(c, r):
            return
        i = grid.idx(c, r)
        if override:
            seed_sum[i] = val
            seed_count[i] = 1
            fixed[i] = 1
        else:
            seed_sum[i] += val
            seed_count[i] += 1

    # contour lines
    from mml_common import parse_gpkg
    for val, blob in con.execute('select korkeusarvo, geom from korkeuskayra'):
        if val is None:
            continue
        g = parse_gpkg(blob)
        if g is None or not grid.intersects_bbox(geom_bbox(g)):
            continue
        for pts in iter_lines(g):
            for i in range(len(pts) - 1):
                x1, y1 = pts[i]
                x2, y2 = pts[i + 1]
                d = math.hypot(x2 - x1, y2 - y1)
                steps = max(1, int(math.ceil(d / 3.0)))
                for k in range(steps + 1):
                    t = k / steps
                    wx = x1 + (x2 - x1) * t
                    wy = y1 + (y2 - y1) * t
                    if not grid.contains_world(wx, wy):
                        continue
                    c, r = grid.world_to_cell(wx, wy)
                    seed(c, r, val / 1000.0)

    # spot heights
    for val, sj in con.execute('select korkeusarvo, sijainti_piste from korkeuskayrankorkeusarvo'):
        p = parse_json_point(sj)
        if p and val is not None and grid.contains_world(*p):
            c, r = grid.world_to_cell(*p)
            seed(c, r, val / 1000.0, True)

    # water level labels
    for val, sj in con.execute('select keskikorkeus, sijainti_piste from vedenpinnankorkeusluku'):
        p = parse_json_point(sj)
        if p and val is not None and grid.contains_world(*p):
            c, r = grid.world_to_cell(*p)
            seed(c, r, val / 1000.0, True)

    # lake surfaces
    for level, blob in con.execute('select keskikorkeus, geom from jarvi'):
        if level is None:
            continue
        g = parse_gpkg(blob)
        if g is None or not grid.intersects_bbox(geom_bbox(g)):
            continue
        for c, r in polygon_cells(g, grid):
            seed(c, r, level / 1000.0, True)

    elev = [None] * n
    for i in range(n):
        if seed_count[i]:
            elev[i] = seed_sum[i] / seed_count[i]
            fixed[i] = 1

    filled = sum(1 for v in elev if v is not None)
    if filled == 0:
        elev = [60.0] * n
        fixed = bytearray([1]) * n
    else:
        q = deque(i for i, v in enumerate(elev) if v is not None)
        while q:
            i = q.popleft()
            c = i % grid.nx
            r = i // grid.nx
            v = elev[i]
            for dc, dr in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                nc, nr = c + dc, r + dr
                if grid.inside(nc, nr):
                    j = grid.idx(nc, nr)
                    if elev[j] is None:
                        elev[j] = v
                        q.append(j)

        for _ in range(140):
            new = elev[:]
            max_diff = 0.0
            for r in range(grid.ny):
                base = r * grid.nx
                for c in range(grid.nx):
                    i = base + c
                    if fixed[i]:
                        continue
                    vals = []
                    for dc, dr in ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (-1, 1), (1, -1), (-1, -1)):
                        nc, nr = c + dc, r + dr
                        if grid.inside(nc, nr):
                            vals.append(elev[grid.idx(nc, nr)])
                    if vals:
                        v = sum(vals) / len(vals)
                        max_diff = max(max_diff, abs(v - elev[i]))
                        new[i] = v
            elev = new
            if max_diff < 0.005:
                break

    return elev, fixed


def rdp(points, eps):
    if len(points) < 3:
        return points
    x1, y1 = points[0]
    x2, y2 = points[-1]
    den = math.hypot(x2 - x1, y2 - y1)
    best = 0
    best_i = 0
    if den == 0:
        for i in range(1, len(points) - 1):
            d = math.hypot(points[i][0] - x1, points[i][1] - y1)
            if d > best:
                best, best_i = d, i
    else:
        for i in range(1, len(points) - 1):
            px, py = points[i]
            d = abs((x2 - x1) * (y1 - py) - (x1 - px) * (y2 - y1)) / den
            if d > best:
                best, best_i = d, i
    if best > eps:
        left = rdp(points[:best_i + 1], eps)
        right = rdp(points[best_i:], eps)
        return left[:-1] + right
    return [points[0], points[-1]]


def simplify_ring(ring, eps=2.0):
    if len(ring) < 4:
        return ring
    closed = ring[0] == ring[-1]
    pts = ring[:-1] if closed else ring[:]
    if len(pts) < 4:
        return ring
    out = rdp(pts + [pts[0]], eps)
    if out and out[0] != out[-1]:
        out.append(out[0])
    return out


def local(points, x0, y0):
    return [[round(x - x0, 1), round(y - y0, 1)] for x, y in points]


def add_polygon_vector(target, g, kind, x0, y0, eps=2.0):
    for rings in iter_polygons(g):
        if not rings:
            continue
        rr = []
        for ring in rings:
            s = simplify_ring(ring, eps)
            if len(s) >= 4:
                rr.append(local(s, x0, y0))
        if rr:
            target.append({'kind': kind, 'rings': rr})


def add_line_vector(target, g, x0, y0, eps=1.5, extra=None):
    for pts in iter_lines(g):
        s = rdp(pts, eps)
        if len(s) >= 2:
            item = {'points': local(s, x0, y0)}
            if extra:
                item.update(extra)
            target.append(item)


def write_png(path, w, h, rows):
    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xFFFFFFFF)

    raw = b''.join(b'\x00' + row for row in rows)
    with open(path, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n')
        f.write(chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)))
        f.write(chunk(b'IDAT', zlib.compress(raw, 6)))
        f.write(chunk(b'IEND', b''))


def hillshade(elev, grid, c, r):
    if c <= 0 or r <= 0 or c >= grid.nx - 1 or r >= grid.ny - 1:
        return 1.0
    i = grid.idx(c, r)
    dzdx = (elev[i + 1] - elev[i - 1]) / (2 * grid.cell)
    dzdy = (elev[i + grid.nx] - elev[i - grid.nx]) / (2 * grid.cell)
    slope = math.atan(math.hypot(dzdx, dzdy))
    aspect = math.atan2(dzdy, -dzdx)
    az = math.radians(315)
    alt = math.radians(45)
    v = math.sin(alt) * math.cos(slope) + math.cos(alt) * math.sin(slope) * math.cos(az - aspect)
    return max(0.25, min(1.15, 0.55 + v))


def make_previews(out_dir, grid, elev, name):
    size = 1000
    rows = []
    emin = min(elev)
    emax = max(elev)
    span = max(0.1, emax - emin)
    for py in range(size):
        row = bytearray()
        r = grid.ny - 1 - int(py * grid.ny / size)
        r = max(0, min(grid.ny - 1, r))
        for px in range(size):
            c = max(0, min(grid.nx - 1, int(px * grid.nx / size)))
            code = grid.data[grid.idx(c, r)]
            base = COLORS.get(code, (128, 128, 128))
            sh = hillshade(elev, grid, c, r)
            f = 0.72 + sh * 0.30
            cr = min(255, int(base[0] * f))
            cg = min(255, int(base[1] * f))
            cb = min(255, int(base[2] * f))
            if px % 200 == 0 or py % 200 == 0:
                cr, cg, cb = 70, 70, 70
            row.extend((cr, cg, cb))
        rows.append(bytes(row))
    write_png(os.path.join(out_dir, 'preview_terrain.png'), size, size, rows)

    rows = []
    for py in range(size):
        row = bytearray()
        r = max(0, min(grid.ny - 1, grid.ny - 1 - int(py * grid.ny / size)))
        for px in range(size):
            c = max(0, min(grid.nx - 1, int(px * grid.nx / size)))
            i = grid.idx(c, r)
            t = (elev[i] - emin) / span
            if t < 0.5:
                u = t / 0.5
                base = (int(76 + u * (184 - 76)), int(116 + u * (160 - 116)), int(76 + u * (106 - 76)))
            else:
                u = (t - 0.5) / 0.5
                base = (int(184 + u * (232 - 184)), int(160 + u * (224 - 160)), int(106 + u * (200 - 106)))
            sh = hillshade(elev, grid, c, r)
            f = 0.60 + sh * 0.45
            row.extend((
                min(255, int(base[0] * f)),
                min(255, int(base[1] * f)),
                min(255, int(base[2] * f)),
            ))
        rows.append(bytes(row))
    write_png(os.path.join(out_dir, 'preview_hillshade.png'), size, size, rows)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--gpkg', default='maastotietokanta_kaikki.gpkg')
    ap.add_argument('--out', default='public/maps/riihioja_5km')
    ap.add_argument('--x0', type=float, default=X0)
    ap.add_argument('--x1', type=float, default=X1)
    ap.add_argument('--y0', type=float, default=Y0)
    ap.add_argument('--y1', type=float, default=Y1)
    ap.add_argument('--cell', type=float, default=CELL)
    ap.add_argument('--name', default=NAME)
    args = ap.parse_args()
    x0, x1, y0, y1, cell = args.x0, args.x1, args.y0, args.y1, args.cell
    os.makedirs(args.out, exist_ok=True)

    grid = Grid(x0, y0, x1, y1, cell, CODE['SEKAMETSA'])
    import sqlite3
    con = sqlite3.connect(args.gpkg)

    # Terrain layers, coarsest first.
    fill_polygons(con, 'kallioalue', CODE['KALLIO'], grid)
    fill_polygons(con, 'kivikko', CODE['KALLIO'], grid)
    draw_points(con, 'harvalouhikko', CODE['KALLIO'], grid)
    fill_polygons(con, 'suo', CODE['SUO'], grid)
    fill_polygons(con, 'soistuma', CODE['SOISTUMA'], grid)
    fill_polygons(con, 'maatalousmaa', CODE['PELTO'], grid)
    fill_polygons(con, 'niitty', CODE['PELTO'], grid)
    fill_polygons(con, 'jarvi', CODE['VESI'], grid)
    fill_polygons(con, 'allas', CODE['VESI'], grid)
    fill_polygons(con, 'virtavesialue', CODE['VESI'], grid)
    draw_lines(con, 'virtavesikapea', CODE['VESI'], grid)
    draw_points(con, 'vesikuoppa', CODE['VESI'], grid)
    draw_points(con, 'lahde', CODE['VESI'], grid)

    # Roads: query attributes and rasterise each feature with its own class.
    from mml_common import parse_gpkg
    roads_vec = []
    cols = [r[1] for r in con.execute('pragma table_info("tieviiva")')]
    gi = cols.index('geom')
    for row in con.execute('select * from tieviiva'):
        g = parse_gpkg(row[gi])
        if g is None or not grid.intersects_bbox(geom_bbox(g)):
            continue
        kd = row[cols.index('kohdeluokka')]
        tienro = row[cols.index('tienumero')]
        name = row[cols.index('nimi_suomi')]
        code = road_code(kd, tienro)
        for pts in iter_lines(g):
            for i in range(len(pts) - 1):
                x1p, y1p = pts[i]
                x2p, y2p = pts[i + 1]
                d = math.hypot(x2p - x1p, y2p - y1p)
                steps = max(1, int(math.ceil(d / (cell * 0.5))))
                for k in range(steps + 1):
                    t = k / steps
                    wx = x1p + (x2p - x1p) * t
                    wy = y1p + (y2p - y1p) * t
                    if not grid.contains_world(wx, wy):
                        continue
                    c, r = grid.world_to_cell(wx, wy)
                    grid.set(c, r, code)
        add_line_vector(roads_vec, g, x0, y0, 1.5, {'roadClass': TERRAIN[code], 'name': name or ''})

    draw_lines(con, 'rautatie', CODE['RAUTATIE'], grid)
    fill_polygons(con, 'rakennus', CODE['RAKENNUS'], grid)

    assign_forest_types(con, grid)

    elev, fixed = seed_elevation(con, grid)

    # Stats and sanity checks.
    counts = defaultdict(int)
    for code in grid.data:
        counts[code] += 1
    total = len(grid.data)
    elev_m = elev
    stats = {
        'cells': total,
        'cellSizeM': cell,
        'terrainCounts': {TERRAIN.get(k, str(k)): v for k, v in sorted(counts.items())},
        'terrainPct': {TERRAIN.get(k, str(k)): round(100.0 * v / total, 2) for k, v in sorted(counts.items())},
        'elevationMinM': round(min(elev_m), 2),
        'elevationMaxM': round(max(elev_m), 2),
        'elevationMeanM': round(sum(elev_m) / len(elev_m), 2),
        'seededCells': sum(fixed),
        'seedCoveragePct': round(100.0 * sum(fixed) / total, 2),
    }

    checks = {}
    for label, (wx, wy) in {
        'Pöyryssuo': (436459.0, 6731717.0),
        'Pöyrysjärvi': (436515.0, 6731603.0),
        'Riihioja': (437033.0, 6733583.0),
        'Kaunisto': (437677.0, 6734800.0),
        'Pakaan asema': (436798.0, 6736399.0),
    }.items():
        c, r = grid.world_to_cell(wx, wy)
        checks[label] = {'terrain': TERRAIN.get(grid.data[grid.idx(c, r)], '?'), 'elevM': round(elev_m[grid.idx(c, r)], 2)}
    stats['checks'] = checks

    sys.stderr.write(json.dumps(stats, ensure_ascii=False, indent=2) + '\n')

    terrain_bytes = bytes(grid.data)
    with open(os.path.join(args.out, 'terrain.bin'), 'wb') as f:
        f.write(terrain_bytes)
    elev_dm = array('H', [max(0, min(65535, int(round(v * 10)))) for v in elev_m])
    with open(os.path.join(args.out, 'elevation.bin'), 'wb') as f:
        f.write(elev_dm.tobytes())

    def in_box(g):
        return grid.intersects_bbox(geom_bbox(g))

    vectors = {'roads': roads_vec, 'railways': [], 'waterAreas': [], 'waterLines': [], 'mires': [], 'fields': [], 'rock': [], 'buildings': []}
    for g, attrs in iter_features(con, 'rautatie'):
        if in_box(g):
            add_line_vector(vectors['railways'], g, x0, y0)
    for g, attrs in iter_features(con, 'jarvi'):
        if in_box(g):
            add_polygon_vector(vectors['waterAreas'], g, 'lake', x0, y0)
    for g, attrs in iter_features(con, 'allas'):
        if in_box(g):
            add_polygon_vector(vectors['waterAreas'], g, 'pond', x0, y0)
    for g, attrs in iter_features(con, 'virtavesialue'):
        if in_box(g):
            add_polygon_vector(vectors['waterAreas'], g, 'stream', x0, y0)
    for g, attrs in iter_features(con, 'virtavesikapea'):
        if in_box(g):
            add_line_vector(vectors['waterLines'], g, x0, y0)
    for g, attrs in iter_features(con, 'suo'):
        if in_box(g):
            add_polygon_vector(vectors['mires'], g, 'mire', x0, y0)
    for g, attrs in iter_features(con, 'soistuma'):
        if in_box(g):
            add_polygon_vector(vectors['mires'], g, 'wetForest', x0, y0)
    for g, attrs in iter_features(con, 'maatalousmaa'):
        if in_box(g):
            add_polygon_vector(vectors['fields'], g, 'field', x0, y0)
    for g, attrs in iter_features(con, 'niitty'):
        if in_box(g):
            add_polygon_vector(vectors['fields'], g, 'meadow', x0, y0)
    for g, attrs in iter_features(con, 'kallioalue'):
        if in_box(g):
            add_polygon_vector(vectors['rock'], g, 'rock', x0, y0)
    for g, attrs in iter_features(con, 'rakennus'):
        if in_box(g):
            add_polygon_vector(vectors['buildings'], g, 'building', x0, y0, 0.5)

    labels = []
    seen = set()
    cols = [r[1] for r in con.execute('pragma table_info("paikannimi")')]
    for row in con.execute('select * from paikannimi'):
        text = row[cols.index('teksti')]
        if not text or len(text) > 30 or text in seen:
            continue
        p = parse_json_point(row[cols.index('sijainti_piste')])
        if not p:
            continue
        wx, wy = p
        if not (x0 + 20 <= wx <= x1 - 20 and y0 + 20 <= wy <= y1 - 20):
            continue
        seen.add(text)
        labels.append({
            'text': text,
            'x': round(wx - x0, 1),
            'y': round(wy - y0, 1),
            'importance': row[cols.index('kirjasinkoko')] or 175,
        })
    labels.sort(key=lambda v: -v['importance'])
    labels = labels[:120]

    meta = {
        'format': 'hirvijahti-map-v1',
        'name': args.name,
        'source': 'Maanmittauslaitos Maastotietokanta 2026 + Peruskarttarasteri L4414L',
        'attribution': '© Maanmittauslaitos 2026',
        'crs': 'EPSG:3067',
        'origin': [x0, y0],
        'bounds': [x0, x1, y0, y1],
        'cellSizeM': cell,
        'grid': [grid.nx, grid.ny],
        'rowOrder': 'south-to-north',
        'terrainLegend': {str(k): v for k, v in TERRAIN.items()},
        'files': {'terrain': 'terrain.bin', 'elevation': 'elevation.bin'},
        'elevationUnit': 'decimetres',
        'stats': stats,
        'vectors': vectors,
        'labels': labels,
    }
    with open(os.path.join(args.out, 'map.json'), 'w', encoding='utf-8') as f:
        json.dump(meta, f, ensure_ascii=False, separators=(',', ':'))

    make_previews(args.out, grid, elev_m, args.name)

    with open(os.path.join(args.out, 'README.txt'), 'w', encoding='utf-8') as f:
        f.write('Hirvijahti map package: %s\n\n' % args.name)
        f.write('Area: x %.0f-%.0f, y %.0f-%.0f (EPSG:3067)\n' % (x0, x1, y0, y1))
        f.write('Grid: %d x %d cells, %.1f m, row-major south-to-north\n' % (grid.nx, grid.ny, cell))
        f.write('Files: map.json, terrain.bin (uint8), elevation.bin (uint16 dm), previews\n')
        f.write('Source: Maanmittauslaitos Maastotietokanta 2026, Peruskarttarasteri L4414L\n')
        f.write('Attribution: © Maanmittauslaitos 2026\n')

    sys.stderr.write('wrote %s\n' % args.out)


if __name__ == '__main__':
    main()
