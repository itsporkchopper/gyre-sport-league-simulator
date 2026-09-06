/** Saves outgrow localStorage once full match events and career histories accumulate. */
const open = (): Promise<IDBDatabase> => new Promise((resolve, reject) => {
	const request = indexedDB.open("gyre-franchise", 1);
	request.onupgradeneeded = () => request.result.createObjectStore("saves");
	request.onsuccess = () => resolve(request.result);
	request.onerror = () => reject(request.error);
});
export async function readSave(): Promise<string | undefined> {
	const db = await open();
	return new Promise((resolve, reject) => {
		const tx = db.transaction("saves"); const r = tx.objectStore("saves").get("active");
		r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
		tx.oncomplete = () => db.close();
	});
}
export async function writeSave(save: string): Promise<void> {
	const db = await open();
	return new Promise((resolve, reject) => {
		const tx = db.transaction("saves", "readwrite"); tx.objectStore("saves").put(save, "active");
		tx.oncomplete = () => { db.close(); resolve(); };
		tx.onerror = () => { db.close(); reject(tx.error); };
	});
}
