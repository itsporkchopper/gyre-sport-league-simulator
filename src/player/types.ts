import type { Anthro, RawRatings } from "../attributes/keys";
import type { ArchetypeId } from "./archetypes";

/** A persisted player: raw ratings plus anthropometrics. The engine never sees this shape. */
export interface Player {
	id: string;
	name: string;
	age: number;
	anthro: Anthro;
	raw: RawRatings;
	/** Generation-only label; the depth chart derives roles from fit, not from this. */
	archetype: ArchetypeId;
}
