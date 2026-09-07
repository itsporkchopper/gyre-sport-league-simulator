/** Presentation choices never enter the deterministic match request or league save. */
export const ARENAS = [
	{ id: "foundry", name: "The Foundry" },
	{ id: "cosmic-island", name: "Cosmic Island" },
	{ id: "times-square", name: "Times Square" },
] as const;
export type ArenaId = typeof ARENAS[number]["id"];
export const normalizeArena = (value: unknown): ArenaId => ARENAS.find(arena => arena.id === value)?.id ?? "foundry";
export const arenaName = (value: unknown) => ARENAS.find(arena => arena.id === normalizeArena(value))!.name;
export function readArenaPreference(): ArenaId {
	try { return normalizeArena(localStorage.getItem("gyre-arena")); } catch { return "foundry"; }
}
export function saveArenaPreference(arena: ArenaId) {
	try { localStorage.setItem("gyre-arena", normalizeArena(arena)); } catch { /* Current session still uses the selection. */ }
}
