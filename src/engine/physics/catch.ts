/**
 * The catch as a posture.
 *
 * Before this module a catch had no shape: the resolver knew the ball's
 * speed and height, whether the receiver was moving and how near his
 * nearest marker stood, and nothing about where on the body the ball
 * arrived, from which side, how far behind the eyes, with how many hands
 * or in how much traffic. Every catch was priced as the same catch. Here
 * the instant the hands want the ball is turned into the posture that
 * instant implies, in numbers the price reads and the picture draws.
 * RNG-free: it reads resolved state and invents nothing.
 */

import { hypot } from "../../geometry/angles";
import type { Vec2 } from "../positional/state";
import { CATCH_TRAFFIC_CAP, CATCH_TWO_HAND, MARKED_RANGE, SHADOW_SKILL } from "../positional/constants";
import type { Reach } from "./reach";

export type CatchGrade = "clean" | "bobble" | "fumble";

export interface CatchPosture {
	/** Plan distance from the body axis to the ball over the reach radius: 0 at the body, 1 at the fingertips. */
	extension: number;
	/** Lateral of the ball in the receiver's own frame, -1 left to +1 right, over the reach radius. */
	side: number;
	/** 0 for a ball arriving into the face, 1 for one arriving from behind the eyes. */
	blind: number;
	/** Two hands to a ball near the body, one to a ball at the stretch or wide of the shoulders. */
	hands: 1 | 2;
	/** Closing speed of the ball on the hands, m/s. */
	relSpeed: number;
	/** The receiver's own speed, m/s. */
	speed: number;
	/** Every marker's closeness inside MARKED_RANGE, summed and capped. */
	traffic: number;
	/** Height of the ball at the contact, m. */
	height: number;
}

/** The part of the posture the price reads. */
export type CatchPrice = Pick<CatchPosture, "relSpeed" | "height" | "speed" | "traffic" | "blind" | "extension">;

/** A ball's approach and a receiver's front, at the instant of contact. */
export interface CatchScene {
	receiver: { pos: Vec2; vel: Vec2 };
	/** Ball position, height and velocity at the contact instant. */
	ball: { pos: Vec2; height: number; velocity: { x: number; y: number; z: number } };
	reach: Reach;
	/** Opponents on the floor: position and shadowing rating. */
	markers: readonly { pos: Vec2; shadowing: number }[];
}

/** A receiver's speed past which his velocity is his front; below it he faces the ball. */
const FACING_SPEED = 1;
/** The cosine of the approach against the front below which the ball is fully seen. A ball
 * up to about seventy-five degrees off the eyes is caught in full view; only one coming
 * round the shoulder starts to cost. */
const BLIND_DOT = 0.25;
/** A shoulder's half-width over a typical reach: a ball wider than this of the axis is one hand's. */
const SHOULDER_SIDE = 0.35;

/** Traffic on a catch at `at`: every opponent inside MARKED_RANGE by his closeness, swung by shadowing, capped. */
export const catchTraffic = (at: Vec2, markers: readonly { pos: Vec2; shadowing: number }[]): number => {
	let traffic = 0;
	for (const m of markers) {
		const d = hypot(m.pos.x - at.x, m.pos.y - at.y);
		if (d < MARKED_RANGE) traffic += (1 - d / MARKED_RANGE) * (1 + SHADOW_SKILL * (m.shadowing - 50));
	}
	return Math.min(CATCH_TRAFFIC_CAP, Math.max(0, traffic));
};

/** How far behind the eyes a ball travelling `ballDir` (unit, plan) arrives on a body facing `front` (unit, plan). */
export const blindness = (front: Vec2, ballDir: Vec2): number => {
	const dot = front.x * ballDir.x + front.y * ballDir.y;
	return Math.max(0, Math.min(1, (dot - BLIND_DOT) / (1 - BLIND_DOT)));
};

export const catchPosture = (scene: CatchScene): CatchPosture => {
	const { receiver, ball, reach } = scene;
	const dx = ball.pos.x - receiver.pos.x;
	const dy = ball.pos.y - receiver.pos.y;
	const radius = Math.max(1e-6, reach.radiusM);
	const extension = Math.min(1, hypot(dx, dy) / radius);
	const speed = hypot(receiver.vel.x, receiver.vel.y);
	const relSpeed = Math.hypot(ball.velocity.x - receiver.vel.x, ball.velocity.y - receiver.vel.y, ball.velocity.z);
	// The ball's plan direction of travel; a ball falling straight down has none and is in front of everyone.
	const bh = hypot(ball.velocity.x, ball.velocity.y);
	const ballDir = bh > 1e-6 ? { x: ball.velocity.x / bh, y: ball.velocity.y / bh } : null;
	// The front: the run past a metre a second, otherwise the ball itself (a standing receiver turns to it).
	const front = speed > FACING_SPEED ? { x: receiver.vel.x / speed, y: receiver.vel.y / speed } : ballDir ? { x: -ballDir.x, y: -ballDir.y } : { x: 0, y: 1 };
	const blind = ballDir ? blindness(front, ballDir) : 0;
	// Lateral in the receiver's frame: positive to the right of the front.
	const side = Math.max(-1, Math.min(1, (dx * front.y - dy * front.x) / radius));
	const hands: 1 | 2 = extension <= CATCH_TWO_HAND && Math.abs(side) <= SHOULDER_SIDE ? 2 : 1;
	return { extension, side, blind, hands, relSpeed, speed, traffic: catchTraffic(ball.pos, scene.markers), height: ball.height };
};
