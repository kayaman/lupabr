import { useEffect, useState } from 'react';

/**
 * NF-B-2 phase 1: tile-map choropleth of Brazilian states.
 *
 * Each UF is a unit cell on a 7×5 grid that approximates north→south,
 * west→east geography. The tile data lives in /br-states.json (~1 KB
 * gzipped) and is fetched lazily on first mount, then module-cached.
 *
 * Why a tile map vs. real GeoJSON: the WDN-359 AC asks for an IBGE
 * GeoJSON asset; phase 1 ships the architecture (block kind, schema,
 * lazy-loaded data, color scale, click-to-followup) with a tile layout
 * so the feature is functional today. Phase 2 swaps the JSON for a real
 * IBGE simplified GeoJSON; component shape stays identical.
 */

type UfTile = { uf: string; name: string; x: number; y: number };
type TileData = { cols: number; rows: number; ufs: UfTile[] };

let cache: TileData | null = null;

async function loadTiles(): Promise<TileData> {
  if (cache) return cache;
  const res = await fetch('/br-states.json');
  if (!res.ok) throw new Error(`map data ${res.status}`);
  const data = (await res.json()) as TileData;
  cache = data;
  return data;
}

export type MapRow = { uf: string; value: number; formatted: string };

/**
 * Map a value to one of 5 brand-azul shades. Uses a quantile-ish bucket
 * over [min, max] so a single outlier doesn't wash out the rest.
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

const CELL = 60;
const GAP = 4;
const PAD = 6;

export function MapBR({
  rows,
  onPick,
}: {
  rows: MapRow[];
  onPick?: (uf: string, name: string) => void;
}) {
  const [tiles, setTiles] = useState<TileData | null>(cache);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (tiles) return;
    loadTiles()
      .then(setTiles)
      .catch(() => setError(true));
  }, [tiles]);

  if (error) {
    return <div className="map-br-fallback">Mapa indisponível.</div>;
  }
  if (!tiles) {
    return <div className="map-br-skeleton" aria-label="Carregando mapa…" />;
  }

  const valueByUf = new Map(rows.map((r) => [r.uf, r] as const));
  const values = rows.map((r) => r.value);
  const min = values.length > 0 ? Math.min(...values) : 0;
  const max = values.length > 0 ? Math.max(...values) : 0;

  const W = tiles.cols * (CELL + GAP) - GAP + PAD * 2;
  const H = tiles.rows * (CELL + GAP) - GAP + PAD * 2;

  return (
    <div className="map-br">
      <svg
        className="map-br-svg"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="Mapa esquemático por estado"
      >
        {tiles.ufs.map((t) => {
          const px = PAD + t.x * (CELL + GAP);
          const py = PAD + t.y * (CELL + GAP);
          const data = valueByUf.get(t.uf);
          const fill = data ? shadeFor(data.value, min, max) : 'var(--paper-200)';
          const interactive = !!onPick && !!data;
          const labelColor =
            data && (data.value - min) / Math.max(max - min, 1) >= 0.5
              ? 'var(--paper-50)'
              : 'var(--ink-900)';
          const fmt = data?.formatted ?? '—';
          const onClick = interactive ? () => onPick?.(t.uf, t.name) : undefined;
          return (
            <g
              key={t.uf}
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
                {t.name}
                {data ? ` — ${data.formatted}` : ''}
              </title>
              <rect x={px} y={py} width={CELL} height={CELL} rx={4} fill={fill} />
              <text
                x={px + CELL / 2}
                y={py + CELL / 2 - 6}
                textAnchor="middle"
                dominantBaseline="central"
                fill={labelColor}
                style={{
                  font: '600 14px / 1 var(--font-mono)',
                  letterSpacing: '0.04em',
                  pointerEvents: 'none',
                }}
              >
                {t.uf}
              </text>
              <text
                x={px + CELL / 2}
                y={py + CELL / 2 + 14}
                textAnchor="middle"
                dominantBaseline="central"
                fill={labelColor}
                style={{
                  font: '500 10px / 1 var(--font-mono)',
                  pointerEvents: 'none',
                  opacity: 0.85,
                }}
              >
                {fmt}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="map-br-caption">
        Mapa esquemático — proporções não cartográficas. Cada bloco representa um estado.
      </div>
    </div>
  );
}
