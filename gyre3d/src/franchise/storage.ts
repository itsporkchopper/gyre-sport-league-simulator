/**
 * Saves outgrow localStorage once full match events and career histories
 * accumulate, so the league lives in IndexedDB. The save alone was not enough
 * for the start page: naming the league the device is holding meant decoding
 * megabytes of canonical JSON before the first paint, so the save is written
 * with a small summary beside it, in the same transaction, and the start page
 * reads only that.
 */
export interface SaveMeta {
	season: number;
	/** The stage line the topbar shows, e.g. "Regular season \u00b7 MD 12". */
	phase: string;
	/** The club the human manages, or "League observer". */
	club: string;
}
const open = (): Promise<IDBDatabase> => new Promise((resolve, reject) => {
	const request = indexedDB.open("gyre-franchise", 1);
	request.onupgradeneeded = () => request.result.createObjectStore("saves");
	request.onsuccess = () => resolve(request.result);
	request.onerror = () => reject(request.error);
});
export async function readMeta(): Promise<SaveMeta | undefined> {
	const db = await open();
	return new Promise((resolve, reject) => {
		const tx = db.transaction("saves"); const r = tx.objectStore("saves").get("active-meta");
		r.onsuccess = () => resolve(r.result as SaveMeta | undefined); r.onerror = () => reject(r.error);
		tx.oncomplete = () => db.close();
	});
}
export async function readSave(): Promise<string | undefined> {
	const db = await open();
	return new Promise((resolve, reject) => {
		const tx = db.transaction("saves"); const r = tx.objectStore("saves").get("active");
		r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
		tx.oncomplete = () => db.close();
	});
}
export async function writeSave(save: string, meta?: SaveMeta): Promise<void> {
	const db = await open();
	return new Promise((resolve, reject) => {
		const tx = db.transaction("saves", "readwrite"); const store = tx.objectStore("saves");
		store.put(save, "active"); if (meta) store.put(meta, "active-meta");
		tx.oncomplete = () => { db.close(); resolve(); };
		tx.onerror = () => { db.close(); reject(tx.error); };
	});
}
