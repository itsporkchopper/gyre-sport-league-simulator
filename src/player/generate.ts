/**
 * Seeded player generator.
 *
 * Five latent clusters (throwing, handling, athletic, defending, mental) each
 * draw one standard normal per player, so attributes within a cluster
 * correlate at about 0.5 and across clusters at about 0.2 through the shared
 * talent scalar. A mold adds a zero-sum shape; `quality` sets the level; age
 * and height nudge the physical keys. Molds, anthropometrics and names draw on
 * their own forks so none of them can shift the ratings stream.
 */

import {
	ATTRIBUTES_BY_CATEGORY,
	ATTRIBUTE_CATEGORIES,
	HEIGHT_MAX_CM,
	HEIGHT_MEAN_CM,
	HEIGHT_MIN_CM,
	HEIGHT_SD_CM,
	SKILL_CAP,
	makeRawRatings,
	type AttributeCategory,
	type RawKey,
	type RawRatings,
} from "../attributes/keys";
import type { Rng } from "../rng/Rng";
import { AGE_MAX, AGE_MIN, AGE_MODE, ageDelta } from "./age";
import { moldOf, pickMold, type ArchetypeId, type Mold } from "./archetypes";
import { syllableName } from "./names";
import type { Player } from "./types";

export interface GenerateOptions {
	id: string;
	/** Talent mean; 1.0 is league average. */
	quality?: number;
	archetype?: ArchetypeId;
	ageRange?: [number, number];
	named?: boolean;
}

type Cluster = "throwing" | "handling" | "athletic" | "defending" | "mental";

const CLUSTER_OF: Record<AttributeCategory, Cluster> = {
	throwing: "throwing",
	handling: "handling",
	movement: "athletic",
	defending: "defending",
	mental: "mental",
	physical: "athletic",
};

const CLUSTERS: readonly Cluster[] = ["throwing", "handling", "athletic", "defending", "mental"];

const clusterOfKey = (key: RawKey): Cluster => {
	for (const cat of ATTRIBUTE_CATEGORIES) {
		if ((ATTRIBUTES_BY_CATEGORY[cat] as readonly RawKey[]).includes(key)) return CLUSTER_OF[cat];
	}
	return "mental";
};

const sizeNudge = (key: RawKey, heightCm: number): number => {
	const dh = heightCm - HEIGHT_MEAN_CM;
	if (key === "strength" || key === "groundBall" || key === "blocking") return dh * 0.4;
	if (key === "agility" || key === "acceleration" || key === "orbitEndurance") return -dh * 0.25;
	return 0;
};

const softCap = (v: number): number => (v > SKILL_CAP ? SKILL_CAP + (v - SKILL_CAP) * 0.3 : v);

const clampRaw = (v: number): number => Math.max(10, Math.min(100, Math.round(v * 10) / 10));

export const generateRatings = (rng: Rng, mold: Mold, heightCm: number, age: number, quality: number): RawRatings => {
	const factors = {} as Record<Cluster, number>;
	for (const c of CLUSTERS) factors[c] = rng.gauss(0, 1);
	const t = rng.gauss(quality, 0.12);
	return makeRawRatings((key) => {
		const v =
			50 +
			(mold.emphasis[key] ?? 0) +
			factors[clusterOfKey(key)] * 8.5 * t +
			rng.gauss(0, 4.5) +
			(t - 1) * 22 +
			sizeNudge(key, heightCm) +
			ageDelta(key, age);
		return clampRaw(softCap(v));
	});
};

export const generatePlayer = (rng: Rng, opts: GenerateOptions): Player => {
	const mold = opts.archetype ? moldOf(opts.archetype) : pickMold(rng.fork("mold"));
	const anthroRng = rng.fork("anthro");
	const heightCm = Math.round(
		anthroRng.gaussTruncated(HEIGHT_MEAN_CM + mold.heightBiasCm, HEIGHT_SD_CM, HEIGHT_MIN_CM, HEIGHT_MAX_CM),
	);
	const [lo, hi] = opts.ageRange ?? [AGE_MIN, AGE_MAX];
	const age = Math.round(anthroRng.triangular(lo, hi, Math.min(hi, Math.max(lo, AGE_MODE))));
	const raw = generateRatings(rng, mold, heightCm, age, opts.quality ?? 1);
	const name = opts.named === false ? `P${opts.id}` : syllableName(rng.fork("name"));
	return { id: opts.id, name, age, anthro: { heightCm }, raw, archetype: mold.id };
};
