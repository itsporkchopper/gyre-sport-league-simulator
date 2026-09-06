/** The batch demo printed only finished matches; this runner publishes play as time elapses. */
import { emitKeypressEvents } from "node:readline";
import { createRealtimeMatch } from "../engine/realtime";
import { SIM_HZ } from "../engine/positional/constants";
import type { RealtimeMatchFrame } from "../engine/realtime";
import type { MatchEvent } from "../engine/events";
import { renderPlayByPlay } from "../pbp/render";
import { renderBoxScore, renderMatchSummary } from "../pbp/summary";
import { Rng } from "../rng/Rng";
import { labels } from "../rng/labels";
import { generateTeam } from "../team/generate";
import { buildRequest } from "./request";
import { orUsage, parseFlags, UsageError } from "../cli/args";

const USAGE = "demo:live [--seed s] [--speed x] [--turn-seconds s] [--highlights] [--json]";
const opts = orUsage(USAGE, () => {
	const a = parseFlags(process.argv.slice(2), { strings: ["seed"], numbers: ["speed", "turn-seconds"], booleans: ["highlights", "json"] });
	const positive = (name: string, fallback: number): number => {
		const value = a.num(name, fallback);
		if (value <= 0) throw new UsageError(`--${name} must be a finite positive number, got ${value}`);
		return value;
	};
	return { seed: a.str("seed", "gyre"), speed: positive("speed", 1), turnSeconds: positive("turn-seconds", 900), highlights: a.bool("highlights"), json: a.bool("json") };
});
const { seed, speed, turnSeconds, json } = opts;
const rng = new Rng(seed);
const home = generateTeam(rng.fork(labels.genTeam("home")), { id: "home", name: "Harbour Gyre", abbrev: "HAR" });
const away = generateTeam(rng.fork(labels.genTeam("away")), { id: "away", name: "Northgate Keep", abbrev: "NOR" });
const matchId = `demo:${seed}`;
const request = buildRequest(matchId, home, away, { ruleset: { turnSeconds } });
const match = createRealtimeMatch(request, rng.fork(labels.match(matchId)));
const names = new Map([...home.players, ...away.players].map((p) => [p.id, p.name]));
const nameOf = (id: string): string => names.get(id) ?? id;
const teamName = (side: "home" | "away"): string => side === "home" ? home.name : away.name;
const events: MatchEvent[] = [];
let printed = 0;
let paused = false;
let timer: ReturnType<typeof setInterval> | undefined;
let closed = false;

const close = (): void => {
	if (closed) return;
	closed = true;
	if (timer) clearInterval(timer);
	process.off("SIGINT", close);
	process.off("SIGTERM", close);
	process.stdin.off("keypress", keypress);
	if (process.stdin.isTTY) {
		process.stdin.setRawMode(false);
		process.stdin.pause();
	}
	if (!json && process.stderr.isTTY) process.stderr.write("\r\x1b[2K");
};

const publish = (frame: RealtimeMatchFrame): void => {
	paused = frame.paused;
	if (json) console.log(JSON.stringify(frame));
	else {
		if (frame.events.length) {
			if (process.stderr.isTTY) process.stderr.write("\r\x1b[2K");
			events.push(...frame.events);
			const lines = renderPlayByPlay(events, { homeName: home.name, awayName: away.name, nameOf, mode: opts.highlights ? "highlights" : "full" });
			for (const line of lines.slice(printed)) console.log(line);
			printed = lines.length;
		}
		if (process.stderr.isTTY) {
			const s = frame.snapshot;
			process.stderr.write(`\r\x1b[2K${paused ? "PAUSED" : "LIVE"} ${frame.speed}x | Turn ${s.turn} | ${frame.timeSec.toFixed(1)}s | ${s.score.home}-${s.score.away}`);
		}
	}
	if (frame.result) {
		close();
		if (!json) console.log([...renderMatchSummary(frame.result, teamName), "", ...renderBoxScore(frame.result, nameOf, teamName)].join("\n"));
	}
};

const keypress = (text: string, key: { ctrl?: boolean; name?: string }): void => {
	if (text === "q" || (key.ctrl && key.name === "c")) return close();
	const now = performance.now();
	if (text === " ") publish(paused ? match.resume(now) : match.pause(now));
	else if (["1", "2", "4", "8"].includes(text)) publish(match.setSpeed(Number(text), now));
};

process.on("SIGINT", close);
process.on("SIGTERM", close);
if (process.stdin.isTTY) {
	emitKeypressEvents(process.stdin);
	process.stdin.setRawMode(true);
	process.stdin.resume();
	process.stdin.on("keypress", keypress);
}
if (!json) console.log(`${home.name} vs ${away.name} | ${speed}x\nSpace: pause/resume | 1/2/4/8: speed | q: quit`);
publish(match.setSpeed(speed, performance.now()));
if (!closed) timer = setInterval(() => {
	try {
		publish(match.update(performance.now()));
	} catch (error) {
		close();
		console.error(error);
		process.exitCode = 1;
	}
}, 1000 / SIM_HZ);
