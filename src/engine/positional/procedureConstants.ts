/** Procedure timing was previously collapsed into instantaneous state changes. */

// Law 1.3 gives a five-minute interval; the remaining timings are physical setup knobs.
export const TURN_INTERVAL_SEC = 300;
export const PROCEDURE_DT = 0.1;
// A settled taker visibly gathers the ball before the restart.
export const RESTART_READY_SEC = 0.8;
// The officials return a dead ball at walking speed rather than teleporting it.
export const BALL_RETURN_SPEED = 3;
export const SETUP_ARRIVAL_M = 0.4;
