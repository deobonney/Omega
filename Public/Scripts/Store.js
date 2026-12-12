const DbName = "Beyond";
const DbVersion = 1;

let dbPromise = null;

function Open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DbName, DbVersion);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "id" }).createIndex("updatedAt", "updatedAt");
      if (!db.objectStoreNames.contains("conversations")) db.createObjectStore("conversations", { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return dbPromise;
}

function Done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Storage transaction aborted"));
  });
}

function Result(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function ListConversations() {
  const db = await Open();
  const items = await Result(db.transaction("meta").objectStore("meta").getAll());
  return items.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function GetConversation(id) {
  const db = await Open();
  return Result(db.transaction("conversations").objectStore("conversations").get(id));
}

export async function SaveConversation(conversation) {
  const db = await Open();
  const tx = db.transaction(["meta", "conversations"], "readwrite");
  const record = JSON.parse(JSON.stringify(conversation, (key, value) => (key.startsWith("_") ? undefined : value)));
  tx.objectStore("conversations").put(record);
  tx.objectStore("meta").put({ id: conversation.id, title: conversation.title, createdAt: conversation.createdAt, updatedAt: conversation.updatedAt });
  return Done(tx);
}

export async function DeleteConversation(id) {
  const db = await Open();
  const tx = db.transaction(["meta", "conversations"], "readwrite");
  tx.objectStore("conversations").delete(id);
  tx.objectStore("meta").delete(id);
  return Done(tx);
}

export async function ClearConversations() {
  const db = await Open();
  const tx = db.transaction(["meta", "conversations"], "readwrite");
  tx.objectStore("conversations").clear();
  tx.objectStore("meta").clear();
  return Done(tx);
}

export function GetSetting(key, fallback) {
  try {
    const value = localStorage.getItem("beyond." + key);
    return value === null ? fallback : JSON.parse(value);
  } catch {
    return fallback;
  }
}

export function SetSetting(key, value) {
  try {
    localStorage.setItem("beyond." + key, JSON.stringify(value));
  } catch {}
}
