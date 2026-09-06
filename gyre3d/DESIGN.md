# Gyre 3D

Build a complete local browser match-viewing application in `gyre3d/`, consuming
the existing deterministic engine. The sport and physical feed are specified in
`../docs/gyre-technical-design-document.html` and
`../docs/design/04-visual-match-contract.md`. This is a spectator application;
the simulation controls sporting decisions.

The arena is the primary interface. A slate-blue broadcast frame surrounds a
dark teal circular court, chalk markings, brass apparatus and warm stadium
seating. Harbour wears coral, Northgate wears sky blue. Palette: harbor #182d36,
court #29515a, chalk #e9eee9, coral #ef876f, sky #83c9e0, brass #dfbd75.
System humanist sans typography with large tabular scores keeps controls legible.
The user requested a premium real-life television broadcast presentation. The arena fills the viewport; a compact scorebug, network mark, player lower thirds and commentary ticker frame the action. Rosters and statistics open in an optional panel. Controls wrap on phones.

## Requirements

- Separate TypeScript/Vite/Three.js package; no new engine runtime dependencies.
- Seeded match setup, regulation and explicitly labeled exhibition duration.
- Worker-driven incremental match simulation, no blocking whole-match solve.
- Actual geometry constants, clockwise bearings mapped to Three coordinates,
  marked pitch, clock numerals, coping/gates, Collar, Ring, Cinder and Verge.
- A rotating physical Keep, open Window and opposite Spout, roof and Halo.
- Articulated procedural athletes: gait, throws, holds, blocks, gate visibility,
  contrasting Warden armbands, ball on its authoritative trajectory. A held ball
  is the one exception: the engine records possession on the carrier's own
  vertical axis at hand height, which is inside their head, so the rig shifts it
  into the hands that hold it -- under a quarter of a metre in plan, faded in
  with the gather and out through a throw's launch window (`rig/carry.ts`).
- Fifteen selectable camera angles (broadcast, reverse, tactical, overhead,
  skycam, ball, player, chase, Warden, courtside, rail, Window cam, Spout cam,
  long lens, drone) plus drag/zoom orbit, and an auto director (`camera.ts`)
  that scores every angle each frame from a situation analysis and the match
  story under one of four styles, cuts with television grammar (holds,
  hysteresis, no jump cuts, freshness), queues urgent event plays in priority
  order and requests slow-motion replay packages after scores that the host
  plays from the buffer while the live clock holds. Deterministic in its inputs.
- Pause/play, speed, restart, progress, bounded two-minute instant replay,
  return to latest play, jump forward, and final result/export.
- Scores, Turn and match clock, direction, possession, event feed, team stats,
  selectable rosters and athlete details derived from the same event history.
- Optional arena guide, number labels, ball trail, sound with explicit toggle,
  fullscreen, keyboard shortcuts and responsive controls.
- Loading, buffering, worker failure and WebGL failure recovery; no fake stats.
- Verification: integration tests for deterministic streaming, seek clamping,
  stale/future state boundaries, mapping, plus production build and browser
  interactions/screenshots at desktop and mobile sizes.

## Boundaries

`match.ts` adapts seeded teams and engine APIs; `simulation.worker.ts` performs
bounded work; `playback.ts` owns replay time/history; `arena.ts`, `athlete.ts`
and `viewer.ts` own presentation; `camera.ts` owns the shot catalogue and the
auto director as renderer-free math; `broadcast/shell.ts` and
`broadcast/shell.css` own the television interface, mounted over a
`BroadcastSource` so the standalone page (`main.ts`, its own simulation worker)
and the franchise app (`franchise/broadcast.ts`, the league worker's fixture)
show the identical broadcast; `style.css` is only the standalone page frame.
The worker captures at 20 Hz using the live API; replay is a sampled live feed,
not the lossless film collector. Event history remains complete. Only state at
or before the playhead may enter stats, commentary or scoreboard. Renderer
animations never write to engine state. Hidden tabs pause instead of catching
up an unbounded wall-clock gap. Final export contains the original request,
seed and engine result. No assets require external network access.

## Evidence baseline

No gyre3d application existed at start. Root typecheck passed. Existing league
changes are preexisting and outside this implementation. In-app browser reports
no available backend; standalone local browser verification is the fallback.
