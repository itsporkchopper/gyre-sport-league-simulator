/**
 * The viewer had five fixed cameras and every cut was the spectator's. Television
 * coverage of a sport played around one rotating goal needs mounts the sport
 * itself suggests (a camera in the Window, one at the Spout, a rail around the
 * coping) and a director that cuts between them from the match state and the
 * event stream. This module owns both: the shot catalogue is framing math that
 * turns a snapshot into a camera position, look target and lens, and the
 * director is a deterministic utility model: it reads the situation (breaks,
 * shot threats, pressure, spread, loose balls) and the match story (hot scorer,
 * streaks, tension, tempo), scores every angle each frame under a chosen style,
 * and cuts only when broadcast grammar allows (minimum holds, hysteresis, no
 * jump cuts between close-ups). Events queue urgent plays and, after a score, a
 * slow-motion replay package the host runs in the picture-in-picture window while
 * the live feed keeps covering. It contains no renderer code, so it runs and is
 * tested on plain Node.
 */
import type { MatchEvent, MatchSnapshot } from "./match";
import type { ArenaId } from "./arenas/catalog";
import { toWorld } from "./playback";
import { COPING_HEIGHT_M, KEEP_RADIUS_M, KEEP_ROOF_HEIGHT_M, PITCH_RADIUS_M, RING_RADIUS_M, VERGE_RADIUS_M, WINDOW_HEIGHT_M, WINDOW_SILL_M } from "../../src/geometry/constants";

export type Vec3 = [number, number, number];
export type Shot =
	| "broadcast" | "reverse" | "tactical" | "overhead" | "skycam"
	| "ball" | "player" | "chase" | "warden"
	| "courtside" | "rail" | "window" | "spout" | "telephoto" | "drone";
export type CameraMode = Shot | "auto" | "orbit";

export const SHOTS: readonly Shot[] = ["broadcast", "reverse", "tactical", "overhead", "skycam", "ball", "player", "chase", "warden", "courtside", "rail", "window", "spout", "telephoto", "drone"];
export const CAMERA_MODES: readonly CameraMode[] = ["auto", ...SHOTS, "orbit"];
export const CAMERA_LABELS: Record<CameraMode, string> = {
	auto: "Auto director", broadcast: "Main camera", reverse: "Reverse angle", tactical: "Tactical camera", overhead: "Overhead camera", skycam: "Skycam",
	ball: "Ball camera", player: "Player camera", chase: "Chase camera", warden: "Warden camera",
	courtside: "Courtside camera", rail: "Rail camera", window: "Window cam", spout: "Spout cam", telephoto: "Long lens", drone: "Drone",
	orbit: "Free camera · drag to orbit",
};
/** Grouping used by camera pickers; the order is the cycling order. */
export const CAMERA_GROUPS: readonly { title: string; modes: readonly CameraMode[] }[] = [
	{ title: "Director", modes: ["auto"] },
	{ title: "Broadcast angles", modes: ["broadcast", "reverse", "tactical", "overhead", "skycam"] },
	{ title: "Follow", modes: ["ball", "player", "chase", "warden"] },
	{ title: "Arena mounts", modes: ["courtside", "rail", "window", "spout", "telephoto", "drone"] },
	{ title: "Manual", modes: ["orbit"] },
];

export interface Framing {
	position: Vec3;
	target: Vec3;
	fov: number;
	/** Exponential smoothing rate per second for the move into this framing. */
	stiffness: number;
}

export interface SceneActor { id: string; side: "home" | "away"; pos: Vec3; vel: Vec3; facing: number; isWarden: boolean; onPitch: boolean; action: MatchSnapshot["players"][number]["action"] }
export interface SceneInfo {
	t: number;
	portrait: boolean;
	heading: number;
	phase: MatchSnapshot["phase"];
	/** World position of the ball when it is visible; null hides it. */
	ball: Vec3 | null;
	ballKind: MatchSnapshot["ball"]["kind"];
	carrier: string | null;
	flight: MatchSnapshot["ball"]["flight"];
	actors: SceneActor[];
	/** The player a follow shot should frame; the shot falls back to the carrier. */
	focusId: string | null;
	/** The chase camera's smoothed look bearing, kept by the host across frames; absent means the raw bearing. */
	chaseHeading?: number;
}

const DEG = Math.PI / 180;
/** Engine bearings are clockwise from north; north is world -z. */
export const dirOf = (bearing: number): Vec3 => [Math.sin(bearing * DEG), 0, -Math.cos(bearing * DEG)];
export const azimuthOf = (p: Vec3): number => Math.atan2(p[0], -p[2]) / DEG;
const radiusOf = (p: Vec3) => Math.hypot(p[0], p[2]);
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const mix = (a: Vec3, b: Vec3, k: number): Vec3 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
const dot2 = (a: Vec3, b: Vec3) => a[0] * b[0] + a[2] * b[2];
const withY = (p: Vec3, y: number): Vec3 => [p[0], y, p[2]];
const clampRadius = (p: Vec3, max: number): Vec3 => { const r = radiusOf(p); return r > max ? [p[0] * max / r, p[1], p[2] * max / r] : p; };
const frame = (position: Vec3, target: Vec3, fov: number, stiffness: number): Framing => ({ position, target, fov, stiffness });

export function sceneOf(snapshot: MatchSnapshot, portrait: boolean, focusId: string | null): SceneInfo {
	const ball = snapshot.ball.visible && snapshot.ball.pos ? toWorld(snapshot.ball.pos, snapshot.ball.height) : null;
	return {
		t: snapshot.elapsedSec, portrait, heading: snapshot.heading, phase: snapshot.phase,
		ball, ballKind: snapshot.ball.kind, carrier: snapshot.ball.carrier, flight: snapshot.ball.flight,
		actors: snapshot.players.filter(p => p.visible).map(p => ({ id: p.id, side: p.side, pos: toWorld(p.pos, 0), vel: toWorld(p.vel, 0), facing: p.facing, isWarden: p.isWarden, onPitch: p.onPitch, action: p.action })),
		focusId,
	};
}

