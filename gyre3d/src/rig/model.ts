import { RIG, soleLift } from "./dimensions";
import * as T from "three";
import { material } from "../arena";
import type { Kit } from "../kit";
import { SpineCurve, solvePose } from "./pose";
import type { Pose, PoseInput } from "./pose";
import { COLLAR, JERSEY, numberPanel, SHORTS } from "./trunk";
import { girth, Skin } from "./skin";
import { Squad } from "./squad";
import { ARM, CUFF, FINGERS, LEG, LimbCurve, PALM, SHORT_LEG, SLEEVE, THUMB, splitOf } from "./limb";
import { BEARD, BEARD_ARC, HAIRCUTS, HAIR_DRAPE, NECK, SKULL, SKULL_LINE } from "./head";
import { SHOE, SHOE_LINE, SOLE, SOLE_ARC } from "./foot";
import { capsulesOf } from "../soft/bodies";
import type { BodyCapsule } from "../soft/bodies";
import type { Collider } from "../soft/collide";
import { tissueAt } from "../soft/tissue";
import type { TissueDrive } from "../soft/tissue";

/** Production geometry, shared verbatim by the broadcast and Player Lab.
 *
 * The body used to be primitives: a lathe, cylinders for every bone, and a sphere
 * wedged into every joint to cover the gap two cylinder ends leave between them. Nothing
 * bent, so nothing could be soft where a body is soft, and nothing carried a profile,
 * so a thigh, a calf and a forearm all tapered linearly from one radius to another.
 *
 * The trunk, both legs and both arms are now `Skin`s: tubes of rings threaded on a curve
 * that is re-solved every frame. The knee and the elbow are surface rather than a ball
 * parked in a gap, and the five joint spheres that used to be needed are gone. */
/** Twelve complexions, each with the hair tone that reads with it.
 *
 * Skin used to be four tones picked with `number % 4`, and because the broadcast
 * numbers a roster 1..n, both sides walked the same short cycle in the same
 * order: every fourth player on the floor was a visible repeat of a team-mate,
 * and the home and away lines mirrored each other. The table is longer and the
 * index is hashed off the club and the number, so a squad reads as a squad. */
const COMPLEXIONS: readonly (readonly [skin: number, hair: number])[] = [
	[0xf3d5c0, 0x8a6a45], [0xecc3a4, 0x6b4a2f], [0xe0b18c, 0x4a3527], [0xd7aa87, 0x2f2a26],
	[0xc99a72, 0x3a2a20], [0xc49673, 0x25272b], [0xb07f5b, 0x22201e], [0xa5744f, 0x1c1a19],
	[0x946b50, 0x201c1a], [0x82573c, 0x191615], [0x6f4c3c, 0x171514], [0x5a3a2a, 0x141212],
];

/** Deterministic per-athlete pick: the same club and number always dress the same.
 *
 * The stride is coprime with the table length, so a roster numbered 1..12 takes
 * every entry exactly once instead of clustering; the stride and the offset come
 * off the club, so two lines on the floor never line up shirt-for-shirt -- and a
 * club looks like itself from fixture to fixture, which keying on the side could
 * never do (the same squad was two different squads home and away). */
const COMPLEXION_STRIDES = [5, 7, 11];
const complexion = (seed: number, number: number) => {
	const stride = COMPLEXION_STRIDES[seed % COMPLEXION_STRIDES.length]!;
	return COMPLEXIONS[(number * stride + seed * 5) % COMPLEXIONS.length]!;
};

/** A bone's share of its own limb, so the rings are spaced evenly across the joint. */
const LEG_SPLIT = splitOf(RIG.thigh, RIG.shin), ARM_SPLIT = splitOf(RIG.upperArm, RIG.forearm);

