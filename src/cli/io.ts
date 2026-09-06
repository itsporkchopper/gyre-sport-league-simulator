/**
 * Save files on disk.
 *
 * Writes are atomic (tmp then rename) so a torn write never destroys the
 * previous good save; every mutating verb first copies the file aside as an
 * undo sidecar, and `undo` swaps the two, so a second undo is a redo. The
 * only wall-clock anywhere near the league is the OS's mtime on the file.
 */

import { copyFileSync, existsSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";

export const undoPath = (file: string): string => `${file}.undo.json`;

export const readSave = (file: string): string => {
	if (!existsSync(file)) throw new SaveFileError(`No save at ${file}. Create one: gm new ${file} --seed <seed> --team t01`, 3);
	return readFileSync(file, "utf8");
};

export const writeAtomic = (file: string, text: string): void => {
	const tmp = `${file}.tmp`;
	writeFileSync(tmp, text);
	renameSync(tmp, file);
};

export const snapshotUndo = (file: string): void => {
	if (!existsSync(file)) return;
	const tmp = `${undoPath(file)}.tmp`;
	copyFileSync(file, tmp);
	renameSync(tmp, undoPath(file));
};

/** Swap the save and its undo sidecar. Returns false when there is nothing to undo. */
export const swapUndo = (file: string): boolean => {
	const undo = undoPath(file);
	if (!existsSync(undo)) return false;
	const hold = `${file}.swap`;
	renameSync(file, hold);
	renameSync(undo, file);
	renameSync(hold, undo);
	return true;
};

export const fileInfo = (file: string): { bytes: number; mtimeMs: number } | undefined => {
	if (!existsSync(file)) return undefined;
	const st = statSync(file);
	return { bytes: st.size, mtimeMs: st.mtimeMs };
};

export class SaveFileError extends Error {
	constructor(
		message: string,
		readonly exitCode: number,
	) {
		super(message);
		this.name = "SaveFileError";
	}
}
