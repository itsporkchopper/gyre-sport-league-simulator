import { describe, expect, it } from "vitest";
import { Quaternion, Vector3 } from "three";
import { solvePose, type PoseInput } from "../src/rig/pose";
import { advanceStances, localStances, type RecordedStance } from "../src/rig/stance";
import { clipDuration, sampleClip } from "../src/playerlab/clips";
import { sampleScenario } from "../src/playerlab/scenarios";

const id = "player-a", carrier = new Vector3(-3, 0, -4);
const receiver = (time: number, speed: number, at = carrier): PoseInput => ({
	id, time, speed, distance: 1.5 * time * time, action: "show",
	engage: { at, weight: 1 }, lookAt: at.clone().setY(1.7),
});
const handsRelative = (pose: ReturnType<typeof solvePose>) => pose.hands.map(h => h.clone().sub(pose.pelvis));

// A signal should unfold at a conversational pace, without a throw's explosive reach.
describe("fluid receiver gestures", () => {
	it("keeps a recorded show / cut / recover sequence smooth and repeatable when scrubbed", () => {
		let previous: Vector3[] | undefined, peak = 0;
		const saved: ReturnType<typeof solvePose>[] = [];
		for (let f = 0; f <= 960; f++) {
			const pose = solvePose(sampleScenario("receiverFlow", f / 120, 4, id).input);
			if (f % 120 === 0) saved.push(pose);
			const hands = handsRelative(pose);
			if (previous) peak = Math.max(peak, ...hands.map((h, i) => h.distanceTo(previous![i]!) * 120));
			previous = hands;
		}
		expect(peak).toBeLessThan(7);
		const asking = sampleScenario("receiverFlow", 1.8, 4, id).input;
		expect(asking.stances?.some(s => s.action === "show" && s.weight > .8)).toBe(true);
		const before = sampleScenario("receiverFlow", 2, 4, id), after = sampleScenario("receiverFlow", 5, 4, id);
		expect(before.ball?.x).toBeLessThan(0);
		expect(after.ball?.x).toBeGreaterThan(0);
		expect(after.input.ball, "the receiver is asking, not holding the carrier's ball").toBeUndefined();
		expect(sampleScenario("receiverFlow", 3.5, 4, id).input.speed).toBeGreaterThan(3);
		expect(sampleScenario("receiverFlow", 8, 4, id).input.stances?.every(s => s.weight < .05)).toBe(true);
		for (let t = 8; t >= 0; t--) expect(solvePose(sampleScenario("receiverFlow", t, 4, id).input)).toEqual(saved[t]);
	});
	it("unfolds the signal through acceleration and deceleration", () => {
		for (const accelerating of [true, false]) {
			let previous: Vector3[] | undefined, peak = 0;
			for (let f = 0; f <= 120; f++) {
				const time = f / 120, speed = 3 * (accelerating ? time : 1 - time);
				const hands = handsRelative(solvePose(receiver(time, speed)));
				if (previous) peak = Math.max(peak, ...hands.map((h, i) => h.distanceTo(previous![i]!) * 120));
				previous = hands;
			}
			expect(peak, accelerating ? "starting a cut" : "settling into a show").toBeLessThan(5);
		}
	});
	it("hands the signal across gradually as a distant carrier crosses ahead", () => {
		let previous: Vector3[] | undefined, peak = 0;
		for (let f = 0; f <= 120; f++) {
			const time = f / 120, angle = (time - .5) * Math.PI / 2;
			const at = new Vector3(Math.sin(angle) * 8, 0, -Math.cos(angle) * 8);
			const hands = handsRelative(solvePose({ ...receiver(time, 4, at), distance: 4 * time }));
			if (previous) peak = Math.max(peak, ...hands.map((h, i) => h.distanceTo(previous![i]!) * 120));
			previous = hands;
		}
		expect(peak).toBeLessThan(7);
	});
	it.each([0, 4])("eases into and out of the recorded receiver stance at %s m/s", speed => {
		let layers: RecordedStance[] = [], previous: Vector3[] | undefined, peak = 0;
		for (let f = 0; f <= 360; f++) {
			const time = f / 120;
			layers = advanceStances(layers, { action: time < 1.5 ? "cut" : "idle", pos: { x: 0, y: 0 }, engage: { at: { x: -3, y: 4 }, weight: 1 } }, 1 / 120);
			const hands = handsRelative(solvePose({ ...receiver(0, speed), stances: localStances(layers, new Vector3(), new Quaternion()) }));
			if (previous) peak = Math.max(peak, ...hands.map((h, i) => h.distanceTo(previous![i]!) * 120));
			previous = hands;
		}
		expect(peak).toBeLessThan(4);
	});
	it.each(["show", "cut"])("previews %s with a neutral entry and recovery across the loop", clip => {
		for (const speed of [0, 1.4, 4, 7]) {
			const duration = clipDuration(clip, speed);
			for (const time of [0, duration]) {
				const { input } = sampleClip(clip, time, speed, id);
				const pose = solvePose(input), rest = solvePose({ ...input, engage: undefined });
				pose.hands.forEach((h, i) => expect(h.distanceTo(rest.hands[i]!)).toBeLessThan(.005));
			}
			const end = handsRelative(solvePose(sampleClip(clip, duration - 1 / 120, speed, id).input));
			const start = handsRelative(solvePose(sampleClip(clip, 0, speed, id).input));
			start.forEach((h, i) => expect(h.distanceTo(end[i]!)).toBeLessThan(.06));
			const held = solvePose(sampleClip(clip, duration / 2, speed, id).input);
			expect(held.hands[0]!.y).toBeGreaterThan(held.pelvis.y + .20);
		}
	});
});
