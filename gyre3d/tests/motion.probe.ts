/**
 * What the rig is actually doing, measured rather than looked at.
 *
 * `tests/pose.mjs` photographs the athlete and `tests/locomotion.test.ts` holds the
 * contracts, but between them there was no way to answer "is this smooth?" -- and
 * smoothness is not a pose, it is the second derivative of one. A single frame of a
 * stride can be flawless while the frame either side of it costs the knee eleven
 * metres a second of reversal, and nothing in the suite could see that.
 *
 * Four readings, all off the production path (recorded footfalls, not the canonical
 * cycle), because that is the path the broadcast draws:
 *
 *  - CYCLE      joint angles against the running literature: knee flexion in swing and
 *               stance, hip flexion, elbow. A stride with the right footfalls and the
 *               wrong knee is still a marionette.
 *  - CONTINUITY the worst per-joint speed and acceleration at 120 Hz, and where. This
 *               is the one that says "smooth"; everything else says "correct".
 *  - REACH      how much of a swing is spent pinned at the leg's own length. A leg at
 *               full extension has a knee whose bend plane is decided by rounding, and
 *               the correction that puts it there arrives in one frame.
 *  - PLANT      how far the solver moves a foot the planner put on the floor.
 *  - MATCH      the stride on a real match floor, through the broadcast's own path:
 *               how far apart the two feet's cycle phases sit while running, and how
 *               even consecutive steps are. The lab's clips are one athlete on a
 *               planned path; the floor is fourteen starting, stopping and turning,
 *               and a gallop that no clip shows is plain here.
 *
 * `node --run probe:motion` for the sheet; the numbers are written to
 * `artifacts/motion-probe.txt` as well, so two runs can be diffed.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { it } from "vitest";
import { Vector3 as V } from "three";
import { solvePose, type Pose } from "../src/rig/pose";
import { sampleScenario, SCENARIOS } from "../src/playerlab/scenarios";
import { CLIPS, clipDuration, sampleClip } from "../src/playerlab/clips";
import { gaitProfile } from "../src/rig/gait";
import { RIG } from "../src/rig/dimensions";
import { makeMatch, openMatch } from "../src/match";
import { ReplayBuffer } from "../src/playback";

const LEG = RIG.thigh + RIG.shin - .002, SWING_REACH = LEG * .99;
const HZ = 120, START = 90, END = 8 * HZ;
/** The speed each clip is meant to be played at; a slide at a run's pace is neither. */
const SPEED: Record<string, number> = { steadyWalk: 1.4, steadyJog: 2.8, steadySprint: 7, strafeLeft: 1.4, strafeRight: 1.4, slideCut: 1.4, backpedal: 2.2, standingLeap: 0 };
const paceOf = (clip: string) => SPEED[clip] ?? 4;

const deg = (r: number) => r * 180 / Math.PI;
/** Joint flexion in degrees; 0 is a straight limb. */
const bend = (a: V, b: V, c: V) => deg(b.clone().sub(a).angleTo(c.clone().sub(b)));
const SINGLE = ["pelvis", "chest", "head"] as const;
const PAIRED = ["hips", "knees", "ankles", "feet", "shoulders", "elbows", "hands"] as const;
const joints = (p: Pose) => {
	const out: [string, V][] = [];
	for (const j of SINGLE) out.push([j, p[j] as V]);
	for (const j of PAIRED) for (let i = 0; i < 2; i++) out.push([`${j}${i}`, (p[j] as V[])[i]!]);
	return out;
};
const pad = (s: string, n: number) => s.padEnd(n);

