/** Line prefix and number formatting for the play-by-play. */

import { clockPosition } from "../geometry/angles";

export const mmss = (sec: number): string => {
	const s = Math.max(0, Math.round(sec));
	return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

export const turnLabel = (turn: number): string => (turn <= 3 ? `T${turn}` : turn === 4 ? "ST" : "SO");

export const prefix = (turn: number, clock: number, heading: number, score: [number, number], showClock: boolean): string => {
	const w = showClock ? ` [W@${clockPosition(heading)}]` : "";
	return `${turnLabel(turn)} ${mmss(clock)}${w} ${String(score[0]).padStart(2)}-${String(score[1]).padEnd(2)} `;
};

export const clockWord = (heading: number): string => {
	const words = ["twelve", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven"];
	const c = clockPosition(heading);
	return words[c % 12]!;
};

export const oneDecimal = (v: number): string => v.toFixed(1);
