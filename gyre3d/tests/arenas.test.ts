import { afterEach, describe, expect, it, vi } from "vitest";
import { readArenaPreference, saveArenaPreference, arenaName } from "../src/arenas/catalog";
import * as T from "three";
import { disposeObject } from "../src/render/dispose";

afterEach(() => vi.unstubAllGlobals());
describe("arena presentation preference", () => {
	it("keeps older browsers and unknown saved arenas on the Foundry", () => {
		vi.stubGlobal("localStorage", { getItem: () => null });
		expect(readArenaPreference()).toBe("foundry");
		vi.stubGlobal("localStorage", { getItem: () => "removed-map" });
		expect(readArenaPreference()).toBe("foundry");
	});
	it.each(["cosmic-island", "times-square"] as const)("restores %s for the next broadcast", arena => {
		const data = new Map<string, string>();
		vi.stubGlobal("localStorage", { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value) });
		saveArenaPreference(arena);
		expect(readArenaPreference()).toBe(arena);
		expect(arenaName(readArenaPreference())).toBe(arena === "cosmic-island" ? "Cosmic Island" : "Times Square");
		saveArenaPreference("foundry");
		expect(readArenaPreference()).toBe("foundry");
	});
	it("allows matches when browser preference storage is unavailable", () => {
		vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } });
		expect(readArenaPreference()).toBe("foundry");
		expect(() => saveArenaPreference("cosmic-island")).not.toThrow();
	});
});

it("releases instance buffers when replacing an arena on a live renderer", () => {
	const root = new T.Group();
	const geometry = new T.BoxGeometry(), material = new T.MeshStandardMaterial();
	const panels = new T.InstancedMesh(geometry, material, 128);
	root.add(panels, new T.Mesh(geometry, material));
	const released: string[] = [];
	panels.addEventListener("dispose", () => released.push("instances"));
	geometry.addEventListener("dispose", () => released.push("geometry"));
	material.addEventListener("dispose", () => released.push("material"));
	disposeObject(root);
	for (const resource of ["instances", "geometry", "material"]) expect(released.filter(value => value === resource)).toHaveLength(1);
});