const actorOf = (scene: SceneInfo, id: string | null) => (id ? scene.actors.find(a => a.id === id) : undefined);
const nearestToBall = (scene: SceneInfo) => {
	const ball = scene.ball; if (!ball) return undefined;
	let best: SceneActor | undefined, bestD = Infinity;
	for (const a of scene.actors) { if (!a.onPitch) continue; const d = Math.hypot(a.pos[0] - ball[0], a.pos[2] - ball[2]); if (d < bestD) { bestD = d; best = a; } }
	return best;
};
/** The follow subject: the requested focus, else the carrier, else whoever is closest to the ball. */
export const subjectOf = (scene: SceneInfo) => actorOf(scene, scene.focusId) ?? actorOf(scene, scene.carrier) ?? nearestToBall(scene) ?? scene.actors.find(a => a.onPitch);
/** The Warden defending against the ball: the on-court Warden not on the carrier's side, else the closest Warden. */
export const defendingWarden = (scene: SceneInfo) => {
	const wardens = scene.actors.filter(a => a.isWarden && a.onPitch);
	const carrier = actorOf(scene, scene.carrier);
	return (carrier && wardens.find(w => w.side !== carrier.side)) ?? (scene.ball ? wardens.sort((a, b) => Math.hypot(a.pos[0] - scene.ball![0], a.pos[2] - scene.ball![2]) - Math.hypot(b.pos[0] - scene.ball![0], b.pos[2] - scene.ball![2]))[0] : wardens[0]);
};

const ORIGIN: Vec3 = [0, 0, 0];
const ballOr = (scene: SceneInfo, fallback: Vec3 = ORIGIN) => scene.ball ?? fallback;
/** A slight operator sway that reads as a hand-held mount; deterministic in match time. */
const sway = (t: number, amount: number): Vec3 => [Math.sin(t * 1.7) * amount, Math.sin(t * 2.3 + 1) * amount * 0.6, Math.cos(t * 1.3) * amount];

/**
 * The bearing a chase camera looks along for this subject: inward, from the subject toward the Keep.
 * Facing was the obvious anchor and the wrong one: the engine turns a player's facing with every
 * juke and points it at the Keep whenever they stop, so a camera hung off it swung constantly.
 * The radial bearing only changes as fast as the player moves; near the Collar it hands over to facing.
 */
export const chaseHeadingOf = (actor: SceneActor): number => {
	const r = radiusOf(actor.pos);
	const inward = azimuthOf(actor.pos) + 180;
	if (r >= 2.5) return inward;
	// Inside the Ring the radial bearing spins; blend toward facing so the frame stays put.
	const w = r / 2.5;
	return inward + signedDeltaDeg(inward, actor.facing) * (1 - w);
};
const signedDeltaDeg = (a: number, b: number) => ((b - a + 540) % 360) - 180;
const followOffset = (scene: SceneInfo, actor: SceneActor, distance: number, height: number, k: number): Framing => {
	// Outside the subject looking in past them toward the Keep, clamped inside the boards.
	const d = dirOf(scene.chaseHeading ?? chaseHeadingOf(actor));
	const behind = clampRadius(add(actor.pos, scale(d, -distance * k)), PITCH_RADIUS_M + 1.4);
	const position = withY(behind, height * k);
	const ahead = add(add(actor.pos, scale(d, 2.5)), scale(actor.vel, 0.4));
	const target = scene.ball && scene.ballKind === "flight" ? scene.ball : withY(ahead, 1);
	return frame(position, target, 46, 2.2);
};

