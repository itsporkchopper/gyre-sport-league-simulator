/**
 * Seedable, deterministic pseudo-random number generator.
 *
 * Determinism is the contract (invariant 1): every stochastic process in this
 * engine -- player generation, the match loop, tactics, night form -- draws
 * from an explicit `Rng` instance, never `Math.random()` and never a
 * wall-clock read, so a match can be replayed bit-for-bit from a single seed.
 * Independent subsystems `fork()` a labelled child generator keyed on an
 * entity id (NOT a positional index), so adding a draw to one subsystem never
 * shifts another subsystem's stream. See `labels.ts` for the label catalogue.
 *
 * Algorithm: sfc32 (Small Fast Counting, 32-bit) seeded via a cyrb128 string
 * hash. sfc32 passes PractRand and is more than adequate for simulation.
 *
 * Copied verbatim from mma-sim-game (itself a port of the
 * basketball-league-simulator substrate); only this header, the default seed
 * and the fork-label examples differ.
 */

const cyrb128 = (str: string): [number, number, number, number] => {
	let h1 = 1779033703;
	let h2 = 3144134277;
	let h3 = 1013904242;
	let h4 = 2773480762;

	for (let i = 0; i < str.length; i++) {
		const k = str.charCodeAt(i);
		h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
		h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
		h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
		h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
	}

	h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
	h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
	h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
	h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);

	return [
		(h1 ^ h2 ^ h3 ^ h4) >>> 0,
		(h2 ^ h1) >>> 0,
		(h3 ^ h1) >>> 0,
		(h4 ^ h1) >>> 0,
	];
};

/**
 * A serializable snapshot of the generator. The first four entries are the
 * sfc32 words; an optional fifth carries a cached Box-Muller gaussian spare so
 * a stream paused mid-`gauss()` resumes bit-for-bit.
 */
export type RngState = readonly number[];

export class Rng {
	private a: number;
	private b: number;
	private c: number;
	private d: number;

	/** A cached spare value from the Box-Muller transform (see gauss). */
	private spareGauss: number | undefined;

	constructor(seed: number | string = "gyre") {
		const [a, b, c, d] =
			typeof seed === "number" ? cyrb128(String(seed)) : cyrb128(seed);
		this.a = a;
		this.b = b;
		this.c = c;
		this.d = d;

		// Warm up the generator to wash out low-entropy seeds.
		for (let i = 0; i < 16; i++) {
			this.next();
		}
	}

	/** Restore an Rng from a previously captured state (for serialization). */
	static fromState(state: RngState): Rng {
		const rng = new Rng(0);
		rng.a = (state[0] ?? 0) >>> 0;
		rng.b = (state[1] ?? 0) >>> 0;
		rng.c = (state[2] ?? 0) >>> 0;
		rng.d = (state[3] ?? 0) >>> 0;
		// Restore a cached gaussian spare if the snapshot carried one.
		const spare = state[4];
		rng.spareGauss =
			spare !== undefined && Number.isFinite(spare) ? spare : undefined;
		return rng;
	}

	/**
	 * Capture the internal state so a stream can be resumed exactly. Includes the
	 * cached Box-Muller spare as a fifth entry when one is pending, so resuming
	 * mid-`gauss()` reproduces the exact same sequence.
	 */
	getState(): RngState {
		const base = [this.a >>> 0, this.b >>> 0, this.c >>> 0, this.d >>> 0];
		return this.spareGauss === undefined ? base : [...base, this.spareGauss];
	}

	/**
	 * Derive an independent child generator from this one and a label. The child
	 * stream is deterministic given the parent state + label but does NOT consume
	 * the parent stream, so subsystems stay decoupled and the order in which
	 * forks are taken is irrelevant. Label on an entity id -- `match:` + matchId,
	 * `gen:team:` + teamId, `play:` + teamId + `:` + possessionIndex,
	 * `form:` + matchId + `:` + teamId, `sub:`, `band:`, `shootout:` ...
	 */
	fork(label: string): Rng {
		const [a, b, c, d] = this.getState();
		return new Rng(`${a}:${b}:${c}:${d}:${label}`);
	}

	/** Core sfc32 step. Returns a float in [0, 1). */
	next(): number {
		this.a >>>= 0;
		this.b >>>= 0;
		this.c >>>= 0;
		this.d >>>= 0;
		let t = (this.a + this.b) | 0;
		this.a = this.b ^ (this.b >>> 9);
		this.b = (this.c + (this.c << 3)) | 0;
		this.c = (this.c << 21) | (this.c >>> 11);
		this.d = (this.d + 1) | 0;
		t = (t + this.d) | 0;
		this.c = (this.c + t) | 0;
		return (t >>> 0) / 4294967296;
	}

	/** Uniform float in [min, max). */
	uniform(min: number, max: number): number {
		return min + (max - min) * this.next();
	}

