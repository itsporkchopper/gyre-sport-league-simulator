/** Small pure statistics helpers for the harness and probes. */

export const mean = (xs: readonly number[]): number => (xs.length === 0 ? 0 : xs.reduce((s, x) => s + x, 0) / xs.length);

export const sd = (xs: readonly number[]): number => {
	if (xs.length < 2) return 0;
	const m = mean(xs);
	return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
};

/** Paired t statistic of a vector of differences. */
export const pairedT = (diffs: readonly number[]): number => {
	if (diffs.length < 2) return 0;
	const s = sd(diffs);
	if (s === 0) return mean(diffs) === 0 ? 0 : Number.POSITIVE_INFINITY;
	return mean(diffs) / (s / Math.sqrt(diffs.length));
};

export const pearson = (xs: readonly number[], ys: readonly number[]): number => {
	const n = Math.min(xs.length, ys.length);
	if (n < 2) return 0;
	const mx = mean(xs.slice(0, n));
	const my = mean(ys.slice(0, n));
	let sxy = 0;
	let sxx = 0;
	let syy = 0;
	for (let i = 0; i < n; i++) {
		const dx = xs[i]! - mx;
		const dy = ys[i]! - my;
		sxy += dx * dy;
		sxx += dx * dx;
		syy += dy * dy;
	}
	return sxx === 0 || syy === 0 ? 0 : sxy / Math.sqrt(sxx * syy);
};

export const ratio = (num: number, den: number): number | null => (den > 0 ? num / den : null);