/** Framing for one shot. Every branch returns finite numbers with the camera above the court. */
export function frameShot(shot: Shot, scene: SceneInfo, arena: ArenaId = "foundry"): Framing {
	const k = scene.portrait ? 1.4 : 1;
	const ball = ballOr(scene);
	const ground = withY(ball, 0);
	// The city's main mount includes the billboard canyon above the whole court.
	if (shot === "broadcast" && arena === "times-square" && !scene.portrait) {
		return frame([7, 16, 49], [ground[0] * .1, 6, -7 + ground[2] * .1], 50, 1.3);
	}
	switch (shot) {
		case "broadcast": return frame(scale([27, 23, 33], k), scale(ground, 0.22), 40, 1.3);
		case "reverse": return frame(scale([-27, 23, -33], k), scale(ground, 0.22), 40, 1.3);
		case "tactical": return frame(scale([0, 40, 26], k), scale(ground, 0.3), 36, 1.6);
		case "overhead": return frame([0, scene.portrait ? 77 : 56, 0.01], ORIGIN, 44, 3);
		case "skycam": return frame(add(scale(ground, 0.4), [0, 12, 0]), ground, 52, 2.2);
		case "ball": return frame(add(ball, scale([12, 10, 15], k)), ball, 40, 3.5);
		case "player": {
			const actor = subjectOf(scene);
			if (!actor) return frameShot("broadcast", scene, arena);
			// Lead a running subject slightly so the frame arrives where they are going.
			const head = withY(add(actor.pos, scale(actor.vel, 0.35)), 1);
			return frame(add(head, scale([6, 3.5, 7], k)), head, 40, 3.5);
		}
		case "warden": {
			const warden = defendingWarden(scene);
			if (!warden) return frameShot("player", scene, arena);
			// Over the Warden's shoulder, framing what they are defending: the line runs from the ball through
			// the Warden, so the frame moves with the ball rather than with the Warden's turning head.
			const toward = scene.ball ? [scene.ball[0] - warden.pos[0], 0, scene.ball[2] - warden.pos[2]] as Vec3 : dirOf(chaseHeadingOf(warden));
			const len = Math.max(0.5, Math.hypot(toward[0], toward[2]));
			const look: Vec3 = [toward[0] / len, 0, toward[2] / len];
			const position = withY(clampRadius(add(warden.pos, scale(look, -3.2 * k)), PITCH_RADIUS_M + 1.4), 2.4 * k);
			return frame(position, scene.ball ? withY(scene.ball, Math.max(scene.ball[1], 0.8)) : withY(add(warden.pos, scale(look, 5)), 1), 48, 2.6);
		}
		case "chase": {
			const actor = subjectOf(scene);
			return actor ? followOffset(scene, actor, 7.5, 3.4, k) : frameShot("ball", scene, arena);
		}
		case "courtside": {
			// Behind the boards at the ball's side of the arena, offset so the shot looks across the court.
			const az = azimuthOf(ball) + 40;
			const position = add(withY(scale(dirOf(az), PITCH_RADIUS_M + 1.6), 1.7), sway(scene.t, 0.02));
			return frame(position, add(withY(ball, Math.max(ball[1], COPING_HEIGHT_M)), sway(scene.t, 0.12)), 32, 2);
		}
		case "rail": {
			// A camera riding the coping rail a quarter turn ahead of the ball, so play crosses the frame.
			const az = azimuthOf(ball) + 90;
			return frame(withY(scale(dirOf(az), PITCH_RADIUS_M + 0.7), 2.6), withY(ball, Math.max(ball[1], 0.6)), 38, 1.8);
		}
		case "window": {
			// A goal camera in the Window aperture itself, turning with the Keep: the shooter's target looking back.
			// It frames the ball whenever the ball is in front of the Window, otherwise it looks straight out.
			const out = dirOf(scene.heading);
			const position = withY(scale(out, KEEP_RADIUS_M + 0.16), WINDOW_SILL_M + WINDOW_HEIGHT_M * 0.6);
			const forward = withY(scale(out, 12), 1);
			const target = scene.ball && dot2(add(scene.ball, scale(position, -1)), out) > 1.5 ? scene.ball : forward;
			return frame(position, target, 62, 4);
		}
		case "spout": {
			// Low at the back door of the Keep, watching the ball roll out and the scramble for it.
			const back = scale(dirOf(scene.heading), -1);
			const position = withY(scale(back, KEEP_RADIUS_M + 0.45), 0.5);
			const forward = withY(scale(back, 8), 0.6);
			const target = scene.ball && dot2(scene.ball, back) > 0.5 ? scene.ball : forward;
			return frame(position, target, 66, 4);
		}
		case "telephoto": {
			// From high in the far stand with a long lens: compressed, shallow, following the ball.
			const az = azimuthOf(ball) + 205;
			const position = add(withY(scale(dirOf(az), 44), 15), sway(scene.t, 0.03));
			return frame(position, add(withY(ball, Math.max(ball[1], 0.9)), sway(scene.t, 0.25)), 16, 2.4);
		}
		case "drone": {
			// A slow orbit whose radius and height breathe; the path is smooth so it may move stiffly.
			const az = scene.t * 9 + 30;
			const radius = 30 - 4 * Math.sin(scene.t * 0.1);
			const position = withY(scale(dirOf(az), radius), 15 + 3 * Math.sin(scene.t * 0.17));
			return frame(position, add(scale(ground, 0.15), [0, 1, 0]), 44, 6);
		}
	}
}

/** Events with a presentation time at or before `t`; events without one are counted as opening events. */
export function countEventsAt(events: readonly { elapsedSec?: number }[], t: number): number {
	let low = 0, high = events.length;
	while (low < high) {
		const mid = (low + high) >>> 1;
		if ((events[mid]!.elapsedSec ?? 0) <= t) low = mid + 1; else high = mid;
	}
	return low;
}

// ---------------------------------------------------------------------------------------------
// The director
// ---------------------------------------------------------------------------------------------

export type DirectorStyle = "broadcast" | "cinematic" | "tactical" | "action";
export const DIRECTOR_STYLES: readonly DirectorStyle[] = ["broadcast", "cinematic", "tactical", "action"];
export const DIRECTOR_STYLE_LABELS: Record<DirectorStyle, string> = {
	broadcast: "Broadcast · balanced television coverage",
	cinematic: "Cinematic · slow cuts, mounted angles, long lenses",
	tactical: "Tactical · wide analytical angles, few close-ups",
	action: "Action · tight, fast, on the ball",
};

/**
 * A replay package the director asks the host to play: buffered frames, slowed, from
 * a fresh angle, in the picture-in-picture window. It is not a cut -- the live feed
 * carries on covering the match underneath it -- which is why the package names its
 * own subject: the inset frames the athlete the moment was about, whoever the live
 * lens has moved on to.
 */
export interface ReplayRequest { from: number; to: number; speed: number; shot: Shot; focusId: string | null; label: string }
export interface DirectorInput {
	snapshot: MatchSnapshot;
	events: readonly MatchEvent[];
	/** The viewer has rewound: coverage switches to replay angles. */
	replay: boolean;
	selected: string | null;
	/** The host can play a slow-motion replay package right now (buffer holds the last seconds, live is pausable). */
	allowReplay?: boolean;
}
export interface DirectorOutput {
	shot: Shot;
	focusId: string | null;
	cut: boolean;
	label: string;
	/** Present on the frame a replay package is requested; the host plays it, then live resumes. */
	replay?: ReplayRequest;
}

