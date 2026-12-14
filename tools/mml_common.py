"""Minimal GPKG/WKB reader for MML Maastotietokanta layers (stdlib only)."""
import json
import struct


def parse_wkb(buf, off):
    bo = buf[off]
    off += 1
    fmt = '<' if bo == 1 else '>'
    typ = struct.unpack_from(fmt + 'I', buf, off)[0]
    off += 4
    base = typ % 1000
    z = 1 if (1000 <= typ < 2000 or typ >= 3000) else 0
    m = 1 if (2000 <= typ < 3000 or typ >= 3000) else 0
    dims = 2 + z + m

    if base == 1:
        v = struct.unpack_from(fmt + 'd' * dims, buf, off)
        off += 8 * dims
        return ('Point', [(v[0], v[1])]), off
    if base == 2:
        n = struct.unpack_from(fmt + 'I', buf, off)[0]
        off += 4
        pts = []
        for _ in range(n):
            v = struct.unpack_from(fmt + 'd' * dims, buf, off)
            off += 8 * dims
            pts.append((v[0], v[1]))
        return ('LineString', pts), off
    if base == 3:
        nr = struct.unpack_from(fmt + 'I', buf, off)[0]
        off += 4
        rings = []
        for _ in range(nr):
            n = struct.unpack_from(fmt + 'I', buf, off)[0]
            off += 4
            pts = []
            for _ in range(n):
                v = struct.unpack_from(fmt + 'd' * dims, buf, off)
                off += 8 * dims
                pts.append((v[0], v[1]))
            rings.append(pts)
        return ('Polygon', rings), off
    if base in (4, 5, 6, 7):
        n = struct.unpack_from(fmt + 'I', buf, off)[0]
        off += 4
        parts = []
        for _ in range(n):
            g, off = parse_wkb(buf, off)
            parts.append(g)
        return (base, parts), off
    raise ValueError('unsupported WKB type %s' % typ)


def parse_gpkg(blob):
    """Decode a GPKG geometry blob. Returns (type, data) or None."""
    if not blob:
        return None
    flags = blob[3]
    if flags & 0x10:
        return None
    env = (flags >> 1) & 7
    off = 8 + {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}.get(env, 0)
    return parse_wkb(blob, off)[0]


def geom_points(g):
    t = g[0]
    if t == 'Point':
        return [g[1][0]]
    if t == 'LineString':
        return g[1]
    if t == 'Polygon':
        return [p for ring in g[1] for p in ring]
    out = []
    for part in g[1]:
        out.extend(geom_points(part))
    return out


def geom_bbox(g):
    pts = geom_points(g)
    if not pts:
        return None
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    return min(xs), min(ys), max(xs), max(ys)


def iter_lines(g):
    t = g[0]
    if t == 'LineString':
        yield g[1]
    elif t in (4, 5, 6, 7):
        for part in g[1]:
            yield from iter_lines(part)


def iter_polygons(g):
    t = g[0]
    if t == 'Polygon':
        yield g[1]
    elif t in (4, 5, 6, 7):
        for part in g[1]:
            yield from iter_polygons(part)


def parse_json_point(s):
    try:
        d = json.loads(s)
        return float(d['coordinates'][0]), float(d['coordinates'][1])
    except Exception:
        return None


def table_columns(con, table):
    return [r[1] for r in con.execute('pragma table_info("%s")' % table)]


def iter_features(con, table, columns=()):
    """Yield (geometry, tuple(columns...)) for every feature in a table."""
    cols = list(columns)
    sel = 'geom' + (', ' + ', '.join('"%s"' % c for c in cols) if cols else '')
    for row in con.execute('select %s from "%s"' % (sel, table)):
        g = parse_gpkg(row[0])
        if g is not None:
            yield g, tuple(row[1:])
