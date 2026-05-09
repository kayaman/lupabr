import { useEffect, useState } from 'react';

/**
 * NF-B-2 phase 2: choropleth of the 27 Brazilian UFs rendered from
 * simplified IBGE-derived GeoJSON.
 *
 * Source: codeforgermany/click_that_hood/master/public/data/brazil-states.geojson
 * (MIT-licensed, Code for America 2013–2021), pre-simplified at build time
 * via Douglas-Peucker (eps ≈ 0.03°) into ~4.7k points / 30 KB gzipped at
 * `/br-states-geo.json`. The simplification script lives at
 * `scripts/simplify-br-states.mjs`.
 *
 * Projection: equirectangular — adequate for a single-country choropleth at
 * viewport widths ≤ 480 px. Skipping a real Mercator/Albers because the
 * distortion at Brazil's latitude span is small enough to ignore.
 */

type Coord = [number, number]; // [lon, lat]
type Ring = Coord[];
type PolygonGeom = { type: 'Polygon'; coordinates: Ring[] };
type MultiPolygonGeom = { type: 'MultiPolygon'; coordinates: Ring[][] };
type Geometry = PolygonGeom | MultiPolygonGeom;
type StateFeature = {
  type: 'Feature';
  properties: { uf: string; name: string };
  geometry: Geometry;
};
type StatesGeoJson = { type: 'FeatureCollection'; features: StateFeature[] };

let cache: StatesGeoJson | null = null;

async function loadGeo(): Promise<StatesGeoJson> {
  if (cache) return cache;
  const res = await fetch('/br-states-geo.json');
  if (!res.ok) throw new Error(`map data ${res.status}`);
  const data = (await res.json()) as StatesGeoJson;
  cache = data;
  return data;
}

export type MapRow = { uf: string; value: number; formatted: string };

/**
 * 5-bucket azul scale across [min, max]. Mirrors the phase-1 palette so the
 * answer-card export and the live block stay visually consistent.
 */
function shadeFor(value: number, min: number, max: number): string {
  if (max === min) return 'var(--azul-300)';
  const t = (value - min) / (max - min);
  if (t >= 0.85) return 'var(--azul-700)';
  if (t >= 0.6) return 'var(--azul-500)';
  if (t >= 0.35) return 'var(--azul-400)';
  if (t >= 0.15) return 'var(--azul-300)';
  return 'var(--azul-200)';
}

type Bounds = { minLon: number; maxLon: number; minLat: number; maxLat: number };

function geomBounds(geom: Geometry, b: Bounds): void {
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  for (const poly of polys) {
    for (const ring of poly) {
      for (const [lon, lat] of ring) {
        if (lon < b.minLon) b.minLon = lon;
        if (lon > b.maxLon) b.maxLon = lon;
        if (lat < b.minLat) b.minLat = lat;
        if (lat > b.maxLat) b.maxLat = lat;
      }
    }
  }
}

const VIEW_W = 600;
const VIEW_H = 600;
const PAD = 8;

function makeProjection(b: Bounds) {
  const dLon = b.maxLon - b.minLon;
  const dLat = b.maxLat - b.minLat;
  // Aspect-correct fit: scale uniformly so the whole country fits inside
  // [PAD, VIEW_W-PAD] × [PAD, VIEW_H-PAD]. Center along the shorter axis.
  const sx = (VIEW_W - PAD * 2) / dLon;
  const sy = (VIEW_H - PAD * 2) / dLat;
  const s = Math.min(sx, sy);
  const offsetX = (VIEW_W - dLon * s) / 2;
  const offsetY = (VIEW_H - dLat * s) / 2;
  return (lon: number, lat: number): [number, number] => [
    offsetX + (lon - b.minLon) * s,
    // Flip Y: GeoJSON has lat increasing northward; SVG has y increasing downward.
    offsetY + (b.maxLat - lat) * s,
  ];
}