type ShotClass = "wide" | "medium" | "tight";
const SHOT_CLASS: Record<Shot, ShotClass> = {
	broadcast: "wide", reverse: "wide", tactical: "wide", overhead: "wide", drone: "wide",
	skycam: "medium", telephoto: "medium", courtside: "medium", rail: "medium",
	ball: "tight", player: "tight", chase: "tight", warden: "tight", window: "tight", spout: "tight",
};
/** Broadcast grammar: a shot must hold at least this long, and grows stale after its maximum. */
const MIN_HOLD: Record<ShotClass, number> = { wide: 3.5, medium: 2.5, tight: 1.8 };
const MAX_HOLD: Record<Shot, number> = {
	broadcast: 28, reverse: 9, tactical: 9, overhead: 6, drone: 12, skycam: 6, telephoto: 6,
	courtside: 6, rail: 6, ball: 6, player: 4.5, chase: 6, warden: 4.5, window: 4.5, spout: 3.5,
};

interface StyleProfile {
	/** Standing preference for each angle during open play, before the situation speaks. */
	weights: Record<Shot, number>;
	/** How much better a challenger must score before the director cuts. */
	hysteresis: number;
	/** Scales minimum holds: above one the style lingers, below one it snaps. */
	holdScale: number;
	/** Which event cutaways the style takes. */
	cutaways: "all" | "major" | "scores";
	/** Angles for slow-motion replay packages, used in rotation. */
	replayAngles: readonly Shot[];
	replays: boolean;
}
const STYLE: Record<DirectorStyle, StyleProfile> = {
	broadcast: {
		weights: { broadcast: 0.42, reverse: 0.12, tactical: 0.18, overhead: 0.02, skycam: 0.16, ball: 0.06, player: 0.1, chase: 0.14, warden: 0.06, courtside: 0.22, rail: 0.22, window: 0.14, spout: 0.04, telephoto: 0.16, drone: -0.4 },
		hysteresis: 0.1, holdScale: 1, cutaways: "all", replayAngles: ["reverse", "courtside", "skycam", "warden", "window"], replays: true,
	},
	cinematic: {
		weights: { broadcast: 0.26, reverse: 0.18, tactical: 0.1, overhead: 0.02, skycam: 0.2, ball: 0.04, player: 0.12, chase: 0.16, warden: 0.1, courtside: 0.4, rail: 0.36, window: 0.2, spout: 0.1, telephoto: 0.42, drone: -0.2 },
		hysteresis: 0.22, holdScale: 1.4, cutaways: "major", replayAngles: ["courtside", "telephoto", "window", "skycam"], replays: true,
	},
	tactical: {
		weights: { broadcast: 0.5, reverse: 0.2, tactical: 0.5, overhead: 0.3, skycam: 0.3, ball: -0.1, player: -0.2, chase: -0.1, warden: -0.1, courtside: 0.0, rail: 0.1, window: 0.0, spout: -0.2, telephoto: 0.0, drone: -0.5 },
		hysteresis: 0.18, holdScale: 1.2, cutaways: "scores", replayAngles: ["skycam", "tactical", "overhead"], replays: true,
	},
	action: {
		weights: { broadcast: 0.3, reverse: 0.08, tactical: 0.02, overhead: -0.1, skycam: 0.14, ball: 0.22, player: 0.2, chase: 0.34, warden: 0.14, courtside: 0.26, rail: 0.22, window: 0.24, spout: 0.12, telephoto: 0.1, drone: -0.6 },
		hysteresis: 0.08, holdScale: 0.75, cutaways: "all", replayAngles: ["chase", "window", "courtside", "warden"], replays: true,
	},
};

type Priority = 1 | 2 | 3 | 4;
interface Play { shot: Shot; focusId: string | null; duration: number; label: string; priority: Priority; replay?: ReplayRequest }

/** What the director reads off one frame, beyond the raw snapshot. */
export interface Situation {
	t: number;
	phase: MatchSnapshot["phase"];
	ball: Vec3 | null;
	ballRadius: number | null;
	ballSpeed: number;
	loose: boolean;
	carrier: SceneActor | undefined;
	carrierSpeed: number;
	/** Distance from the carrier to the nearest opponent; infinite without a carrier. */
	pressure: number;
	/** The carrier stands in the shooting cone (within 30 degrees of the Window heading) inside range. */
	shotThreat: boolean;
	flightShot: boolean;
	flightLongPass: boolean;
	/** Signed distance of the ball along the Window heading: positive is in front of the Window. */
	ballFront: number;
	/** Root-mean-square distance of on-court players from their centroid. */
	spread: number;
	wardenBlocking: boolean;
}

interface Story {
	points: Map<string, number>;
	hero: string | null;
	margin: number;
	late: boolean;
	tension: boolean;
	blowout: boolean;
	/** Exponential average of ball speed in metres per second: the tempo of the game. */
	tempo: number;
	lastScoreT: number;
	lastScoreBy: string | null;
	streakSide: "home" | "away" | null;
	streak: number;
}

const RESYNC_GAP_SEC = 1.5;
/** No two cuts closer than this, whatever the reason, except a score or a shot leaving the hand. */
const MIN_CUT_GAP_SEC = 1;
const CONE_HALF_DEG = 30;
const SHOT_RANGE_M = 9.5;