	/** Uniform integer in [min, max] inclusive. */
	int(min: number, max: number): number {
		return Math.floor(this.uniform(min, max + 1));
	}

	/** Bernoulli trial: true with probability p. */
	chance(p: number): boolean {
		return this.next() < p;
	}

	/** Pick a uniformly random element of a non-empty array. */
	pick<T>(arr: readonly T[]): T {
		if (arr.length === 0) {
			throw new Error("Cannot pick from an empty array");
		}
		return arr[this.int(0, arr.length - 1)] as T;
	}

	/**
	 * Pick an element with weighted probability. `weights[i]` is the relative
	 * weight of `arr[i]`. Weights need not sum to 1.
	 */
	weightedPick<T>(arr: readonly T[], weights: readonly number[]): T {
		if (arr.length === 0 || arr.length !== weights.length) {
			throw new Error("weightedPick requires equal-length non-empty arrays");
		}
		let total = 0;
		for (const w of weights) {
			total += Math.max(0, w);
		}
		let r = this.next() * total;
		for (let i = 0; i < arr.length; i++) {
			r -= Math.max(0, weights[i] as number);
			if (r <= 0) {
				return arr[i] as T;
			}
		}
		return arr[arr.length - 1] as T;
	}

	/** In-place Fisher-Yates shuffle using this generator. */
	shuffle<T>(arr: T[]): T[] {
		for (let i = arr.length - 1; i > 0; i--) {
			const j = this.int(0, i);
			const tmp = arr[i] as T;
			arr[i] = arr[j] as T;
			arr[j] = tmp;
		}
		return arr;
	}

	/**
	 * Standard-normal-derived sample with given mean and standard deviation,
	 * via the polar Box-Muller transform (caches the spare deviate).
	 */
	gauss(mean = 0, std = 1): number {
		if (this.spareGauss !== undefined) {
			const v = this.spareGauss;
			this.spareGauss = undefined;
			return mean + std * v;
		}

		let u: number;
		let v: number;
		let s: number;
		do {
			u = this.next() * 2 - 1;
			v = this.next() * 2 - 1;
			s = u * u + v * v;
		} while (s >= 1 || s === 0);

		const mul = Math.sqrt((-2 * Math.log(s)) / s);
		this.spareGauss = v * mul;
		return mean + std * (u * mul);
	}

	/** Gaussian clamped to [min, max] (re-rolled-feel via hard clamp). */
	gaussClamped(mean: number, std: number, min: number, max: number): number {
		const v = this.gauss(mean, std);
		return v < min ? min : v > max ? max : v;
	}

	/**
	 * Truncated gaussian: re-samples (bounded attempts) until the value falls
	 * within [min, max], preserving the bell shape near the bounds rather than
	 * piling probability mass on the edges the way a hard clamp does.
	 */
	gaussTruncated(mean: number, std: number, min: number, max: number): number {
		for (let i = 0; i < 24; i++) {
			const v = this.gauss(mean, std);
			if (v >= min && v <= max) {
				return v;
			}
		}
		return this.gaussClamped(mean, std, min, max);
	}

	/**
	 * Beta-distributed sample in [0, 1] via the sum-of-gammas method. Useful
	 * for skewed talent/probability draws (alpha<beta skews low, alpha>beta
	 * skews high). Falls back gracefully for small shape params.
	 */
	beta(alpha: number, beta: number): number {
		const x = this.gamma(alpha);
		const y = this.gamma(beta);
		const sum = x + y;
		return sum === 0 ? 0.5 : x / sum;
	}

	/** Marsaglia-Tsang gamma sampler (shape k, scale 1). */
	private gamma(k: number): number {
		if (k < 1) {
			const u = this.next();
			return this.gamma(1 + k) * Math.pow(u, 1 / k);
		}
		const d = k - 1 / 3;
		const c = 1 / Math.sqrt(9 * d);
		for (;;) {
			let x: number;
			let v: number;
			do {
				x = this.gauss(0, 1);
				v = 1 + c * x;
			} while (v <= 0);
			v = v * v * v;
			const u = this.next();
			if (u < 1 - 0.0331 * x * x * x * x) {
				return d * v;
			}
			if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) {
				return d * v;
			}
		}
	}

	/**
	 * Triangular distribution in [min, max] with mode. A degenerate range is the
	 * value itself: `ageRange: [24, 24]` is a legitimate request, and without this
	 * the shape factor is 0/0 and the result was only correct by accident.
	 */
	triangular(min: number, max: number, mode: number): number {
		if (!(max > min)) return min;
		const u = this.next();
		const f = (mode - min) / (max - min);
		if (u < f) {
			return min + Math.sqrt(u * (max - min) * (mode - min));
		}
		return max - Math.sqrt((1 - u) * (max - min) * (max - mode));
	}
}
