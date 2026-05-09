#!/usr/bin/env node
/**
 * NF-B-2 phase 2 build script: take the click_that_hood brazil-states.geojson
 * (3.3 MB, MIT-licensed, Code for America 2013–2021) and produce a simplified
 * version sized for lazy-loading on the citizen-grade map block.
 *
 * Strategy:
 *   1. Douglas-Peucker simplification per polygon ring with epsilon ≈ 0.03°
 *      (≈ 3 km — plenty for a choropleth at viewport sizes ≤ 480 px wide).
 *   2. Round remaining coords to 4 decimal places (~11 m precision).
 *   3. Strip Click-That-Hood's metadata (cartodb_id, timestamps, regiao_id…)
 *      down to {uf, name}.
 *
 * Run: node scripts/simplify-br-states.mjs <input.geojson> <output.json>
 */

import { readFileSync, writeFileSync } from 'node:fs';

const EPSILON = 0.03; // degrees; ~3 km at this latitude
const ROUND = 1e4; // 4 decimal places

// Perpendicular distance from point p to the line ab.
function perpDist(p, a, b) {
  const [px, py] = p;
  const [ax, ay] = a;
  const [bx, by] = b;
  const dx = bx - ax;
  const dy = by - ay;
  if (dx === 0 && dy === 0) {
    return Math.hypot(px - ax, py - ay);
  }
  const t = ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy);
  const tt = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + tt * dx), py - (ay + tt * dy));
}

function douglasPeucker(points, eps) {
  if (points.length < 3) return points;
  // Find the point with the max distance from the line between first/last.
  let maxDist = 0;
  let maxIndex = 0;
  const first = points[0];
  const last = points[points.length - 1];
  for (let i = 1; i < points.length - 1; i++) {
    const d = perpDist(points[i], first, last);
    if (d > maxDist) {
      maxDist = d;
      maxIndex = i;
    }
  }
  if (maxDist > eps) {
    const left = douglasPeucker(points.slice(0, maxIndex + 1), eps);
    const right = douglasPeucker(points.slice(maxIndex), eps);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

function roundCoord([x, y]) {
  return [Math.round(x * ROUND) / ROUND, Math.round(y * ROUND) / ROUND];
}

function simplifyRing(ring) {
  const dp = douglasPeucker(ring, EPSILON);
  const rounded = dp.map(roundCoord);
  // Ensure ring is closed (first === last).
  if (
    rounded.length > 0 &&
    (rounded[0][0] !== rounded[rounded.length - 1][0] ||
      rounded[0][1] !== rounded[rounded.length - 1][1])
  ) {
    rounded.push(rounded[0]);
  }
  return rounded;
}

function simplifyGeometry(geom) {
  if (geom.type === 'Polygon') {
    return { type: 'Polygon', coordinates: geom.coordinates.map(simplifyRing) };
  }
  if (geom.type === 'MultiPolygon') {
    return {
      type: 'MultiPolygon',
      coordinates: geom.coordinates.map((poly) => poly.map(simplifyRing)),
    };
  }
  throw new Error(`Unsupported geometry type: ${geom.type}`);
}

function main() {
  const [, , inputPath, outputPath] = process.argv;
  if (!inputPath || !outputPath) {
    console.error('Usage: simplify-br-states.mjs <input.geojson> <output.json>');
    process.exit(2);
  }

  const raw = JSON.parse(readFileSync(inputPath, 'utf8'));
  if (raw.type !== 'FeatureCollection') {
    throw new Error('Expected a FeatureCollection');
  }

  let totalPointsBefore = 0;
  let totalPointsAfter = 0;
  const features = raw.features.map((f) => {
    const sigla = f.properties?.sigla;
    const name = f.properties?.name;
    if (!sigla || !name) {
      throw new Error(`Feature missing sigla or name: ${JSON.stringify(f.properties)}`);
    }
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    totalPointsBefore += polys.reduce(
      (a, poly) => a + poly.reduce((b, ring) => b + ring.length, 0),
      0,
    );
    const simplified = simplifyGeometry(f.geometry);
    const simPolys =
      simplified.type === 'Polygon' ? [simplified.coordinates] : simplified.coordinates;
    totalPointsAfter += simPolys.reduce(
      (a, poly) => a + poly.reduce((b, ring) => b + ring.length, 0),
      0,
    );
    return {
      type: 'Feature',
      properties: { uf: sigla, name },
      geometry: simplified,
    };
  });

  const out = { type: 'FeatureCollection', features };
  writeFileSync(outputPath, JSON.stringify(out));
  const before = readFileSync(inputPath).length;
  const after = readFileSync(outputPath).length;
  console.log(
    `simplify: ${features.length} features · ${totalPointsBefore} → ${totalPointsAfter} pts (${((1 - totalPointsAfter / totalPointsBefore) * 100).toFixed(1)}% reduction) · ${before} → ${after} bytes (${((1 - after / before) * 100).toFixed(1)}%)`,
  );
}

main();