export function analyse(snapshot: MatchSnapshot, scene: SceneInfo): Situation {
	const ball = scene.ball;
	const ballRadius = snapshot.ball.pos ? Math.hypot(snapshot.ball.pos.x, snapshot.ball.pos.y) : null;
	const v = snapshot.ball.velocity;
	const carrier = actorOf(scene, scene.carrier);
	const onCourt = scene.actors.filter(a => a.onPitch);
	let pressure = Infinity;
	if (carrier) for (const a of onCourt) if (a.side !== carrier.side) pressure = Math.min(pressure, Math.hypot(a.pos[0] - carrier.pos[0], a.pos[2] - carrier.pos[2]));
	const out = dirOf(snapshot.heading);
	const ballFront = ball ? dot2(ball, out) : 0;
	let shotThreat = false;
	if (carrier && snapshot.ball.pos && ballRadius !== null && ballRadius > RING_RADIUS_M - 1 && ballRadius < SHOT_RANGE_M) {
		const bearing = Math.atan2(snapshot.ball.pos.x, snapshot.ball.pos.y) / DEG;
		const offset = Math.abs(((bearing - snapshot.heading + 540) % 360) - 180);
		shotThreat = offset <= CONE_HALF_DEG;
	}
	let cx = 0, cz = 0;
	for (const a of onCourt) { cx += a.pos[0]; cz += a.pos[2]; }
	cx /= Math.max(1, onCourt.length); cz /= Math.max(1, onCourt.length);
	let spread = 0;
	for (const a of onCourt) spread += (a.pos[0] - cx) ** 2 + (a.pos[2] - cz) ** 2;
	spread = Math.sqrt(spread / Math.max(1, onCourt.length));
	const flight = snapshot.ball.flight;
	return {
		t: snapshot.elapsedSec, phase: snapshot.phase, ball, ballRadius,
		ballSpeed: Math.hypot(v.x, v.y, v.z),
		loose: snapshot.ball.kind === "ground" && snapshot.ball.visible,
		carrier, carrierSpeed: carrier ? Math.hypot(carrier.vel[0], carrier.vel[2]) : 0, pressure, shotThreat,
		flightShot: !!flight && flight.purpose === "shot",
		flightLongPass: !!flight && (flight.purpose === "pass" || flight.purpose === "wallPass") && flight.arriveT - flight.releaseT > 0.9,
		ballFront, spread,
		wardenBlocking: scene.actors.some(a => a.isWarden && a.action === "block"),
	};
}

/**
 * Chooses the shot on air. Every frame the director reads the situation and the match story,
 * scores each angle for how well it would serve the moment (its standing weight under the chosen
 * style, situational bonuses, freshness, continuity) and cuts only when a challenger beats the
 * current shot by the style's margin after the shot's minimum hold. Events queue urgent plays
 * (a score runs Window cam, the scorer, then the reaction, with a slow-motion replay package
 * riding that reaction in the inset) that override the
 * scoring while they run. Every decision is a pure function of the input sequence, so the same
 * replay produces the same cuts.
 */
export class Director {
	style: DirectorStyle;
	private shot: Shot = "broadcast";
	private focusId: string | null = null;
	private label = CAMERA_LABELS.broadcast;
	private since = -Infinity;
	private lastT = Number.NaN;
	private eventIndex = 0;
	private queue: Play[] = [];
	private playing: Play | null = null;
	private playEndsAt = -Infinity;
	private lastUsed = new Map<Shot, number>();
	/** Set when a play ends or the director resets: the next coverage decision skips the minimum hold. */
	private freeCut = true;
	private lastCutT = -Infinity;
	private replayTurn = 0;
	private story: Story = freshStory();
	constructor(style: DirectorStyle = "broadcast") { this.style = style; }
	get current(): DirectorOutput { return { shot: this.shot, focusId: this.focusId, cut: false, label: this.label }; }

	reset(t: number, eventIndex: number): void {
		this.queue = []; this.playing = null; this.playEndsAt = -Infinity; this.eventIndex = eventIndex;
		this.lastUsed.clear(); this.story = freshStory(); this.since = -Infinity; this.freeCut = true; this.lastCutT = -Infinity;
		this.take("broadcast", null, CAMERA_LABELS.broadcast, t);
	}

	update(input: DirectorInput): DirectorOutput {
		const { snapshot, events } = input;
		const t = snapshot.elapsedSec;
		const before = { shot: this.shot, focusId: this.focusId };
		let cut = false;
		const count = countEventsAt(events, t);
		if (!Number.isFinite(this.lastT) || Math.abs(t - this.lastT) > RESYNC_GAP_SEC || count < this.eventIndex) {
			// A seek, a restart or the first frame: forget the plan, rebuild the story from the visible events.
			this.reset(t, count); cut = true;
			for (let i = 0; i < count; i++) this.remember(events[i]!, snapshot);
		}
		const dt = Number.isFinite(this.lastT) ? Math.max(0, t - this.lastT) : 0;
		this.lastT = t;
		const scene = sceneOf(snapshot, false, null);
		const situation = analyse(snapshot, scene);
		this.story.tempo += (situation.ballSpeed - this.story.tempo) * Math.min(1, dt / 8);
		this.storyOf(snapshot);
		for (let i = this.eventIndex; i < count; i++) { this.remember(events[i]!, snapshot); this.consider(events[i]!, snapshot, situation, input, t); }
		this.eventIndex = count;

		let replay: ReplayRequest | undefined;
		if (this.playing && t >= this.playEndsAt - 1e-6) { this.playing = null; this.freeCut = true; }
		if (!this.playing && this.queue.length && (this.queue[0]!.priority === 4 || t - this.lastCutT >= MIN_CUT_GAP_SEC)) replay = this.start(this.queue.shift()!, t);
		if (!this.playing) this.cover(situation, scene, input, t);

		if (this.shot !== before.shot || (this.focusId !== before.focusId && SHOT_CLASS[this.shot] === "tight")) cut = true;
		if (cut) this.lastCutT = t;
		const output: DirectorOutput = { shot: this.shot, focusId: this.focusId, cut, label: this.label };
		if (replay) output.replay = replay;
		return output;
	}

