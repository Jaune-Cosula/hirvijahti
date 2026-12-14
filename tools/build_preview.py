#!/usr/bin/env python3
"""Build a lightweight SVG preview of a 5x5 km area from MML Maastotietokanta GPKG."""
import sqlite3
import struct
import html
import json
import sys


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


def bbox(g):
    pts = geom_points(g)
    if not pts:
        return None
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    return min(xs), min(ys), max(xs), max(ys)


def main():
    if len(sys.argv) < 7:
        print('usage: build_preview.py <gpkg> <out.svg> <x0> <x1> <y0> <y1>', file=sys.stderr)
        return 1
    gpkg, out = sys.argv[1], sys.argv[2]
    x0, x1, y0, y1 = map(float, sys.argv[3:7])
    w = h = 1000.0
    sx = lambda x: (x - x0) * w / (x1 - x0)
    sy = lambda y: (y1 - y) * h / (y1 - y0)

    def intersects(b):
        return b and not (b[2] < x0 or b[0] > x1 or b[3] < y0 or b[1] > y1)

    def path_line(pts):
        return 'M ' + ' L '.join(f'{sx(x):.1f},{sy(y):.1f}' for x, y in pts)

    def path_poly(rings):
        d = []
        for ring in rings:
            if ring:
                d.append('M ' + ' L '.join(f'{sx(x):.1f},{sy(y):.1f}' for x, y in ring) + ' Z')
        return ' '.join(d)

    def add_geom(buf, g, style):
        t = g[0]
        if t == 'Point':
            x, y = g[1][0]
            if x0 <= x <= x1 and y0 <= y <= y1:
                buf.append(
                    f'<circle cx="{sx(x):.1f}" cy="{sy(y):.1f}" r="{style.get("r", 2)}" '
                    f'fill="{style["fill"]}" opacity="{style.get("opacity", 1)}"/>'
                )
        elif t == 'LineString':
            if intersects(bbox(g)):
                buf.append(
                    f'<path d="{path_line(g[1])}" fill="none" stroke="{style["stroke"]}" '
                    f'stroke-width="{style.get("w", 1)}" opacity="{style.get("opacity", 1)}" '
                    'stroke-linecap="round" stroke-linejoin="round"/>'
                )
        elif t == 'Polygon':
            if intersects(bbox(g)):
                buf.append(
                    f'<path d="{path_poly(g[1])}" fill="{style["fill"]}" fill-rule="evenodd" '
                    f'opacity="{style.get("opacity", 1)}" stroke="{style.get("stroke", "none")}" '
                    f'stroke-width="{style.get("w", 0.2)}"/>'
                )
        else:
            for part in g[1]:
                add_geom(buf, part, style)

    con = sqlite3.connect(gpkg)
    cur = con.cursor()

    layer_specs = [
        ('suo', dict(fill='#c9b99d', opacity=0.95, stroke='#b7a78b', w=0.25)),
        ('soistuma', dict(fill='#d8cdb6', opacity=0.75, stroke='none')),
        ('maatalousmaa', dict(fill='#f2e2a2', opacity=0.95, stroke='#d8c47a', w=0.25)),
        ('niitty', dict(fill='#e6e0b0', opacity=0.9, stroke='none')),
        ('kallioalue', dict(fill='#d8d4ca', opacity=0.85, stroke='none')),
        ('kivikko', dict(fill='#cfcac0', opacity=0.8, stroke='none')),
        ('harvalouhikko', dict(fill='#bdb8ad', opacity=0.8, r=1.1)),
        ('jarvi', dict(fill='#9cc9dd', opacity=1, stroke='#6da8c4', w=0.4)),
        ('allas', dict(fill='#9cc9dd', opacity=1, stroke='#6da8c4', w=0.3)),
        ('virtavesialue', dict(fill='#9cc9dd', opacity=1, stroke='#6da8c4', w=0.3)),
        ('virtavesikapea', dict(stroke='#4f9cbd', w=0.75, opacity=1)),
        ('rakennus', dict(fill='#a83a2f', opacity=0.95, stroke='#7d2921', w=0.2)),
        ('tieviiva', dict(stroke='#7a7a70', w=0.9, opacity=1)),
    ]

    layers = {}
    for table, style in layer_specs:
        buf = []
        extra = []
        if table == 'tieviiva':
            extra = ['kohdeluokka', 'tienumero']
        sel = 'geom' + (', ' + ', '.join(extra) if extra else '')
        for row in cur.execute(f'select {sel} from "{table}"'):
            g = parse_gpkg(row[0])
            if not g:
                continue
            if table == 'tieviiva':
                kd, tienro = row[1], row[2]
                st = dict(style)
                if tienro:
                    st.update(stroke='#b23a2a', w=2.6)
                elif kd in (12110, 12120, 12130, 12312, 12313, 12314):
                    st.update(stroke='#6b4f3a', w=1.8)
                else:
                    st.update(stroke='#7a7a70', w=0.9)
                add_geom(buf, g, st)
            else:
                add_geom(buf, g, style)
        layers[table] = buf
        print(f'{table}: {len(buf)}', file=sys.stderr)

    contours = []
    for (val, blob) in cur.execute('select korkeusarvo, geom from korkeuskayra'):
        if val is None or val % 10000 != 0:
            continue
        g = parse_gpkg(blob)
        if not g:
            continue
        if g[0] == 'LineString':
            if intersects(bbox(g)):
                contours.append(
                    f'<path d="{path_line(g[1])}" fill="none" stroke="#b39a72" '
                    'stroke-width="0.3" opacity="0.45"/>'
                )
        elif g[0] in (4, 5, 6, 7):
            for part in g[1]:
                if part[0] == 'LineString' and intersects(bbox(part)):
                    contours.append(
                        f'<path d="{path_line(part[1])}" fill="none" stroke="#b39a72" '
                        'stroke-width="0.3" opacity="0.45"/>'
                    )
    print(f'contours: {len(contours)}', file=sys.stderr)

    labels = []
    seen = set()
    for row in cur.execute('select teksti, sijainti_piste, kirjasinkoko from paikannimi'):
        teksti, sj, ks = row
        if not teksti or len(teksti) > 26 or teksti in seen:
            continue
        try:
            d = json.loads(sj)
            x, y = d['coordinates'][0], d['coordinates'][1]
        except Exception:
            continue
        if not (x0 + 30 <= x <= x1 - 30 and y0 + 30 <= y <= y1 - 30):
            continue
        seen.add(teksti)
        labels.append((ks or 175, teksti, x, y))
    labels.sort(reverse=True)
    labels = labels[:50]
    label_svg = []
    for ks, teksti, x, y in labels:
        fs = max(9, min(15, (ks or 175) / 16.0))
        label_svg.append(
            f'<text x="{sx(x):.1f}" y="{sy(y):.1f}" font-size="{fs:.1f}" '
            'font-family="Arial, Helvetica, sans-serif" text-anchor="middle" fill="#2a2a2a" '
            'stroke="#f7f5ee" stroke-width="2.4" paint-order="stroke" font-weight="600">'
            f'{html.escape(teksti)}</text>'
        )
    print(f'labels: {len(label_svg)}', file=sys.stderr)

    grid = []
    for km in range(0, 6):
        gx = sx(x0 + km * 1000)
        gy = sy(y0 + km * 1000)
        grid.append(f'<line x1="{gx:.1f}" y1="0" x2="{gx:.1f}" y2="{h}" stroke="#ffffff" stroke-width="0.7" opacity="0.55"/>')
        grid.append(f'<line x1="0" y1="{gy:.1f}" x2="{w}" y2="{gy:.1f}" stroke="#ffffff" stroke-width="0.7" opacity="0.55"/>')
        grid.append(f'<text x="{gx:.1f}" y="14" font-size="10" font-family="monospace" text-anchor="middle" fill="#333">{int(x0 + km * 1000)}</text>')
        grid.append(f'<text x="4" y="{gy - 3:.1f}" font-size="10" font-family="monospace" fill="#333">{int(y0 + km * 1000)}</text>')

    parts = [
        '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200" viewBox="-70 -40 1140 1140">',
        '<rect x="-70" y="-40" width="1140" height="1100" fill="#f7f5ee"/>',
        f'<rect x="0" y="0" width="{w}" height="{h}" fill="#e3ead9"/>',
    ]
    for table in ['suo', 'soistuma', 'maatalousmaa', 'niitty', 'kallioalue', 'kivikko', 'harvalouhikko', 'jarvi', 'allas', 'virtavesialue']:
        parts.extend(layers.get(table, []))
    parts.extend(contours)
    parts.extend(layers.get('virtavesikapea', []))
    parts.extend(layers.get('tieviiva', []))
    parts.extend(layers.get('rakennus', []))
    parts.extend(grid)
    parts.extend(label_svg)
    parts.append(f'<rect x="0" y="0" width="{w}" height="{h}" fill="none" stroke="#c0392b" stroke-width="3"/>')
    parts.append('<g transform="translate(930,930)"><polygon points="0,-28 9,14 0,8 -9,14" fill="#2a2a2a"/><text x="0" y="32" font-size="12" text-anchor="middle" font-family="Arial" font-weight="bold">P</text></g>')
    parts.append('<g transform="translate(30,965)"><line x1="0" y1="0" x2="100" y2="0" stroke="#2a2a2a" stroke-width="4"/><line x1="0" y1="-5" x2="0" y2="5" stroke="#2a2a2a" stroke-width="2"/><line x1="100" y1="-5" x2="100" y2="5" stroke="#2a2a2a" stroke-width="2"/><text x="50" y="20" font-size="11" text-anchor="middle" font-family="Arial">500 m</text></g>')
    parts.append('<text x="0" y="-18" font-size="15" font-family="Arial, Helvetica, sans-serif" font-weight="bold" fill="#1f2a22">Hirvijahti – ehdokasalue 5 × 5 km (EPSG:3067)</text>')
    parts.append(f'<text x="0" y="1085" font-size="11" font-family="monospace" fill="#444">x {int(x0)}–{int(x1)}, y {int(y0)}–{int(y1)} · rasterilehti L4414L · käyräväli 10 m</text>')
    parts.append('</svg>')

    svg = '\n'.join(parts)
    with open(out, 'w', encoding='utf-8') as f:
        f.write(svg)
    print(f'written {out} ({len(svg)} bytes)', file=sys.stderr)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
