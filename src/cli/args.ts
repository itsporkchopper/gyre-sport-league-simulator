/**
 * Flag parsing for every CLI.
 *
 * Three entry points each hand-rolled their own `--flag value` scan, one of
 * which silently took the next flag as a value. One parser over
 * `node:util`'s `parseArgs`, accepting `--k v` and `--k=v`, with typed
 * accessors that raise a usage error instead of returning NaN.
 */

import { parseArgs } from "node:util";

export class UsageError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "UsageError";
	}
}

export interface FlagSpec {
	strings?: readonly string[];
	numbers?: readonly string[];
	booleans?: readonly string[];
	/** String flags that may repeat. */
	multiple?: readonly string[];
}

export class ParsedArgs {
	constructor(
		readonly positionals: readonly string[],
		private readonly values: Record<string, string | boolean | string[] | undefined>,
	) {}

	has(name: string): boolean {
		return this.values[name] !== undefined;
	}

	str(name: string): string | undefined;
	str(name: string, fallback: string): string;
	str(name: string, fallback?: string): string | undefined {
		const v = this.values[name];
		if (v === undefined) return fallback;
		if (typeof v !== "string") throw new UsageError(`--${name} expects a value`);
		return v;
	}

	num(name: string): number | undefined;
	num(name: string, fallback: number): number;
	num(name: string, fallback?: number): number | undefined {
		const v = this.values[name];
		if (v === undefined) return fallback;
		const n = Number(v);
		if (typeof v !== "string" || !Number.isFinite(n)) throw new UsageError(`--${name} expects a number, got ${JSON.stringify(v)}`);
		return n;
	}

	bool(name: string): boolean {
		return this.values[name] === true;
	}

	list(name: string): string[] {
		const v = this.values[name];
		if (v === undefined) return [];
		if (Array.isArray(v)) return v.flatMap((x) => x.split(","));
		if (typeof v === "string") return v.split(",");
		return [];
	}
}

export const parseFlags = (argv: readonly string[], spec: FlagSpec): ParsedArgs => {
	const options: Record<string, { type: "string" | "boolean"; multiple?: boolean }> = {};
	for (const s of spec.strings ?? []) options[s] = { type: "string" };
	for (const s of spec.numbers ?? []) options[s] = { type: "string" };
	for (const s of spec.booleans ?? []) options[s] = { type: "boolean" };
	for (const s of spec.multiple ?? []) options[s] = { type: "string", multiple: true };
	try {
		const { values, positionals } = parseArgs({ args: [...argv], options, allowPositionals: true, strict: true });
		return new ParsedArgs(positionals, values as Record<string, string | boolean | string[] | undefined>);
	} catch (e) {
		throw new UsageError(e instanceof Error ? e.message : String(e));
	}
};