	/** Put a shot on air and stamp its use. */
	private take(shot: Shot, focusId: string | null, label: string, t: number): void {
		if (shot !== this.shot) { this.lastUsed.set(this.shot, t); this.since = t; }
		if (!Number.isFinite(this.since)) this.since = t;
		this.shot = shot; this.focusId = focusId; this.label = label;
	}

	private start(play: Play, t: number): ReplayRequest | undefined {
		this.playing = play; this.playEndsAt = t + play.duration;
		this.take(play.shot, play.focusId, play.label, t);
		return play.replay;
	}

	/** Queue an urgent sequence. Higher priority preempts a running play; equal or lower waits or is dropped. */
	private enqueue(plays: Play[], t: number): void {
		const priority = plays[0]?.priority ?? 1;
		if (this.playing && priority > this.playing.priority) { this.playing = null; this.playEndsAt = -Infinity; this.queue = plays; return; }
		if (this.playing || this.queue.length) return;
		this.queue = plays;
		void t;
	}

	private allows(priority: Priority): boolean {
		const mode = STYLE[this.style].cutaways;
		return mode === "all" || (mode === "major" && priority >= 2) || (mode === "scores" && priority >= 4);
	}

	/** Bookkeeping that survives cutaways: who is scoring, who is hot, how the game reads. */
	private remember(event: MatchEvent, snapshot: MatchSnapshot): void {
		if (event.kind !== "score") return;
		const s = this.story;
		s.points.set(event.player, (s.points.get(event.player) ?? 0) + event.points);
		s.lastScoreT = event.elapsedSec ?? snapshot.elapsedSec; s.lastScoreBy = event.player;
		s.streak = s.streakSide === event.side ? s.streak + 1 : 1; s.streakSide = event.side;
		let best: string | null = null, bestPoints = 0;
		for (const [id, points] of s.points) if (points > bestPoints) { best = id; bestPoints = points; }
		s.hero = bestPoints >= 3 ? best : null;
	}

	private storyOf(snapshot: MatchSnapshot): void {
		const s = this.story;
		s.margin = snapshot.score.home - snapshot.score.away;
		s.late = snapshot.turn >= 4 || (snapshot.turn === 3 && snapshot.clock <= 300);
		s.tension = s.late && Math.abs(s.margin) <= 2;
		s.blowout = snapshot.turn >= 2 && Math.abs(s.margin) >= 6;
	}

	private consider(event: MatchEvent, snapshot: MatchSnapshot, situation: Situation, input: DirectorInput, t: number): void {
		const style = STYLE[this.style];
		const visible = (id: string) => snapshot.players.some(p => p.id === id && p.visible);
		switch (event.kind) {
			case "score": {
				// The ball is inside the Keep: the Window sees it pass, then the scorer, then the
				// reaction -- and over that reaction the moment runs again, slowed, from a fresh
				// angle, in the inset. The package rides a live play rather than replacing one:
				// a broadcast does not stop showing the match in order to show a replay.
				const points = event.points === 2 ? "two points" : "one point";
				const reaction: Play = { shot: this.style === "tactical" ? "tactical" : "telephoto", focusId: null, duration: 1.6, label: this.style === "tactical" ? "Tactical camera" : "Long lens · reaction", priority: 4 };
				const scoreT = event.elapsedSec ?? t;
				if (input.allowReplay && style.replays && snapshot.phase !== "finished") {
					const angle = style.replayAngles[this.replayTurn++ % style.replayAngles.length]!;
					reaction.replay = { from: Math.max(0, scoreT - 3.2), to: scoreT + 0.6, speed: 0.5, shot: angle, focusId: event.player, label: `Replay · ${CAMERA_LABELS[angle]}` };
				}
				this.enqueue([
					{ shot: "window", focusId: event.player, duration: 1.8, label: "Window cam · score", priority: 4 },
					{ shot: "player", focusId: event.player, duration: this.style === "tactical" ? 1.4 : 2.4, label: `Scorer · ${points}${this.story.streak >= 3 ? " · on a run" : ""}`, priority: 4 },
					reaction,
				], t);
				return;
			}
			case "shot":
				if (!this.allows(2)) return;
				if (event.outcome === "blocked_warden") this.enqueue([{ shot: "warden", focusId: null, duration: 2, label: "Warden camera · block", priority: 2 }], t);
				else if (event.outcome === "blocked_other") this.enqueue([{ shot: "player", focusId: event.blocker ?? event.player, duration: 1.8, label: "Block", priority: 2 }], t);
				else if (event.outcome === "rim") this.enqueue([{ shot: "window", focusId: null, duration: 1.8, label: "Window cam · off the rim", priority: 2 }], t);
				else this.enqueue([{ shot: "skycam", focusId: null, duration: 2, label: "Skycam · shot wide", priority: 2 }], t);
				return;
			case "stillShot":
				if (!this.allows(3)) return;
				this.enqueue([{ shot: "window", focusId: event.shooter, duration: 2.2, label: event.made ? "Window cam · Still Shot made" : "Window cam · Still Shot missed", priority: 3 }], t);
				return;
			case "freePass":
				if (!this.allows(1)) return;
				this.enqueue([{ shot: "rail", focusId: event.taker, duration: 2, label: "Rail camera · free pass", priority: 1 }], t);
				return;
			case "foul": {
				const major = event.sanction !== "freePass";
				if (!this.allows(major ? 3 : 2)) return;
				this.enqueue([
					{ shot: "courtside", focusId: event.victim ?? event.offender, duration: 2.2, label: major ? "Courtside · major foul" : "Courtside · foul", priority: major ? 3 : 2 },
					...(major ? [{ shot: "player" as Shot, focusId: event.offender, duration: 1.8, label: "The offender", priority: 3 as Priority }] : []),
				], t);
				return;
			}
			case "spout":
				if (!this.allows(1)) return;
				this.enqueue([{ shot: "chase", focusId: event.player, duration: 2, label: event.contested ? "Chase camera · contested Spout" : "Chase camera · Spout", priority: 1 }], t);
				return;
			case "turnover":
				if (!this.allows(1)) return;
				if (event.cause === "intercept" || event.cause === "strip") this.enqueue([{ shot: "chase", focusId: event.by ?? event.player, duration: 2.2, label: event.cause === "intercept" ? "Chase camera · interception" : "Chase camera · strip", priority: 1 }], t);
				return;
			case "band":
				if (this.allows(1) && visible(event.incoming)) this.enqueue([{ shot: "player", focusId: event.incoming, duration: 2, label: "Gate · band change", priority: 1 }], t);
				return;
			case "sub":
				if (this.allows(1) && visible(event.in)) this.enqueue([{ shot: "player", focusId: event.in, duration: 2, label: "Gate · substitution", priority: 1 }], t);
				return;
			case "injury":
				this.enqueue([{ shot: "player", focusId: event.player, duration: 3, label: event.severity === "out" ? "Injury · leaving the match" : "Injury · knock", priority: 3 }], t);
				return;
			case "dismissal": case "exclusionStart":
				this.enqueue([{ shot: "player", focusId: event.player, duration: 2.5, label: event.kind === "dismissal" ? "Dismissed" : "Excluded", priority: 3 }], t);
				return;
			case "turnEnd": {
				// The Turn's top scorer gets the beat that leads into the interval.
				const hero = this.story.hero;
				if (hero && visible(hero) && this.allows(2)) this.enqueue([{ shot: "player", focusId: hero, duration: 2.5, label: "Leading scorer", priority: 2 }], t);
				return;
			}
			case "turnStart":
				this.queue = []; this.playing = null; this.playEndsAt = -Infinity;
				this.take("broadcast", null, CAMERA_LABELS.broadcast, t);
				return;
			default:
				return;
		}
	}

