import { describe, expect, it } from "vitest";
import { acceptanceHalfAngle } from "../../geometry/cone";
import { toVec } from "../../geometry/angles";
import { resolveRuleset } from "../ruleset";
import { trajectorySegment, windowPoint } from "../positional/ballMotion";
import { solveLaunch, segmentFromVelocity } from "./launch";
import { windowCrossing } from "./aperture";

const rs = resolveRuleset();
const fixed = (heading: number) => (): number => heading;

/** A flight from `r` metres out of the Throat centre at arrival angle `bearing` from its axis, aimed dead at that centre, on the flat solve. */
const shotFrom = (r: number, bearing: number, aimHeading = 0, speed = 14) => {
	const centre = windowPoint(aimHeading, rs.throatDepthM / 2);
	const offset = toVec({ r, bearing: aimHeading + bearing });
	const from = { x: centre.x + offset.x, y: centre.y + offset.y };
	const v = solveLaunch(from, 1.7, centre, 1.5, speed)!;
	const horizontal = Math.hypot(v.x, v.y);
	return segmentFromVelocity(from, 1.7, v, 0, (r + 1) / horizontal);
};

describe("window crossing", () => {
	it("a dead-centre flight at heading 0 scores at the drum face", () => {
		const seg = shotFrom(9, 0);
		const c = windowCrossing(seg, 0, seg.endT, fixed(0), rs);
		expect(c?.kind).toBe("score");
		if (c?.kind !== "score") return;
		expect(c.entryHeading).toBe(0);
		const u = (c.t - seg.startT) / (seg.endT - seg.startT);
		// The crossing is the instant the ball's surface reaches the drum face.
		expect(Math.hypot(seg.from.x + u * (seg.to.x - seg.from.x), seg.from.y + u * (seg.to.y - seg.from.y))).toBeCloseTo(0.8 + rs.ballDiameterM / 2, 6);
	});

	it("only the part of the segment inside (t0, t1] is examined", () => {
		const seg = shotFrom(9, 0);
		expect(windowCrossing(seg, 0, 0.1, fixed(0), rs)).toBeNull();
		expect(windowCrossing(seg, 0.1, seg.endT, fixed(0), rs)?.kind).toBe("score");
	});

	it("judges the Window where it is at the crossing instant, not at release", () => {
		// Aimed at heading 6 from 12 m; the Keep turns 6 deg/s and the ball takes about a second: the Window arrives as the ball does.
		const seg = shotFrom(12, 6, 6);
		const rotating = (t: number): number => 6 * t;
		const flight = (12 - 0.8) / Math.hypot(seg.to.x - seg.from.x, seg.to.y - seg.from.y) * (seg.endT - seg.startT);
		expect(windowCrossing(seg, 0, seg.endT, rotating, rs)?.kind).toBe("score");
		expect(windowCrossing(seg, 0, seg.endT, fixed(6 - 6 * flight - 40), rs)?.kind).not.toBe("score");
	});

	it("reproduces the acceptance half-angle for a dead-centre ball", () => {
		const limit = acceptanceHalfAngle(rs.cone);
		const inside = shotFrom(9, limit - 1);
		const outside = shotFrom(9, limit + 1.5);
		expect(windowCrossing(inside, 0, inside.endT, fixed(0), rs)?.kind).toBe("score");
		expect(windowCrossing(outside, 0, outside.endT, fixed(0), rs)?.kind).not.toBe("score");
	});

	it("a lateral miss by less than a ball radius clips the throat", () => {
		const limit = acceptanceHalfAngle(rs.cone);
		const clip = shotFrom(9, limit + 1.5);
		expect(windowCrossing(clip, 0, clip.endT, fixed(0), rs)?.kind).toBe("throat");
		const wide = shotFrom(9, 70);
		const c = windowCrossing(wide, 0, wide.endT, fixed(0), rs);
		expect(c?.kind).toBe("drum");
		if (c?.kind === "drum") expect(Math.abs(c.lateralM)).toBeGreaterThan(rs.windowWidthM / 2);
	});

	it("a ball below the sill or above the head does not score", () => {
		const low = trajectorySegment({ x: 0, y: 9 }, { x: 0, y: 0.5 }, 0, 0.7, 1.0, 1.0, 0);
		const l = windowCrossing(low, 0, 0.7, fixed(0), rs);
		expect(l?.kind).toBe("drum");
		if (l?.kind === "drum") expect(l.heightM).toBeCloseTo(1.0, 6);
		const high = trajectorySegment({ x: 0, y: 9 }, { x: 0, y: 0.5 }, 0, 0.7, 1.95, 1.95, 0);
		expect(windowCrossing(high, 0, 0.7, fixed(0), rs)?.kind).toBe("drum");
	});

	it("a ball leaving the drum outward is not a crossing", () => {
		const out = trajectorySegment({ x: 0, y: 0.5 }, { x: 0, y: 5 }, 0, 0.5, 1.5, 1.5, 0);
		expect(windowCrossing(out, 0, 0.5, fixed(0), rs)).toBeNull();
	});
});
