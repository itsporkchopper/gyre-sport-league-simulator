/**
 * Golden fingerprints: an FNV-1a hash over the score, the stat lines and every
 * event of a result. Any change that touches the stream moves the hash, which
 * is the enforcement mechanism for "additive layers are byte-identical when
 * off". Key-sorted serialisation keeps the hash independent of object key
 * order.
 */

import type { MatchResult } from "../engine/types";

export const fnv1a = (h: number, s: string): number => {
	let x = h >>> 0;
	for (let i = 0; i < s.length; i++) {
		x ^= s.charCodeAt(i);
		x = Math.imul(x, 16777619) >>> 0;
	}
	return x;
};

export const FNV_OFFSET = 2166136261;

export const stableStringify = (v: unknown): string => {
	if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
	if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
	const o = v as Record<string, unknown>;
	const keys = Object.keys(o).sort();
	return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`).join(",")}}`;
};

export const fingerprintMatch = (r: MatchResult): string => {
	let h = FNV_OFFSET;
	h = fnv1a(h, `${r.score.home}-${r.score.away}:${r.method}:${r.durationSec.toFixed(2)}`);
	h = fnv1a(h, stableStringify(r.home));
	h = fnv1a(h, stableStringify(r.away));
	for (const p of r.players) h = fnv1a(h, stableStringify(p));
	for (const e of r.events ?? []) h = fnv1a(h, stableStringify(e));
	return h.toString(16).padStart(8, "0");
};

export const fingerprintMany = (rs: readonly MatchResult[]): string => {
	let h = FNV_OFFSET;
	for (const r of rs) h = fnv1a(h, fingerprintMatch(r));
	return h.toString(16).padStart(8, "0");
};
