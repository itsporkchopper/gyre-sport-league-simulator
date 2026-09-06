/**
 * The only file outside `src/index.ts` that names a concrete engine.
 *
 * The frozen-seam rule says consumers are handed a `MatchEngine`; the CLI is
 * where a name on the command line becomes that object.
 */

import { gyreEngine } from "../engine/engine";
import { quickEngine } from "../engine/quick";
import type { MatchEngine } from "../engine/types";

export const ENGINE_FLAGS = ["positional", "quick"] as const;
export type EngineFlag = (typeof ENGINE_FLAGS)[number];

export const resolveEngine = (flag: string): MatchEngine => {
	switch (flag) {
		case "positional":
		case gyreEngine.name:
			return gyreEngine;
		case "quick":
		case quickEngine.name:
			return quickEngine;
		default:
			throw new Error(`Unknown engine "${flag}"; use ${ENGINE_FLAGS.join(" or ")}`);
	}
};

export const engineFlagOfName = (name: string): EngineFlag | undefined => (name === gyreEngine.name ? "positional" : name === quickEngine.name ? "quick" : undefined);
