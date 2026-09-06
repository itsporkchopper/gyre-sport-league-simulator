/**
 * Club identities.
 *
 * The generator names a club after its id; a league needs names a reader can
 * tell apart in a table. Thirty-two Gyre-flavoured clubs, assigned by index
 * (with a numeral suffix past the list), so the same seed always gives the
 * same names and the ids stay the stable keys.
 */

export interface ClubName {
	name: string;
	abbrev: string;
}

export const CLUB_NAMES: readonly ClubName[] = [
	{ name: "Harbour Gyre", abbrev: "HAR" },
	{ name: "Northgate Keep", abbrev: "NGK" },
	{ name: "Saltmarsh Wardens", abbrev: "SAL" },
	{ name: "Coping Hill", abbrev: "COP" },
	{ name: "Ironspout", abbrev: "IRN" },
	{ name: "Verge Athletic", abbrev: "VRG" },
	{ name: "Cinder Row", abbrev: "CIN" },
	{ name: "Westwindow", abbrev: "WST" },
	{ name: "Ring Road Rovers", abbrev: "RRR" },
	{ name: "Lantern Quay", abbrev: "LNQ" },
	{ name: "Millrace", abbrev: "MIL" },
	{ name: "Halo Park", abbrev: "HLO" },
	{ name: "Drum Street", abbrev: "DRM" },
	{ name: "Throat Lane", abbrev: "THR" },
	{ name: "Collar Green", abbrev: "CLG" },
	{ name: "Spin City", abbrev: "SPN" },
	{ name: "Eastspout", abbrev: "EAS" },
	{ name: "Fallow Field", abbrev: "FAL" },
	{ name: "Beacon Wharf", abbrev: "BCN" },
	{ name: "Turnstile", abbrev: "TRN" },
	{ name: "Kiln Yard", abbrev: "KLN" },
	{ name: "Anchor Bay", abbrev: "ANC" },
	{ name: "Shelf Common", abbrev: "SHF" },
	{ name: "Pivot Bridge", abbrev: "PVB" },
	{ name: "Runners Rest", abbrev: "RNR" },
	{ name: "Orbit Cross", abbrev: "ORB" },
	{ name: "Sill Market", abbrev: "SLM" },
	{ name: "Bandholder Heath", abbrev: "BND" },
	{ name: "Keepwright Town", abbrev: "KPT" },
	{ name: "Grey Coping", abbrev: "GRY" },
	{ name: "Stillshot Vale", abbrev: "STL" },
	{ name: "Sudden Turn", abbrev: "SDN" },
];

export const clubNameAt = (index: number): ClubName => {
	const base = CLUB_NAMES[index % CLUB_NAMES.length]!;
	const wrap = Math.floor(index / CLUB_NAMES.length);
	return wrap === 0 ? base : { name: `${base.name} ${wrap + 1}`, abbrev: `${base.abbrev.slice(0, 2)}${wrap + 1}` };
};
