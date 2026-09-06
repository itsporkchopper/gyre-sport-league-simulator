# Gyre Franchise Implementation Plan

Goal: a complete browser franchise and observer experience over the real league controller.
Architecture: a Vite/TypeScript application alongside the existing 3D exhibition. A dedicated worker owns the controller and advances real league fixtures. IndexedDB stores versioned saves. The existing Three.js viewer renders snapshots from a selected authoritative league match.

Design: navy #142a41 navigation; white #ffffff workspace; cloud #f0f3f7 background; blue #2856d8 actions; steel #67768a secondary text; amber #d59c43 match accents. System sans body and condensed display headings. Left-aligned workspace, persistent league clock and advance controls, circular arena artwork and club badges. Dense readable tables, clear responsive navigation, keyboard focus and reduced motion.

Evidence: controller.ts provides management actions and season advancement. PreparedMatch supplies exact roster, tactics and RNG. Viewer consumes MatchSnapshot. No franchise UI exists. Assumption that observation can replace backend business rules confirmed by control/types.ts; assumption that observer switching works refuted by actions.ts and failing gmObserver tests.

- [x] Support ownership relinquishment and protect pending decisions; test save roundtrip and club ownership.
- [x] Create worker session with transactional mutation, real watched fixtures, full/fast simulation choices, progress and cancellation.
- [x] Create IndexedDB save, import/export, restore and new-league setup.
- [x] Build dashboard, team/roster/lineup/tactics, fixtures/box scores/broadcast, standings/bracket, player explorer/detail/compare, market/trades, pending draft/re-sign/FA decisions, news/history/records.
- [x] Verify meaningful backend lifecycle tests, typecheck/build, browser desktop/mobile flows, watched result integration and persistence.

Do not alter the engine's sport rules or fabricate league statistics. Preserve the exhibition viewer. No runtime dependencies in the root simulator. No commits or pushes requested.

- [x] Add dedicated Team Stats, Player Stats and League Leaders routes, raw season statistics, regular/playoff filters, sortable category tables, current-role/club filters, qualifying leader rankings and historical fallback handling.

Verification evidence: production build and typecheck passed; focused backend ownership, controller, observation-budget, human and economy suites passed (22 tests). Main franchise browser flow and additional free-agency/full-engine/cancellation flow passed. Statistics browser verifies exact persisted numbers, sorting, filters, archives and mobile layout. Separate concurrently edited camera/animation tests have failures outside the franchise changes; no claim that the entire viewer suite is green.

Postseason extension: confirmed canonical bracket and round APIs, and the distinction between final clinch, awards, offseason archival and next preseason. Added playoff hub/overview, club status, series watch/box-score controls, explicit next-matchday simulation, playoff stat links, championship celebration and strictly validated retained-bracket replay. Current-season archive tests stop at offseason; advancing a whole season correctly moves to next preseason.

Postseason validation: production typecheck/build passed; 14 focused franchise/statistics/playoff tests passed. Desktop/mobile browser checks passed for playoff overview, series watch/cancel, next matchday, box scores, all playoff statistics shortcuts, managed-club navigation, final clinch/awards and reconstructed offseason bracket. One cancel-to-simulation browser run timed out; subsequent instrumented runs passed, including three consecutive watch/cancel cycles followed by simulation. No reproducible cancellation defect was found.
