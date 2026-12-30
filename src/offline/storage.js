const DB_NAME = "ccc-offline";
let opening = null;

function openDb() {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("Offline storage is not available"));
  if (!opening) {
    opening = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("data");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Offline storage is blocked"));
    }).catch((error) => {
      opening = null;
      throw error;
    });
  }
  return opening;
}

export async function readData(key, fallback = null) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("data", "readonly");
    const request = tx.objectStore("data").get(key);
    request.onsuccess = () => resolve(request.result === undefined ? fallback : request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function writeData(key, value) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("data", "readwrite");
    tx.objectStore("data").put(value, key);
    tx.oncomplete = () => resolve(value);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Could not save offline data"));
  });
}

export async function updateData(key, fallback, change) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("data", "readwrite");
    const store = tx.objectStore("data");
    const request = store.get(key);
    let result;
    let failure;
    request.onsuccess = () => {
      try {
        result = change(request.result === undefined ? fallback : request.result);
        store.put(result, key);
      } catch (error) {
        failure = error;
        tx.abort();
      }
    };
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(failure || tx.error);
    tx.onabort = () => reject(failure || tx.error || new Error("Could not save offline data"));
  });
}

export async function removeData(predicate) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("data", "readwrite");
    const store = tx.objectStore("data");
    const request = store.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      if (predicate(String(cursor.key))) cursor.delete();
      cursor.continue();
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function listData(predicate = () => true) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("data", "readonly");
    const request = tx.objectStore("data").openCursor();
    const items = [];
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const key = String(cursor.key);
      if (predicate(key)) items.push({ key, value: cursor.value });
      cursor.continue();
    };
    request.onerror = () => reject(request.error);
    tx.oncomplete = () => resolve(items);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Could not read offline data"));
  });
}

// Read and write several keys in one IndexedDB transaction.
export async function updateMany(defaults, change) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("data", "readwrite");
    const store = tx.objectStore("data");
    const keys = Object.keys(defaults);
    const values = {};
    let loaded = 0;
    let result;
    let failure;
    for (const key of keys) {
      const request = store.get(key);
      request.onsuccess = () => {
        values[key] = request.result === undefined ? defaults[key] : request.result;
        loaded += 1;
        if (loaded !== keys.length) return;
        try {
          result = change(values);
          for (const [changedKey, value] of Object.entries(result || {})) store.put(value, changedKey);
        } catch (error) {
          failure = error;
          tx.abort();
        }
      };
    }
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(failure || tx.error);
    tx.onabort = () => reject(failure || tx.error || new Error("Could not save offline data"));
  });
}
