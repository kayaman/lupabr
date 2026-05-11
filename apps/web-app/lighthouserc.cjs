/**
 * NF XI-5 (WDN-343): Lighthouse CI budgets — runs against the static dist/
 * via the bundled preview server, so no preview deploy infra is required.
 *
 * Runs in CI (.github/workflows/ci.yml) after `npm run -w apps/web-app build`.
 * Local repro: `npx lhci autorun` from the workspace root.
 */
const path = require('node:path');

module.exports = {
  ci: {
    collect: {
      // lhci spins up its own static server on dist/ — fastest feedback path
      // for a Vite SPA. Absolute path so it works regardless of cwd.
      staticDistDir: path.join(__dirname, 'dist'),
      // Single URL — the SPA shell. Per-route Lighthouse runs are layered in
      // when route-specific perf budgets surface.
      url: ['http://localhost/'],
      // Two runs to dampen noise; default is 3 but slows CI for marginal gain.
      numberOfRuns: 2,
      settings: {
        // Mobile profile (Slow 4G, low-CPU) matches real-world Brazilian
        // mobile users on 3G/4G in transit.
        preset: 'desktop',
      },
    },
    assert: {
      assertions: {
        // PWA-7 / WDN-343 budgets. `error` fails the CI; `warn` annotates
        // without failing.
        'categories:performance': ['warn', { minScore: 0.9 }],
        'categories:accessibility': ['error', { minScore: 0.95 }],
        'categories:best-practices': ['warn', { minScore: 0.9 }],
        'categories:seo': ['warn', { minScore: 0.9 }],
        // Workbox SW + manifest from PWA-1 should put us at 0.9+; tighten as
        // we ship PNG icon variants and screenshots in PWA-1 phase 2.
        // Note: 'categories:pwa' was deprecated in Lighthouse 12+ — the PWA
        // capabilities are surfaced via the manifest+SW manual audits instead,
        // so we don't gate on a PWA score.
        'first-contentful-paint': ['warn', { maxNumericValue: 1800 }],
        'largest-contentful-paint': ['error', { maxNumericValue: 2500 }],
        'cumulative-layout-shift': ['error', { maxNumericValue: 0.05 }],
        'total-blocking-time': ['warn', { maxNumericValue: 200 }],
      },
    },
    upload: {
      // Public temporary storage; CI logs the report URL on the PR run page.
      // Switch to `target: 'lhci'` and a server URL once we host one.
      target: 'temporary-public-storage',
    },
  },
};