it("motion probe", () => {
	const lines: string[] = [];
	const say = (s: string) => { lines.push(s); };

	say("== CYCLE  joint flexion, degrees, recorded steadyRun ==");
	say("speed  stride duty cadence | knee: swing peak / stance peak / stance floor / at contact | hip flex | elbow");
	for (const speed of [1.4, 2.8, 4, 5.5, 7]) {
		let kneeSwing = 0, kneeStance = 0, kneeFloor = 180, kneeContact = 0, hipFlex = -180, hipExt = 180;
		let elbow: [number, number] = [180, 0];
		let before = [false, false];
		for (let f = START; f < END; f++) {
			const p = solvePose(sampleScenario("steadyRun", f / HZ, speed, "cycle").input);
			for (let i = 0; i < 2; i++) {
				const k = bend(p.hips[i]!, p.knees[i]!, p.ankles[i]!);
				if (p.contacts[i]) { kneeStance = Math.max(kneeStance, k); kneeFloor = Math.min(kneeFloor, k); if (!before[i]) kneeContact = k; }
				else kneeSwing = Math.max(kneeSwing, k);
				const thigh = p.knees[i]!.clone().sub(p.hips[i]!);
				const flex = deg(Math.atan2(-thigh.z, -thigh.y));
				hipFlex = Math.max(hipFlex, flex); hipExt = Math.min(hipExt, flex);
				const e = bend(p.shoulders[i]!, p.elbows[i]!, p.hands[i]!);
				elbow = [Math.min(elbow[0], e), Math.max(elbow[1], e)];
			}
			before = p.contacts.slice();
		}
		const g = gaitProfile(speed);
		say(`${pad(speed.toFixed(1), 6)} ${g.stride.toFixed(2)}   ${g.duty.toFixed(2)} ${pad(g.cadence.toFixed(0), 7)} | ${pad(kneeSwing.toFixed(0), 4)} ${pad(kneeStance.toFixed(0), 4)} ${pad(kneeFloor.toFixed(0), 4)} ${pad(kneeContact.toFixed(0), 4)} | ${hipExt.toFixed(0)}..${hipFlex.toFixed(0)} | ${elbow[0].toFixed(0)}..${elbow[1].toFixed(0)}`);
	}

	say("");
	say("== CONTINUITY  worst joint speed (m/s) and acceleration (m/s^2) at 120 Hz ==");
	for (const clip of Object.keys(SCENARIOS)) {
		const speed = paceOf(clip);
		let prev: [string, V][] | null = null, prevVel: Map<string, V> | null = null;
		const worstV = new Map<string, [number, number]>(), worstA = new Map<string, [number, number]>();
		for (let f = START; f < END; f++) {
			const t = f / HZ, pts = joints(solvePose(sampleScenario(clip, t, speed, "cont").input));
			if (prev) {
				const vel = new Map<string, V>();
				for (let i = 0; i < pts.length; i++) {
					const name = pts[i]![0], v = pts[i]![1].clone().sub(prev[i]![1]).multiplyScalar(HZ);
					vel.set(name, v);
					if (v.length() > (worstV.get(name)?.[0] ?? 0)) worstV.set(name, [v.length(), t]);
					if (prevVel) {
						const a = v.clone().sub(prevVel.get(name)!).length() * HZ;
						if (a > (worstA.get(name)?.[0] ?? 0)) worstA.set(name, [a, t]);
					}
				}
				prevVel = vel;
			}
			prev = pts;
		}
		const top = (m: Map<string, [number, number]>, dp: number) => [...m.entries()].sort((a, b) => b[1][0] - a[1][0]).slice(0, 3)
			.map(([n, [s, t]]) => `${n} ${s.toFixed(dp)}@${t.toFixed(2)}`).join("  ");
		say(`${pad(clip, 13)} @${pad(String(speed), 4)} vel ${top(worstV, 1)}`);
		say(`${" ".repeat(19)}acc ${top(worstA, 0)}`);
	}

	say("");
	say("== REACH  swing frames spent at the leg's own length, and the height that buys ==");
	say("== PLANT  how far the solver moves a foot the planner put on the floor ==");
	for (const clip of Object.keys(SCENARIOS)) {
		const speed = paceOf(clip);
		let swing = 0, saturated = 0, near = 0, rise = 0, planted = 0, moved = 0, slip = 0, slipAt = 0;
		for (let f = START; f < END; f++) {
			const t = f / HZ, input = sampleScenario(clip, t, speed, "reach").input, p = solvePose(input);
			for (let i = 0; i < 2; i++) {
				const want = input.footTargets![i]!, d = p.hips[i]!.distanceTo(p.ankles[i]!);
				const off = p.feet[i]!.distanceTo(want.point);
				if (want.contact) { planted++; if (off > .0005) moved++; if (off > slip) { slip = off; slipAt = t; } continue; }
				swing++;
				if (d > SWING_REACH - .0005) saturated++;
				if (d > SWING_REACH - .05) near++;
				rise = Math.max(rise, p.feet[i]!.y - want.point.y);
			}
		}
		say(`${pad(clip, 13)} @${pad(String(speed), 4)} swing at limit ${pad((100 * saturated / Math.max(1, swing)).toFixed(1) + "%", 6)} within 5cm ${pad((100 * near / Math.max(1, swing)).toFixed(1) + "%", 6)} unplanned rise ${pad((rise * 1000).toFixed(0) + "mm", 6)} | plant moved ${pad((100 * moved / Math.max(1, planted)).toFixed(1) + "%", 6)} worst ${(slip * 1000).toFixed(1)}mm@${slipAt.toFixed(2)}`);
	}

	say("");
	say("== ACTIONS  worst joint speed and acceleration through the clips the engine gives ==");
	// The scenarios above are locomotion. A catch, a throw and a contest are the frames a
	// viewer is actually watching, they are the shortest windows the engine gives, and
	// nothing measured them: the pose sheet photographs two frames of a throw and the
	// tests bound the release and the recovery, but neither can see the middle.
	for (const clip of ["pass", "shot", "wallPass", "releaseRecover", "block", "lowGather", "wideGather", "highGather", "carry", "hold", "chase", "procedure"]) {
		const speed = CLIPS[clip]!.speed, span = clipDuration(clip, speed);
		let prev: [string, V][] | null = null, prevVel: Map<string, V> | null = null;
		const worstV = new Map<string, [number, number]>(), worstA = new Map<string, [number, number]>();
		for (let f = 0; f <= Math.round(span * HZ); f++) {
			const t = f / HZ, pts = joints(solvePose(sampleClip(clip, t, speed, "p07").input));
			if (prev) {
				const vel = new Map<string, V>();
				for (let i = 0; i < pts.length; i++) {
					const name = pts[i]![0], v = pts[i]![1].clone().sub(prev[i]![1]).multiplyScalar(HZ);
					vel.set(name, v);
					if (v.length() > (worstV.get(name)?.[0] ?? 0)) worstV.set(name, [v.length(), t]);
					if (prevVel) {
						const a = v.clone().sub(prevVel.get(name)!).length() * HZ;
						if (a > (worstA.get(name)?.[0] ?? 0)) worstA.set(name, [a, t]);
					}
				}
				prevVel = vel;
			}
			prev = pts;
		}
		const top = (m: Map<string, [number, number]>, dp: number) => [...m.entries()].sort((a, b) => b[1][0] - a[1][0]).slice(0, 3)
			.map(([n, [s, t]]) => `${n} ${s.toFixed(dp)}@${t.toFixed(2)}`).join("  ");
		say(`${pad(clip, 15)} @${pad(String(speed), 4)} ${span.toFixed(2)}s  vel ${top(worstV, 1)}`);
		say(`${" ".repeat(22)}acc ${top(worstA, 0)}`);
	}

	say("");
	say("== FATIGUE  what a tired carriage costs, measured off a steady run at 4 m/s ==");
	// The engine has always known how tired an athlete is; nothing in the picture did.
	// A real match runs a median fatigue near .1 and tops out around .35 in the last
	// minutes of a Turn, so those are the rows worth having.
	say("fatigue | trunk lean deg | hip height m | hand travel m | head above hip m | shoulder rise mm");
	for (const fatigue of [0, .1, .2, .35, .6]) {
		let lean: [number, number] = [180, -180], hip: [number, number] = [9, -9], hand = 0, head = 0;
		const arc: ReturnType<typeof solvePose>[] = [];
		for (let f = 120; f < 4 * HZ; f++) {
			const input = sampleScenario("steadyRun", f / HZ, 4, "tired").input;
			const p = solvePose({ ...input, fatigue });
			arc.push(p);
			const angle = deg(Math.atan2(-(p.chest.z - p.pelvis.z), p.chest.y - p.pelvis.y));
			lean = [Math.min(lean[0], angle), Math.max(lean[1], angle)];
			hip = [Math.min(hip[0], p.pelvis.y), Math.max(hip[1], p.pelvis.y)];
			head = Math.max(head, p.head.y - p.pelvis.y);
		}
		for (let i = 0; i < 2; i++) for (const a of arc) for (const b of arc) hand = Math.max(hand, a.hands[i]!.distanceTo(b.hands[i]!));
		const rise = Math.max(...arc.map(p => p.shoulders[1]!.y - p.chest.y));
		say(`${pad(fatigue.toFixed(2), 7)} | ${lean[0].toFixed(1)}..${lean[1].toFixed(1)} | ${hip[0].toFixed(3)}..${hip[1].toFixed(3)} | ${hand.toFixed(3)} | ${head.toFixed(3)} | ${(rise * 1000).toFixed(1)}`);
	}

	say("");
	say("== MATCH  the stride on a real floor: feet's phase separation while running, and step evenness ==");
	{
		// Ninety seconds of a real match through the broadcast's path: 20 Hz snapshots into
		// the replay buffer, the track interpolated at 60 Hz. "Running" is above 2.2 m/s and
		// not in a leap. Half a cycle apart is a stride; anything else is a gallop, and
		// nought is a two-footed hop.
		const match = openMatch(makeMatch("motion-probe", 300)), buffer = new ReplayBuffer(100000);
		const snapshots = [];
		for (let t = 0; t < 90;) { t = Math.round((t + .05) * 1000) / 1000; const f = match.advanceTo(t); snapshots.push(f.snapshot); if (f.result) break; }
		buffer.append(snapshots);
		const bins = new Array(10).fill(0), before = new Map<string, boolean[]>(), falls = new Map<string, number[]>();
		let running = 0;
		for (let i = 0; i < 90 * 60; i++) {
			const s = buffer.sample(i / 60);
			if (!s?.motion) continue;
			for (const p of s.players) {
				const m = s.motion[p.id];
				if (!m || !p.visible) continue;
				const contacts = m.feet.map(f => f.contact), was = before.get(p.id);
				before.set(p.id, contacts);
				if (m.speed <= 2.2 || m.airborne) continue;
				running++;
				bins[Math.min(9, Math.floor((((m.feet[1]!.phase - m.feet[0]!.phase) % 1 + 1) % 1) * 10))]++;
				if (was) for (let k = 0; k < 2; k++) if (contacts[k] && !was[k]) { if (!falls.has(p.id)) falls.set(p.id, []); falls.get(p.id)!.push(i / 60); }
			}
		}
		const ratios: number[] = [];
		for (const steps of falls.values()) for (let j = 2; j < steps.length; j++) {
			const a = steps[j - 1]! - steps[j - 2]!, b = steps[j]! - steps[j - 1]!;
			if (a > .1 && b > .1 && a < .6 && b < .6) ratios.push(Math.max(a, b) / Math.min(a, b));
		}
		ratios.sort((x, y) => x - y);
		say(`running samples ${running}; feet apart by tenths of a cycle: ` + bins.map((n, i) => `${(i / 10).toFixed(1)}:${(100 * n / Math.max(1, running)).toFixed(0)}%`).join(" "));
		say(`consecutive steps ${ratios.length}; duration ratio median ${ratios[ratios.length >> 1]?.toFixed(2)}  p90 ${ratios[Math.floor(ratios.length * .9)]?.toFixed(2)}  share over 1.3x ${(100 * ratios.filter(r => r > 1.3).length / Math.max(1, ratios.length)).toFixed(0)}%`);
	}

	const text = lines.join("\n") + "\n";
	mkdirSync(new URL("../artifacts/", import.meta.url), { recursive: true });
	writeFileSync(new URL("../artifacts/motion-probe.txt", import.meta.url), text);
	process.stdout.write("\n" + text);
});