	/** Coverage when no urgent play runs: score every angle, keep the current one unless a challenger clearly wins. */
	private cover(situation: Situation, scene: SceneInfo, input: DirectorInput, t: number): void {
		const style = STYLE[this.style];
		const current = this.shot;
		const held = t - this.since;
		const minHold = MIN_HOLD[SHOT_CLASS[current]] * style.holdScale;
		const scores = new Map<Shot, { utility: number; focusId: string | null; label: string }>();
		for (const shot of SHOTS) scores.set(shot, this.utility(shot, situation, scene, input, t));
		const own = scores.get(current)!;
		const valid = own.utility > -Infinity;
		// A shot leaving the hand is the one moment worth breaking a hold for.
		const release = situation.flightShot && current !== "window" && current !== "skycam" && current !== "warden";
		const locked = !release && ((valid && held < minHold && !this.freeCut) || t - this.lastCutT < MIN_CUT_GAP_SEC);
		this.freeCut = false;
		// While locked the subject stays too: a follow shot does not hop to a new carrier mid-hold.
		if (locked) { this.label = own.label; return; }
		let best: Shot = current, bestUtility = valid ? own.utility + style.hysteresis : -Infinity;
		for (const [shot, score] of scores) if (score.utility > bestUtility) { best = shot; bestUtility = score.utility; }
		const chosen = scores.get(best)!;
		this.take(best, chosen.focusId, chosen.label, t);
	}

