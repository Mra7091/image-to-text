/* IndexedDB storage for extracted-text notes (stays on this device). */

const DB_NAME = "image-to-text";
const DB_VERSION = 1;
const STORE = "notes";

let dbPromise = null;

function openDb() {
  if (!("indexedDB" in window)) {
    return Promise.reject(new Error("IndexedDB is not available in this browser"));
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const store = db.createObjectStore(STORE, { keyPath: "id", autoIncrement: true });
          store.createIndex("createdAt", "createdAt", { unique: false });
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      request.onerror = () => reject(request.error || new Error("Could not open the notes database"));
      request.onblocked = () => reject(new Error("The notes database is blocked by another tab"));
    }).catch((error) => {
      dbPromise = null;
      throw error;
    });
  }
  return dbPromise;
}

function sortNewestFirst(notes) {
  return notes.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0) || (b.id || 0) - (a.id || 0));
}

function transactionDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("Notes transaction failed"));
    tx.onabort = () => reject(tx.error || new Error("Notes transaction aborted"));
  });
}

export async function getAllNotes() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const request = tx.objectStore(STORE).getAll();
    request.onsuccess = () => resolve(sortNewestFirst(request.result || []));
    request.onerror = () => reject(request.error);
  });
}

export async function getNote(id) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const request = tx.objectStore(STORE).get(id);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error);
  });
}

export async function addNote(text) {
  const value = String(text || "");
  if (!value.trim()) return null;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const note = { text: value, createdAt: Date.now() };
    const request = tx.objectStore(STORE).add(note);
    let id = null;
    request.onsuccess = () => {
      id = request.result;
    };
    tx.oncomplete = () => resolve({ ...note, id });
    tx.onerror = () => reject(tx.error || new Error("Could not save the note"));
    tx.onabort = () => reject(tx.error || new Error("Saving the note was aborted"));
  });
}

export async function updateNote(id, text) {
  const value = String(text || "");
  if (!value.trim()) return null;
  const db = await openDb();
  const existing = await getNote(id);
  if (!existing) return null;
  const updated = { ...existing, text: value, updatedAt: Date.now() };
  const tx = db.transaction(STORE, "readwrite");
  tx.objectStore(STORE).put(updated);
  await transactionDone(tx);
  return updated;
}

export async function deleteNote(id) {
  const db = await openDb();
  const tx = db.transaction(STORE, "readwrite");
  tx.objectStore(STORE).delete(id);
  await transactionDone(tx);
}

export async function clearNotes() {
  const db = await openDb();
  const tx = db.transaction(STORE, "readwrite");
  tx.objectStore(STORE).clear();
  await transactionDone(tx);
}

/** Keep only the newest `limit` notes; 0 removes every note. Returns how many were removed. */
export async function trimNotes(limit) {
  const max = Math.max(0, Math.floor(Number(limit) || 0));
  const notes = await getAllNotes();
  const excess = notes.slice(max);
  if (!excess.length) return 0;
  const db = await openDb();
  const tx = db.transaction(STORE, "readwrite");
  const store = tx.objectStore(STORE);
  for (const note of excess) store.delete(note.id);
  await transactionDone(tx);
  return excess.length;
}

/** Rough storage usage for diagnostics (returns null when unsupported). */
export async function storageEstimate() {
  try {
    if (navigator.storage && navigator.storage.estimate) return await navigator.storage.estimate();
  } catch {
    /* ignore */
  }
  return null;
}
