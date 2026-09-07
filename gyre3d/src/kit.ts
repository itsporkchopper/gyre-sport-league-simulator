/**
 * Club colors, and the two kits every club owns.
 *
 * The floor used to be dressed by side, not by club: one salmon shirt for whoever
 * was home and one pale blue for whoever was away, in every fixture of every
 * season. Thirty-two clubs looked like two, a league table's badge color agreed
 * with nothing on the pitch, and a highlight of last week's game was indistinguishable
 * from tonight's because the shirts carried no identity at all.
 *
 * A club now has one primary color, and two kits derived from it: the home shirt is
 * that color, and the away shirt is that color washed nearly to chalk. That is the
 * real-world convention, and it is the one that survives any pairing: a fixture is
 * always a dark shirt against a pale one, so no draw of the schedule can put two
 * clubs on the floor in shirts a viewer cannot tell apart. The hue carries which
 * club; the lightness carries which side, and it is enforced here rather than
 * trusted to whoever types the hex -- see `darkenTo`/`lightenTo`.
 */
import { CLUB_NAMES } from "../../src/league/names";

/** Whatever the caller has of a club: a match request's team, a franchise row, an id. */
export interface ClubRef { teamId?: string; id?: string; name?: string; abbrev?: string }

export interface Kit {
	/** Shirt, sleeves and the panels the number is printed on. */
	jersey: number;
	shorts: number;
	/** The armband, and anything that has to read as this club against its own shirt. */
	trim: number;
	/** The printed shirt number, as a CSS color: light on the home shirt, dark on the away one. */
	ink: string;
	/** The floating number over the athlete and the chrome accent, against the dark bowl. */
	label: string;
	/** The club's own color as CSS, for badges and charts away from the pitch. */
	swatch: string;
	/** Stable per-club index, so per-athlete variety (complexion, hair) differs club to club. */
	seed: number;
}

/**
 * One primary and one shade per club, in `CLUB_NAMES` order.
 *
 * Thirty-two clubs cannot hold thirty-two distinguishable hues, and no real league
 * pretends otherwise -- what a viewer separates is hue family plus value. The pairs
 * below spread across roughly a dozen families; the fixture-level guarantee comes
 * from the home/away lightness split, not from these being unique.
 */
const CLUB_COLORS: readonly (readonly [primary: number, shade: number])[] = [
	[0x1f5f86, 0x0e2b3d], // Harbour Gyre -- harbour blue
	[0x8f2f3a, 0x2a1114], // Northgate Keep -- keep red
	[0x3f6b4a, 0x18291d], // Saltmarsh Wardens -- marsh green
	[0x7a5a2e, 0x2b2013], // Coping Hill -- ochre
	[0x4a5560, 0x1b2126], // Ironspout -- iron
	[0x2f7a63, 0x123028], // Verge Athletic -- verdigris
	[0x8a3a1e, 0x2e1409], // Cinder Row -- cinder
	[0x5a4a86, 0x211b33], // Westwindow -- violet
	[0x2c5aa0, 0x11224a], // Ring Road Rovers -- royal
	[0xa8791f, 0x33240a], // Lantern Quay -- lantern gold
	[0x2e6f7a, 0x0f272c], // Millrace -- millpond
	[0x6f2f6a, 0x27122a], // Halo Park -- plum
	[0x94402b, 0x2f1410], // Drum Street -- brick
	[0x3d5d34, 0x16220f], // Throat Lane -- olive
	[0x2f6b3c, 0x102816], // Collar Green -- bottle green
	[0x1f6d8c, 0x0c2733], // Spin City -- cyan
	[0x7d5327, 0x2b1c0d], // Eastspout -- bronze
	[0x6d6a2e, 0x26260f], // Fallow Field -- khaki
	[0xa4451f, 0x33150a], // Beacon Wharf -- beacon orange
	[0x4a4f86, 0x1a1c33], // Turnstile -- indigo
	[0x8f5a20, 0x2e1c0a], // Kiln Yard -- kiln amber
	[0x24567c, 0x0d1f2e], // Anchor Bay -- navy
	[0x3a6560, 0x142523], // Shelf Common -- slate green
	[0x6b3a5c, 0x261421], // Pivot Bridge -- mulberry
	[0x2f7150, 0x0f2a1d], // Runners Rest -- emerald
	[0x4636a0, 0x181239], // Orbit Cross -- deep violet
	[0x8c4f6b, 0x2c1622], // Sill Market -- rose
	[0x6a5b8a, 0x241f33], // Bandholder Heath -- heather
	[0x1f6a5c, 0x0b2620], // Keepwright Town -- deep teal
	[0x5c6470, 0x20262e], // Grey Coping -- slate
	[0x2b6392, 0x0f2437], // Stillshot Vale -- steel blue
	[0xa03448, 0x30101a], // Sudden Turn -- crimson
];