export class PlayerModel {
	/** A bone, not a group: it is the frame every piece of the body is threaded in, and
	 * the squad's skeleton carries it into the world. See `squad.ts`. */
	readonly root = new T.Bone();
	pose!: Pose;
	private spine = new SpineCurve();
	/** One curve per limb, re-solved every frame and shared by everything worn on it. */
	private legs = [new LimbCurve(), new LimbCurve()];
	private arms = [new LimbCurve(), new LimbCurve()];
	private palms = [new LimbCurve(), new LimbCurve()];
	private thumbs = [new LimbCurve(), new LimbCurve()];
	/** Two per hand: the index-and-middle pair and the ring-and-little pair. */
	private fingers = [[new LimbCurve(), new LimbCurve()], [new LimbCurve(), new LimbCurve()]];
	private trunkSkins: Skin[] = [];
	private legSkins: Skin[][] = [];
	private armSkins: Skin[][] = [];
	private head = new T.Bone();
	private neck: Skin;
	private throat = new LimbCurve();
	private shoes: T.Bone[] = [];
	private handSkins: Skin[][] = [];
	private bands: Skin[] = [];
	/** Every piece the soft pass can press on, in athlete space, with which foot's
	 * footfall its flesh takes: a leg takes its own, and the trunk and the arms take a
	 * share of both. The head, the hair and the shoes live in frames of their own. */
	private softSkins: { skin: Skin; foot: 0 | 1 | null }[] = [];
	private tissue = new T.Vector3();
	private legDrive: TissueDrive = { accel: new T.Vector3(), feet: [] };
	private scratch = new T.Vector3();
	private scratchQuat = new T.Quaternion();
	/** The eyes' frames, for the one thing on a body that moves while the body does not. */
	private eyes: T.Bone[] = [];
	/** Every frame the squad draws this body in, for `collapse`. */
	private frames: T.Bone[] = [];
	/** The squad this body is drawn by, and whether it is this body's own. */
	private readonly squad: Squad;
	private readonly own: Squad | null;
	/** The fall of hair, which is the one part of the head that is not rigid on it. */
	private hair!: Skin;
	private hairDrape = new T.Vector3();
	private blinkAt = 0;
	private blinkEvery = 4;
	constructor(readonly kit: Kit, readonly number: number, squad?: Squad) {
		// Four surfaces, four roughnesses. Skin catches a highlight, a jersey is knitted
		// cloth and catches almost none, a shoe upper is coated and catches more than
		// either, and hair is somewhere between skin and cloth. One value for all of them
		// is one material pretending to be four, and it is most of why a procedural body
		// reads as plastic however good its silhouette is. The materials are the squad's,
		// shared by every body it draws; what is this body's own -- its tone, its club's
		// colours -- is a tint on its vertices.
		this.own = squad ? null : new Squad();
		const team = this.squad = squad ?? this.own!;
		const mats = team.materials;
		const [tone, hairTone] = complexion(kit.seed, number);
		// A beard is not the hair on the head: it grows in lighter and warmer, and on a
		// pale athlete with near-black hair the same tone reads as a mask rather than as
		// a beard. Lifted a fifth of the way to the skin it is growing out of.
		const beardTone = new T.Color(hairTone).lerp(new T.Color(tone), .22);
		const armband = material(kit.trim, { roughness: .70 });
		// How heavily this athlete is built. Only the flesh and the kit on it: the bones
		// are one set of lengths for everybody, because the gait is derived from them.
		const build = 1 + ((number * 9 + 4) % 11 / 10 - .5) * .13;
		this.root.add(this.head);
		// Every piece goes into the squad's batch, bound to the frame it is threaded in:
		// the body's for the trunk and limbs, the head's for the skull and the face, a
		// foot's for each shoe. The armbands stay their own meshes, because they are
		// shown and hidden with the Warden's chain.
		const batch = team.batch;
		const body = team.bone(this.root), skull = team.bone(this.head);
		this.frames.push(this.root, this.head);
		// The kit is rings of one curve rather than three solids hung off one origin: see
		// `trunk.ts` for what the old waist did the moment the shoulders turned.
		// A number is a panel, and the two panels are different shapes.
		// The squad prints it: the glyph is drawn to the panel's own aspect, on the squad's one sheet.
		const printed = (back: boolean) => {
			const panel = numberPanel(back), rings = girth(panel.profile, build);
			panel.profile = rings; panel.bone = body;
			const across = 2 * rings[0]![1] * Math.sin((panel.to! - panel.from!) / 2);
			const skin = new Skin(panel, mats.print, this.root, batch);
			team.print(skin, number, across / (rings.at(-1)![0] - rings[0]![0]), kit.ink);
			return skin;
		};
		const jersey = kit.jersey, shorts = kit.shorts, skin = tone, hair = hairTone;
		this.trunkSkins.push(new Skin({ profile: girth(SHORTS, build), radial: 26, flatten: .66, soft: { cls: "soft", weight: .35 }, tint: shorts, bone: body }, mats.shorts, this.root, batch));
		// The jersey hem is loose and the waistband under it is not.
		this.trunkSkins.push(new Skin({ profile: girth(JERSEY, build), radial: 30, flatten: .66, drape: [.235, .020, .34], soft: { cls: "soft", weight: .35 }, tint: jersey, bone: body }, mats.jersey, this.root, batch));
		this.trunkSkins.push(new Skin({ profile: girth(COLLAR, build), radial: 26, tint: shorts, bone: body }, mats.shorts, this.root, batch));
		this.trunkSkins.push(printed(true), printed(false));
		// The neck spans collar to skull in world space: a stabilised head no longer
		// carries its own neck away from the collar it is supposed to sit in.
		this.neck = new Skin({ profile: girth(NECK, build), radial: 16, caps: false, tint: skin, bone: body }, mats.skin, this.root, batch);
		// Crown, chin, jaw and occiput, on a centreline that is not straight: see `head.ts`.
		// Times SEVEN, not three. There are three haircuts and `number * 3` is a multiple of
		// three for every number there is, so the whole of one side wore one cut and the
		// whole of the other wore another -- and the third was never drawn at all. A squad
		// with one haircut in it is the same athlete instanced fourteen times, which is the
		// thing every trait here exists to avoid.
		const cut = HAIRCUTS[(number * 7 + kit.seed) % HAIRCUTS.length]!;
		for (const [profile, mat, tint] of [
			[SKULL, mats.skin, skin],
			[cut.cap, mats.hair, hair],
		] as const) new Skin({ profile, caps: true, bounds: .4, radial: 26, tint, bone: skull }, mat, this.head, batch).update(SKULL_LINE);
		// The back two thirds only, because a hairline is high at the brow and low at the
		// nape and one stack of level rings can only cut it flat. This is the one piece of
		// the head that is re-solved every frame: its ends are not attached to anything.
		this.hair = new Skin({ profile: cut.back, caps: true, bounds: .4, radial: 24,
			from: -cut.arc, to: cut.arc, drape: HAIR_DRAPE, tint: hair, bone: skull }, mats.hair, this.head, batch);
		// No two skulls are the same shape either, and at courtside range that reads long
		// before proportion does. Small, and deterministic per athlete, like the kit.
		const shape = (stride: number, spread: number) => 1 + ((number * stride + 5) % 7 / 6 - .5) * spread;
		this.head.scale.set(shape(5, .075), shape(11, .070), shape(13, .065));
		// A third of a squad has a beard, and a face that is the same face fourteen times
		// with the hair changed is still one athlete instanced fourteen times.
		if ((number * 4 + kit.seed * 2) % 3 === 0)
			new Skin({ profile: BEARD, radial: 22, bounds: .4, ...BEARD_ARC, tint: beardTone, bone: skull }, mats.beard, this.head, batch).update(SKULL_LINE);
		// The face, on the skull the rings just built. A brow used to be a pale ball stood
		// proud of the forehead, which catches the key light and reads as a bandage; what
		// a brow does is shade the eye under it, so it is the socket that is modelled and
		// the ridge is only the hair on it.
		// And no two faces are quite the same one. Nose, mouth, brow and the set of the
		// eyes all take a few per cent of their own off the athlete's number, which at
		// courtside range is the difference between a squad and a production run.
		// Thirteen, and a stride per feature. Nine steps of nine only give nine distinct
		// faces when the stride is coprime with the nine -- `trait(3)` walked three of them
		// and stopped -- and two strides that agree modulo it are one feature wearing two
		// names: the brow rose exactly when the nose did, on every athlete, because 29 and
		// 11 are the same number here. Ten strides, all distinct and none of them zero.
		const trait = (stride: number, spread: number) => 1 + ((number * stride + 3) % 13 / 12 - .5) * spread;
		/** A feature is placed once, in the frame of the bone it rides on -- the head's,
		 * or an eye's own -- and drawn in that material's shared draw. The features are a
		 * centimetre or two across; on a shadow map whose texel is three centimetres of
		 * court they draw nothing, and they were ten shadow-pass draws per athlete on the
		 * floor, more than the whole rest of the body, so none of them casts one. */
		const fixed = (geometry: T.BufferGeometry, mat: T.Material, at: [number, number, number], scale: [number, number, number], rotation: [number, number, number] = [0, 0, 0], bone = skull, tint?: T.ColorRepresentation) =>
			batch.attach(geometry.applyMatrix4(new T.Matrix4().compose(new T.Vector3(...at), new T.Quaternion().setFromEuler(new T.Euler(...rotation)), new T.Vector3(...scale))), mat, { bone, tint, castShadow: false });
		fixed(new T.SphereGeometry(.0227, 14, 12), mats.skin, [0, -.0112, -.0951 * trait(2, .10)], [.62 * trait(3, .26), 1.15 * trait(4, .22), .92 * trait(5, .30)], undefined, skull, skin);
		fixed(new T.SphereGeometry(.0181, 14, 10), mats.lip, [0, -.0464, -.0812], [.86 * trait(6, .22), .21, .34]);
		for (const sign of [-1, 1]) {
			// The ear sits on the widest part of the head, which is above and behind the eye,
			// and stands off it: an ear flush with the skull is a mark drawn on one.
			fixed(new T.SphereGeometry(.0272, 12, 10), mats.skin, [sign * .0895, .0032, .0030], [.38, 1.00, .56], [.10, 0, -sign * .17], skull, skin);
			const set = trait(7, .14);
			// The eye has a frame of its own so that it can blink: the lid is the ball
			// squashed about its own centre, which a bone at that centre does for free.
			const eye = new T.Bone(); eye.position.set(sign * .0291 * set, .0100, -.0865); this.head.add(eye);
			this.eyes.push(eye); this.frames.push(eye);
			fixed(new T.SphereGeometry(.0100, 12, 10), mats.sclera, [0, 0, 0], [1.12, .74, .52], undefined, team.bone(eye));
			fixed(new T.SphereGeometry(.0054, 10, 8), mats.iris, [sign * .0296 * set, .0094, -.0917], [1, 1, .6]);
			fixed(new T.SphereGeometry(.0196, 10, 8), mats.hair, [sign * .0310 * set, .0262 * trait(8, .30), -.0847], [1.00 * trait(9, .20), .22, .30], [0, 0, -sign * .12 * trait(10, .70)], skull, hair);
		}
		for (const sign of [-1, 1]) {
			// A limb runs into a hip or a hand at one end and a shoe at the other, so
			// neither end wants a lid. A sleeve and the leg of a pair of shorts do: the
			// cuff is the ring the arm comes out of.
			this.legSkins.push([
				new Skin({ profile: girth(LEG, build), radial: 18, caps: false, soft: { cls: "firm", weight: 1 }, tint: skin, bone: body }, mats.skin, this.root, batch),
				// The hem swings, but not further than it has room to. A hem that takes the whole
				// drape moves three centimetres, and it stands three from the thigh: a swing leg
				// put its own thigh out through the front of the shorts, a tongue of skin above
				// the hem, on every stride of every carry.
				new Skin({ profile: girth(SHORT_LEG, build), radial: 20, flatten: .90, caps: true, drape: [.230, .438, .70], soft: { cls: "firm", weight: .7 }, tint: shorts, bone: body }, mats.shorts, this.root, batch),
			]);
			this.armSkins.push([
				new Skin({ profile: girth(ARM, build), radial: 16, caps: false, soft: { cls: "firm", weight: .35 }, tint: skin, bone: body }, mats.skin, this.root, batch),
				// A cuff that takes the whole drape moves two centimetres and stands one and a
				// quarter off the arm inside it, so a driving arm came through its own sleeve.
				new Skin({ profile: girth(SLEEVE, build), radial: 20, flatten: .94, caps: true, drape: [.150, .352, .45], soft: { cls: "firm", weight: .35 }, tint: jersey, bone: body }, mats.jersey, this.root, batch),
				new Skin({ profile: girth(CUFF, build), radial: 20, flatten: .94, caps: false, drape: [.150, .352, .45], tint: shorts, bone: body }, mats.shorts, this.root, batch),
			]);
			this.handSkins.push([
				new Skin({ profile: girth(PALM, build), radial: 14, caps: true, bounds: .4, tint: skin, bone: body }, mats.skin, this.root, batch),
				new Skin({ profile: girth(FINGERS, build), radial: 10, caps: true, bounds: .4, tint: skin, bone: body }, mats.skin, this.root, batch),
				new Skin({ profile: girth(FINGERS, build), radial: 10, caps: true, bounds: .4, tint: skin, bone: body }, mats.skin, this.root, batch),
				new Skin({ profile: girth(THUMB, build), radial: 10, caps: true, bounds: .4, tint: skin, bone: body }, mats.skin, this.root, batch),
			]);
			// The shoe is rigid in its own frame, so its rings are solved once and never
			// again -- but they are rings, not a capsule with a box under it: see `foot.ts`.
			const foot = new T.Bone(); this.root.add(foot); this.shoes.push(foot); this.frames.push(foot);
			const sole = team.bone(foot);
			new Skin({ profile: SHOE, radial: 20, caps: true, bounds: .32, bone: sole }, mats.shoe, foot, batch).update(SHOE_LINE);
			new Skin({ profile: SOLE, radial: 16, bounds: .32, ...SOLE_ARC, bone: sole }, mats.sole, foot, batch).update(SHOE_LINE);
			// The armband sits on the forearm, below the cuff: worn on the humerus it would
			// be under the sleeve, which is a band nobody can see.
			this.bands.push(new Skin({ profile: [[.560, .0524], [.575, .0538], [.625, .0532], [.640, .0512]], radial: 16, caps: false }, armband, this.root));
		}
		// A blink is the one thing on a body that moves while the body does not, and at
		// courtside range an athlete standing through a stoppage without one is a
		// waxwork. Every athlete has their own rate and their own offset in it, so a
		// stopped clock is not fourteen people blinking in time.
		for (const skin of this.trunkSkins) this.softSkins.push({ skin, foot: null });
		this.softSkins.push({ skin: this.neck, foot: null });
		for (let i = 0; i < 2; i++) {
			for (const skin of this.legSkins[i]!) this.softSkins.push({ skin, foot: i as 0 | 1 });
			for (const skin of this.armSkins[i]!) this.softSkins.push({ skin, foot: null });
			for (const skin of this.handSkins[i]!) this.softSkins.push({ skin, foot: null });
			this.softSkins.push({ skin: this.bands[i]!, foot: null });
		}
		this.blinkEvery = 3.4 + (number * 7 % 11) / 11 * 3.6;
		this.blinkAt = (number * 5 % 13) / 13 * this.blinkEvery;
		this.update({ id: String(number), time: 0, speed: 0, distance: 0, action: "idle" });
		// A body with a squad of its own is the whole squad: build it and hang it here. A
		// body in a shared squad is built when the squad is, once every body is in it.
		if (this.own) { this.own.commit(); this.root.add(this.own.root); }
	}
	/**
	 * Take this body out of the picture without taking its rows out of the squad's
	 * buffers: every frame it is drawn in is flattened to nothing, so its triangles have
	 * no area and rasterise nothing, in the camera pass and the shadow pass alike. The
	 * scene stops updating a hidden athlete's matrices, so the flattening holds until
	 * the athlete is shown again and the next update recomposes them.
	 */
	collapse(): void { for (const frame of this.frames) frame.matrixWorld.makeScale(0, 0, 0); }
	update(input: PoseInput, warden = false): Pose {
		const p = this.pose = solvePose(input);
		const up = new T.Vector3(0, 1, 0);
		this.spine.from(p);
		for (const trunk of this.trunkSkins) trunk.update(this.spine, p.drape);
		this.head.position.copy(p.head); this.head.quaternion.copy(p.headQuat);
		// 120 ms, closing faster than it opens, and nothing at all for the rest of it.
		const since = ((input.time - this.blinkAt) % this.blinkEvery + this.blinkEvery) % this.blinkEvery;
		const shut = since < .12 ? Math.sin(Math.PI * since / .12) ** .55 : 0;
		for (const eye of this.eyes) eye.scale.y = 1 - .94 * shut;
		// Hair lags what the body is doing, and it does it in the head's own frame, which
		// is not the athlete's: the head is stabilised against the trunk, so a drape read
		// in body axes would swing the ends the wrong way through every lean.
		this.hair.update(SKULL_LINE, this.hairDrape.copy(p.drape)
			.applyQuaternion(this.scratchQuat.copy(p.headQuat).invert()).multiplyScalar(.6));
		const collar = p.chest.clone().addScaledVector(up.clone().applyQuaternion(p.chestQuat), -.048);
		const skull = p.head.clone().addScaledVector(up.clone().applyQuaternion(p.headQuat), -.060);
		// A neck leans out of the collar and back in under the jaw rather than running
		// straight between the two, so it is a two-bone curve like everything else.
		this.throat.set(collar, collar.clone().lerp(skull, .5).addScaledVector(new T.Vector3(0, 0, 1).applyQuaternion(p.chestQuat), .006), skull,
			new T.Vector3(0, 0, 1).applyQuaternion(p.chestQuat), .5);
		this.neck.update(this.throat);
		for (let i = 0; i < 2; i++) {
			const sign = i ? 1 : -1;
			// Which way the joint opens when the limb is straight and its own fold plane
			// says nothing. The knee tracks the toe, as it does in the pose solver; the
			// elbow points back along the chest.
			const kneeward = this.scratch.set(0, 0, -1).applyAxisAngle(up, p.footYaw[i]!).add(new T.Vector3(sign * .05, 0, 0)).normalize();
			this.legs[i]!.set(p.hips[i]!, p.knees[i]!, p.ankles[i]!, kneeward, LEG_SPLIT);
			for (const layer of this.legSkins[i]!) layer.update(this.legs[i]!, p.drape);
			const elbowward = new T.Vector3(0, 0, 1).applyQuaternion(p.chestQuat);
			this.arms[i]!.set(p.shoulders[i]!, p.elbows[i]!, p.hands[i]!, elbowward, ARM_SPLIT);
			for (const layer of this.armSkins[i]!) layer.update(this.arms[i]!, p.drape);
			this.hand(i, p.handCurl[i]!, p.handRoll[i]!);
			const pitch = p.footPitch[i]!, roll = p.footRoll[i]!;
			this.shoes[i]!.rotation.set(pitch, p.footYaw[i]!, roll, "YXZ");
			this.shoes[i]!.position.copy(p.feet[i]!).add(new T.Vector3(0, soleLift(pitch, roll), -.018));
			const band = this.bands[i]!; band.mesh.visible = warden;
			if (warden) band.update(this.arms[i]!);
		}
		return p;
	}
	/** The hand, off the end of the forearm the arm curve already solved.
	 *
	 * A hand used to be a ball five centimetres across parked on the IK target, which is
	 * neither the size nor the shape of one and is the first thing the eye goes to on a
	 * carry or a block. The wrist takes the forearm's own frame -- which is already rolled
	 * so that the palm faces the way a palm faces -- the knuckles continue it, and the
	 * fingers fold off them by however much the pose says the hand is closed. */
	private hand(i: number, curl: number, roll: number) {
		const wristQuat = new T.Quaternion(), wrist = new T.Vector3();
		this.arms[i]!.at(1, wrist, wristQuat);
		// The forearm's own frame faces the palm the way the elbow points, which is
		// forward on a running arm: a flat paddle. The wrist turns about the forearm to
		// put the palm where the pose says it belongs.
		wristQuat.multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), roll));
		const along = new T.Vector3(0, 1, 0).applyQuaternion(wristQuat);
		const back = new T.Vector3(0, 0, 1).applyQuaternion(wristQuat);
		const across = new T.Vector3(1, 0, 0).applyQuaternion(wristQuat);
		// The IK target is the middle of the hand, not the wrist joint, so the chain is
		// stood back off it: an arm that grew a hand's length would reach a ball it should
		// not, and every carry and contest offset above was authored against the target.
		wrist.addScaledVector(along, -.030);
		const knuckles = wrist.clone().addScaledVector(along, .070);
		this.palms[i]!.set(wrist, wrist.clone().lerp(knuckles, .5), knuckles, back, .5);
		// Fingers fold toward the palm, which is the side the elbow does not point at, and
		// they fold at two joints. The pair on the little-finger side travels further than
		// the pair on the index side, which is what makes a relaxed fist a wedge.
		const radial = across.clone().multiplyScalar(i ? -1 : 1);
		for (const [pair, offset, deep] of [[0, .0196, 1.00], [1, -.0196, 1.14]] as const) {
			const root = knuckles.clone().addScaledVector(radial, offset);
			const first = along.clone().applyAxisAngle(across, -(.10 + curl * 1.22 * deep));
			const last = along.clone().applyAxisAngle(across, -(.10 + curl * 2.20 * deep));
			const middle = root.clone().addScaledVector(first, .042).addScaledVector(radial, offset * .10);
			this.fingers[i]![pair]!.set(root, middle, middle.clone().addScaledVector(last, .044), back, .488);
		}
		// The thumb leaves the radial edge of the palm and closes across it, a good deal
		// less than the fingers do: a thumb folded like a finger is a mitten again.
		const base = wrist.clone().addScaledVector(along, .032).addScaledVector(radial, .024);
		const knuckle = base.clone().addScaledVector(along, .030).addScaledVector(radial, .020).addScaledVector(back, -.008);
		const tip = knuckle.clone().addScaledVector(along.clone().addScaledVector(radial, -.30).addScaledVector(back, -.55 - curl * .70).normalize(), .046);
		this.thumbs[i]!.set(base, knuckle, tip, back, .46);
		this.handSkins[i]![0]!.update(this.palms[i]!);
		this.handSkins[i]![1]!.update(this.fingers[i]![0]!);
		this.handSkins[i]![2]!.update(this.fingers[i]![1]!);
		this.handSkins[i]![3]!.update(this.thumbs[i]!);
	}
	/** The soft pass, after `update` has threaded every piece: carry the flesh and press
	 * the surfaces out of whatever is in them. `colliders` are in athlete space. Nothing
	 * happens to a piece with nothing to do, so with no colliders and no drive the body
	 * is the body `update` drew. */
	deform(soft: { colliders: readonly Collider[]; tissue: TissueDrive | null }): void {
		for (const { skin, foot } of this.softSkins) {
			let flesh: T.Vector3 | null = null;
			if (soft.tissue && skin.soft) {
				let drive = soft.tissue;
				if (foot !== null) {
					const own = soft.tissue.feet[foot];
					this.legDrive.accel.copy(soft.tissue.accel); this.legDrive.feet = own ? [own] : []; drive = this.legDrive;
				}
				flesh = tissueAt(skin.soft.cls, skin.soft.weight, drive, this.tissue);
			}
			skin.deform(soft.colliders, flesh);
		}
	}
	/** The body as capsules, in athlete space, for `soft/bodies.ts`. */
	capsules(out: BodyCapsule[]): BodyCapsule[] { return capsulesOf(this.pose, out); }
	/** The whole squad's, since the body's surfaces are drawn with everyone else's. */
	setWireframe(enabled: boolean) {
		this.squad.setWireframe(enabled);
		this.root.traverse(o => { if (o instanceof T.Mesh && o.material instanceof T.MeshStandardMaterial) o.material.wireframe = enabled; });
	}
	/** What is this body's alone: the armbands, and a squad of its own if it has one. A shared squad is its owner's to dispose. */
	dispose() {
		this.own?.dispose();
		const materials = new Set<T.Material>();
		this.root.traverse(o => { if (o instanceof T.Mesh) { o.geometry.dispose(); for (const m of Array.isArray(o.material) ? o.material : [o.material]) materials.add(m); } });
		for (const m of materials) { if ("map" in m && m.map instanceof T.Texture) m.map.dispose(); m.dispose(); }
		this.root.removeFromParent();
	}
}
