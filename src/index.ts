/** Public surface of the Gyre match engine. */

export { gyreEngine, createLiveMatch, createMatchFilm, ENGINE_NAME, ENGINE_VERSION } from "./engine/engine";
export { sampleMatchFilm, type MatchFilm } from "./engine/film";
export type { LiveMatch, LiveMatchFrame, MatchSnapshot, PlayerAction } from "./engine/live";
export { createRealtimeMatch, type RealtimeMatch, type RealtimeMatchFrame } from "./engine/realtime";
export { DT, SIM_HZ } from "./engine/positional/constants";
export type {
	MatchEngine,
	MatchRequest,
	MatchResult,
	MatchOptions,
	TeamInput,
	PlayerInput,
	LineupInput,
	TurnScore,
	PlayerTraits,
	TurnNumber,
	OutcomeMethod,
	RotationDirection,
} from "./engine/types";
export type { MatchEvent, MatchEventKind, TurnLine } from "./engine/events";
export { MATCH_EVENT_KINDS } from "./engine/events";
export type { GyreRuleset, ResolvedRuleset } from "./engine/ruleset";
export { resolveRuleset, GyreRulesetInvalid, GyreVariantNotImplemented } from "./engine/ruleset";
/** Gravity presets for the moon-physics setting: `BALL_GRAVITY` is Earth, the default. */
export { BALL_GRAVITY, MOON_GRAVITY } from "./engine/positional/constants";
export type { MatchTelemetry } from "./engine/telemetry";
export { Rng, type RngState } from "./rng/Rng";
export { labels } from "./rng/labels";
export * from "./attributes";
export * from "./player";
export * from "./team";
export * from "./stats";
export * from "./pbp";
export { captureReplay, replayMatch, replaySeedOf, type ReplaySeed } from "./replay/replay";
export { fingerprintMatch, fingerprintMany, stableStringify } from "./replay/fingerprint";
export { buildRequest, teamInput } from "./demo/request";
export type { TacticsConfig, TacticsOverride, FormationId } from "./tactics/types";
export { buildCoachProfile, applyTacticsOverride, type CoachProfile } from "./tactics/coachProfile";
export { GYRE_TARGETS, measure, describe as describeSamples, collectMatches } from "./calibrate";
export * from "./league";