	private utility(shot: Shot, s: Situation, scene: SceneInfo, input: DirectorInput, t: number): { utility: number; focusId: string | null; label: string } {
		const style = STYLE[this.style];
		const story = this.story;
		let u = style.weights[shot];
		let focusId: string | null = null;
		let label = CAMERA_LABELS[shot];
		const none = { utility: -Infinity, focusId: null, label };
		const cls = SHOT_CLASS[shot];
		const carrier = s.carrier;
		const inFront = s.ballFront > 1.5, behind = s.ballFront < -0.5;

		// Validity: a mount that cannot see the ball is not a candidate.
		if (shot === "window" && s.ball && !inFront) return none;
		if (shot === "spout" && (!s.ball || !behind || (s.ballRadius ?? 99) > 8)) return none;
		if (shot === "warden" && !defendingWarden(scene)) return none;
		if ((shot === "player" || shot === "chase") && !subjectOf(scene)) return none;
		// In open play a mount that cannot see the ball is not a candidate; in a stoppage it frames the Keep.
		if ((shot === "rail" || shot === "courtside" || shot === "telephoto" || shot === "ball" || shot === "skycam") && !s.ball && s.phase === "play") return none;

		// Phase coverage sets the stage before the situation speaks.
		if (s.phase === "interval" || s.phase === "finished") {
			u = { drone: 0.7, tactical: 0.45, telephoto: 0.4, overhead: 0.3 }[shot as string] ?? -0.5;
			if (shot === "telephoto" && !scene.actors.some(a => a.onPitch)) u = -1;
			label = s.phase === "finished" ? `Full time · ${CAMERA_LABELS[shot]}` : `Interval · ${CAMERA_LABELS[shot]}`;
		} else if (s.phase === "shootout") {
			if (s.flightShot) u = shot === "window" ? 1.2 : shot === "skycam" ? 0.4 : -0.5;
			else u = shot === "chase" && carrier ? 1.0 : shot === "reverse" ? 0.5 : shot === "warden" ? 0.45 : -0.5;
			label = `Shootout · ${CAMERA_LABELS[shot]}`;
		} else if (s.phase === "restart") {
			u = shot === "chase" && carrier ? 0.8 : shot === "rail" && s.ball ? 0.55 : shot === "broadcast" ? 0.45 : shot === "courtside" && s.ball ? 0.35 : -0.5;
			label = `Restart · ${CAMERA_LABELS[shot]}`;
		} else if (input.replay) {
			// The viewer rewound: cover the replay from angles the live feed did not use.
			u = { reverse: 0.6, courtside: 0.55, skycam: 0.5, window: 0.45, telephoto: 0.4, warden: 0.3, broadcast: -0.2 }[shot as string] ?? 0;
			label = `Replay angle · ${CAMERA_LABELS[shot]}`;
		} else {
			// Open play: the situation bids for angles.
			if (carrier && s.carrierSpeed > 3.2) { u += { chase: 0.34, ball: 0.12, courtside: -0.1 }[shot as string] ?? 0; if (shot === "chase") label = "Chase camera · on the break"; }
			if (s.shotThreat) { u += { window: 0.45, chase: 0.18, courtside: 0.1, warden: 0.2, overhead: -0.2 }[shot as string] ?? 0; if (shot === "window") label = "Window cam · shooter in the cone"; if (shot === "warden") label = "Warden camera · guarding the Window"; }
			if (s.flightShot) { u += { window: 0.6, skycam: 0.3, warden: 0.25 }[shot as string] ?? 0; if (shot === "window") label = "Window cam · shot incoming"; }
			if (s.flightLongPass) { u += { rail: 0.35, tactical: 0.15, skycam: 0.1 }[shot as string] ?? 0; if (shot === "rail") { label = "Rail camera · long pass"; focusId = scene.actors.find(a => a.id === (scene.flight?.intended ?? ""))?.id ?? null; } }
			if (carrier && s.pressure < 1.6 && s.carrierSpeed < 2) { u += { courtside: 0.3, player: 0.15, telephoto: 0.1 }[shot as string] ?? 0; if (shot === "courtside") label = "Courtside · under pressure"; }
			if (s.spread > 8) { u += { tactical: 0.36, broadcast: 0.05, reverse: 0.05 }[shot as string] ?? 0; if (shot === "tactical") label = "Tactical camera · stretched"; }
			else if (s.spread < 4.2 && s.ball) { u += { skycam: 0.32, courtside: 0.15, tactical: -0.1 }[shot as string] ?? 0; if (shot === "skycam") label = "Skycam · crowded"; }
			if (s.ballRadius !== null && s.ballRadius < RING_RADIUS_M + 1.5) { u += { courtside: 0.2, window: inFront ? 0.25 : 0, spout: behind ? 0.35 : 0 }[shot as string] ?? 0; if (shot === "courtside") label = "Courtside · at the Ring"; if (shot === "spout") label = "Spout cam · behind the Keep"; }
			if (s.loose) { u += { ball: 0.3, chase: 0.15, skycam: 0.1 }[shot as string] ?? 0; if (shot === "ball") label = "Ball camera · loose ball"; }
			if (s.ballRadius !== null && s.ballRadius > VERGE_RADIUS_M - 3) { u += { tactical: 0.15, rail: 0.2, reverse: 0.05 }[shot as string] ?? 0; if (shot === "rail") label = "Rail camera · along the Verge"; }
			if (s.wardenBlocking) { u += { warden: 0.35, window: 0.15 }[shot as string] ?? 0; if (shot === "warden") label = "Warden camera · the block"; }
			if (story.hero && carrier?.id === story.hero) { u += { player: 0.38, chase: 0.12 }[shot as string] ?? 0; if (shot === "player") { label = "Player camera · leading scorer"; focusId = story.hero; } }
			if (story.tension) { u += { telephoto: 0.3, courtside: 0.1, drone: -1, overhead: -0.2 }[shot as string] ?? 0; if (shot === "telephoto") label = "Long lens · late and close"; }
			if (story.blowout) { u += { drone: 0.35, telephoto: 0.15, reverse: 0.1 }[shot as string] ?? 0; if (shot === "drone") label = "Drone · colour"; }
			if (t - story.lastScoreT < 6 && story.lastScoreBy) { u += { player: 0.15 }[shot as string] ?? 0; if (shot === "player" && !focusId) { focusId = story.lastScoreBy; label = "Player camera · the scorer"; } }
			// A quick game deserves wide, steady framing; a slow one invites the mounts.
			const quick = Math.min(1, Math.max(0, (story.tempo - 3) / 4));
			u += (cls === "wide" ? 0.12 : cls === "tight" ? -0.12 : 0) * quick;
		}

		// Freshness rewards angles unseen for a while and penalises the one just left.
		const last = this.lastUsed.get(shot);
		if (shot === "broadcast") { /* home is never stale and never a repeat */ }
		else if (last !== undefined) { const ago = t - last; u += ago < 6 ? -0.2 : 0.12 * Math.min(1, (ago - 6) / 30); }
		else u += 0.08;
		if (shot === this.shot) {
			const over = Number.isFinite(this.since) ? t - this.since - MAX_HOLD[shot] * style.holdScale : 0;
			if (over > 0) u -= 0.3 + over * 0.06;
		} else if (cls === "tight" && SHOT_CLASS[this.shot] === "tight") {
			// Cutting between two close-ups of different subjects reads as a jump; go wide between them.
			u -= 0.15;
		}
		if (!focusId && (shot === "player" || shot === "chase")) focusId = carrier?.id ?? input.selected ?? subjectOf(scene)?.id ?? null;
		return { utility: u, focusId, label };
	}
}

const freshStory = (): Story => ({ points: new Map(), hero: null, margin: 0, late: false, tension: false, blowout: false, tempo: 3, lastScoreT: -Infinity, lastScoreBy: null, streakSide: null, streak: 0 });