function ringToPath(ring: Ring, project: (lon: number, lat: number) => [number, number]): string {
  if (ring.length === 0) return '';
  const parts: string[] = [];
  for (let i = 0; i < ring.length; i++) {
    const [lon, lat] = ring[i] as Coord;
    const [x, y] = project(lon, lat);
    parts.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`);
  }
  parts.push('Z');
  return parts.join(' ');
}

function geomToPath(
  geom: Geometry,
  project: (lon: number, lat: number) => [number, number],
): string {
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  return polys.map((poly) => poly.map((ring) => ringToPath(ring, project)).join(' ')).join(' ');
}

/**
 * Area-weighted centroid for a Polygon ring (shoelace-derived). Used as the
 * label anchor. Falls back to bounding-box center if the area degenerates.
 */
function ringCentroid(ring: Ring): Coord {
  let area = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [x0, y0] = ring[i] as Coord;
    const [x1, y1] = ring[i + 1] as Coord;
    const cross = x0 * y1 - x1 * y0;
    area += cross;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  }
  if (area === 0) {
    let mx = 0;
    let my = 0;
    for (const [x, y] of ring) {
      mx += x;
      my += y;
    }
    return [mx / ring.length, my / ring.length];
  }
  area *= 0.5;
  return [cx / (6 * area), cy / (6 * area)];
}

function geomCentroid(geom: Geometry): Coord {
  if (geom.type === 'Polygon') {
    const outer = geom.coordinates[0];
    return outer ? ringCentroid(outer) : [0, 0];
  }
  // MultiPolygon: pick the largest polygon's outer ring.
  let best: { ring: Ring; area: number } | null = null;
  for (const poly of geom.coordinates) {
    const ring = poly[0];
    if (!ring) continue;
    let area = 0;
    for (let i = 0; i < ring.length - 1; i++) {
      const [x0, y0] = ring[i] as Coord;
      const [x1, y1] = ring[i + 1] as Coord;
      area += x0 * y1 - x1 * y0;
    }
    const a = Math.abs(area / 2);
    if (!best || a > best.area) best = { ring, area: a };
  }
  return best ? ringCentroid(best.ring) : [0, 0];
}

export function MapBR({
  rows,
  onPick,
}: {
  rows: MapRow[];
  onPick?: (uf: string, name: string) => void;
}) {
  const [geo, setGeo] = useState<StatesGeoJson | null>(cache);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (geo) return;
    loadGeo()
      .then(setGeo)
      .catch(() => setError(true));
  }, [geo]);

  if (error) {
    return <div className="map-br-fallback">Mapa indisponível.</div>;
  }
  if (!geo) {
    return <div className="map-br-skeleton" aria-label="Carregando mapa…" />;
  }

  const valueByUf = new Map(rows.map((r) => [r.uf, r] as const));

  // Compute bounds across all features once so the projection is stable.
  const bounds: Bounds = {
    minLon: Number.POSITIVE_INFINITY,
    maxLon: Number.NEGATIVE_INFINITY,
    minLat: Number.POSITIVE_INFINITY,
    maxLat: Number.NEGATIVE_INFINITY,
  };
  for (const f of geo.features) geomBounds(f.geometry, bounds);
  const project = makeProjection(bounds);

  const values = rows.map((r) => r.value);
  const min = values.length > 0 ? Math.min(...values) : 0;
  const max = values.length > 0 ? Math.max(...values) : 0;

  return (
    <div className="map-br">
      <svg
        className="map-br-svg"
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        role="img"
        aria-label="Mapa por estado do Brasil"
      >
        {geo.features.map((f) => {
          const data = valueByUf.get(f.properties.uf);
          const fill = data ? shadeFor(data.value, min, max) : 'var(--paper-200)';
          const interactive = !!onPick && !!data;
          const path = geomToPath(f.geometry, project);
          const [cx, cy] = geomCentroid(f.geometry);
          const [lx, ly] = project(cx, cy);
          const labelColor =
            data && (data.value - min) / Math.max(max - min, 1) >= 0.5
              ? 'var(--paper-50)'
              : 'var(--ink-900)';
          const onClick = interactive
            ? () => onPick?.(f.properties.uf, f.properties.name)
            : undefined;
          return (
            <g
              key={f.properties.uf}
              className={`map-br-cell ${interactive ? 'interactive' : ''}`}
              {...(onClick
                ? {
                    role: 'button',
                    tabIndex: 0,
                    onClick,
                    onKeyDown: (e: React.KeyboardEvent) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onClick();
                      }
                    },
                  }
                : {})}
            >
              <title>
                {f.properties.name}
                {data ? ` — ${data.formatted}` : ''}
              </title>
              <path
                d={path}
                fill={fill}
                stroke="var(--paper-50)"
                strokeWidth="0.8"
                strokeLinejoin="round"
              />
              <text
                x={lx}
                y={ly}
                textAnchor="middle"
                dominantBaseline="central"
                fill={labelColor}
                style={{
                  font: '600 11px / 1 var(--font-mono)',
                  letterSpacing: '0.04em',
                  pointerEvents: 'none',
                }}
              >
                {f.properties.uf}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