/** Where a shirt is allowed to sit, as luma. The gap between them is the guarantee. */
const HOME_MAX_TONE = 0.34, AWAY_MIN_TONE = 0.66;
/** The away shirt is not white: it keeps enough of the club in it to name the club. */
const AWAY_WASH = 0.70;
const CHALK = 0xf1efe6;

const channels = (color: number) => [color >> 16 & 255, color >> 8 & 255, color & 255] as const;
const pack = (r: number, g: number, b: number) =>
	(Math.round(Math.min(255, Math.max(0, r))) << 16) | (Math.round(Math.min(255, Math.max(0, g))) << 8) | Math.round(Math.min(255, Math.max(0, b)));
/** Rec. 709 weights on the sRGB values themselves: a perceptual ranking, not a photometric one. */
const tone = (color: number) => { const [r, g, b] = channels(color); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; };
const mix = (a: number, b: number, t: number) => {
	const [ar, ag, ab] = channels(a), [br, bg, bb] = channels(b);
	return pack(ar + (br - ar) * t, ag + (bg - ag) * t, ab + (bb - ab) * t);
};
/** Scaling all three channels darkens without turning the hue, and hits the target exactly. */
const darkenTo = (color: number, target: number) => {
	const now = tone(color);
	if (now <= target) return color;
	const [r, g, b] = channels(color), k = target / now;
	return pack(r * k, g * k, b * k);
};
/** Luma is linear in the mix, so the amount of chalk needed to reach a target is closed-form. */
const lightenTo = (color: number, target: number) => {
	const now = tone(color);
	return now >= target ? color : mix(color, CHALK, Math.min(1, (target - now) / Math.max(1e-6, tone(CHALK) - now)));
};
const css = (color: number) => `#${color.toString(16).padStart(6, "0")}`;

const BY_NAME = new Map(CLUB_NAMES.map((club, i) => [club.name.toLowerCase(), i] as const));
const BY_ABBREV = new Map(CLUB_NAMES.map((club, i) => [club.abbrev.toLowerCase(), i] as const));

/**
 * Which club this is, as an index into the color table.
 *
 * The league numbers its clubs `t01..tNN` in `CLUB_NAMES` order, but the standalone
 * broadcast names its two sides outright and the Player Lab has only a side; every
 * caller has to land on the same club color or the badge and the shirt disagree.
 * Name first because it is the identity every caller carries, then abbrev (the
 * standalone match shortens Northgate Keep differently), then the league's id, and
 * finally a hash so a club invented outside the table still gets a stable color.
 */
export const clubIndex = (team: ClubRef): number => {
	const byName = team.name ? BY_NAME.get(team.name.toLowerCase()) : undefined;
	if (byName !== undefined) return byName;
	const byAbbrev = team.abbrev ? BY_ABBREV.get(team.abbrev.toLowerCase()) : undefined;
	if (byAbbrev !== undefined) return byAbbrev;
	const id = team.teamId ?? team.id ?? team.name ?? "";
	const numbered = /^t(\d+)$/.exec(id);
	if (numbered) return (Number(numbered[1]) - 1) % CLUB_COLORS.length;
	let hash = 0;
	for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) % 0x7fffffff;
	return hash % CLUB_COLORS.length;
};

/** The club's own color, for a badge, a chart bar or a scoreboard rule. */
export const clubColor = (team: ClubRef): string => css(CLUB_COLORS[clubIndex(team)]![0]);

export function kitFor(team: ClubRef, side: "home" | "away"): Kit {
	const seed = clubIndex(team);
	const [primary, shade] = CLUB_COLORS[seed]!;
	if (side === "home") {
		const jersey = darkenTo(primary, HOME_MAX_TONE);
		return {
			jersey, shorts: mix(shade, jersey, 0.25), trim: mix(primary, CHALK, 0.62),
			ink: css(mix(CHALK, primary, 0.06)), label: css(mix(primary, CHALK, 0.5)),
			swatch: css(primary), seed,
		};
	}
	const jersey = lightenTo(mix(primary, CHALK, AWAY_WASH), AWAY_MIN_TONE);
	return {
		// Dark shorts under a pale shirt: the club's own shade, so the away kit is still the club's.
		jersey, shorts: darkenTo(shade, HOME_MAX_TONE), trim: darkenTo(primary, HOME_MAX_TONE),
		ink: css(darkenTo(primary, 0.16)), label: css(jersey),
		swatch: css(primary), seed,
	};
}
