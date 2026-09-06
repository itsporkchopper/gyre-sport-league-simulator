# Plan: coaches, front offices and a deeper tactical game

Spec: `docs/superpowers/specs/2026-09-06-ai-tactics-design.md`.

## Part A: match (engine + tactics)

1. `src/tactics/coach.ts`: `CoachIdentity`, `NEUTRAL_COACH`, `generateCoach`, `imprintCoach`, `ScoutingReport`. Seam: `TeamInput.coach?`. `setup.ts` applies the imprint after the override. Tests: coach.test.ts, gates (neutral coach == absent).
2. `intel.ts`: `recordOppPlay`, `oppPlayShare`, `hottestOpp`. `playSelect.ts`: `Situation` gains `possessionsLeft`, `unansweredAgainst`, `oppHot`, `coach` leans through the profile; continuous need curve; counters; exploration; momentum; risk posture.
3. `select.ts`: tempo hold/early lever. `movement.ts`: `anchorEarly` lead. `loop.ts`: maintain `unansweredAgainst`; emit `play` events; feed `situationFor`.
4. `roster.ts`: closing leading/trailing; hot-shooter matchup; discipline-driven foul strictness; coach rotation through profile. `adjust.ts`: play-level and defence-set adjustments; scouting prior.
5. `events.ts`, `stats/fold.ts`, `stats/types.ts`, `pbp`: `play` event and per-play tallies.
6. Golden regen with reason; `calibrate:match gyre 400` passes.

## Part B: league

7. `src/league/frontOffice.ts`, `coaches.ts`; `types.ts` keys (`FranchiseState.frontOffice?`, `coachId?`, `state.coaches?`, `state.tradeOffers?`, `state.pickOwnership?`); creation in `engine.ts`; window re-derivation and coach review in `effects/awards.ts`.
8. `value.ts`: projection and horizon value; `valueTo` with rationale; constants.
9. `draft.ts`, `effects/resign.ts`, `freeAgency.ts`, `effects/development.ts`, `trades.ts` (postures, picks, offers to the human); `actions.ts` autopilot unification.
10. `request.ts`: coach + scouting + tacticsConfig + closing lineups; `LeagueConfig.matchIntelligence`.
11. `control/*`: `hireCoach`, `respondTradeOffer`, `proposeTrade` picks, observation sections, hints, validate; `cli/help.ts`.
12. Tests: `tests/league/frontOffice.test.ts`, extend trades/draft/economy/gmController; docs (`docs/design/06-ai.md`, README, CLAUDE.md layer map).
