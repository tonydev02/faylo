# R1.1 synthetic visual baseline

- Base revision: `4b31c53ff986f1d72132d697c8defcb1cd12b059` (`main`).
- Worktree: `feat/issue-52-baseline` at `/home/nam/projects/faylo-r11-52-baseline`.
- Runtime: Node 24.24.0, npm 11.21.3, Playwright 1.65.0 with bundled headless Chromium.
- Test data: repository's browser fixture; local owner/test records only. Seeded current month is 2026-12. Screens include empty, populated native-currency balances, one unavailable FX conversion, insufficient history, and the four other workspaces. JPY, USD, VND and a distinct investment ledger are synthetic fixture values.
- Application baseline viewports: 1440×900 and 390×844. Local-only polished reference captures use the same viewports in `reference/`.
- Supabase for the isolated capture: Docker project `faylo-r11-test`, API `127.0.0.1:55321`, DB `127.0.0.1:55322`; project config was temporary and not part of product changes. The existing `faylo` stack is not used by these captures.
- Artifact path overrides route `capture()` and `captureReview()` output here rather than historical `artifacts/issue-35` and `artifacts/issue-40`.

## Browser run

Command (run from this worktree):

```sh
FAYLO_BROWSER_ARTIFACTS_DIR=artifacts/issue-51/baseline/dashboard \
FAYLO_BROWSER_REVIEW_ARTIFACTS_DIR=artifacts/issue-51/baseline/review \
npm run test:browser -- tests/browser/dashboard.spec.mjs
```

**Result:** all baseline screenshots were captured, then the existing single Dashboard browser test timed out at 180 seconds in its final multi-surface responsive sweep (`tests/browser/dashboard.spec.mjs:370`). This is an observed baseline failure; it is not marked as a pass. Earlier screenshot/assertion steps completed. Do not use this run as a passing regression result.

## Visual findings

- The production shell is black-first with restrained green accents, but the desktop sidebar is 240px and the header 64px; it has no compact/expanded rail control.
- Dashboard has two month-scoped metric cards beside a tall current-assets panel. A single incomplete-FX explanation stretches Spending; investment ledgers share the same panel. The trend occupies the left column below the metrics; Recent activity is lower and not visible on the first screen.
- Mobile keeps the existing four-destination bar and native figures, but the long FX explanation consumes the first screen. The fixed bar remains visible.
- The polished reference demonstrates denser panel composition and an icon rail. Its net worth, converted totals, forecasts, allocation and synthetic chart semantics remain unsupported and are excluded from production.
