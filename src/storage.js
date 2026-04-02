/**
 * IndexedDB — shopping items, reminders, conversation snippets.
 */

const DB_NAME = 'DailyGuardianDB'
const DB_VERSION = 1

/**
 * @returns {Promise<IDBDatabase>}
 */
function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB failed'))
    req.onsuccess = () => resolve(req.result)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('shopping')) {
        db.createObjectStore('shopping', { keyPath: 'id', autoIncrement: true }).createIndex('createdAt', 'createdAt')
      }
      if (!db.objectStoreNames.contains('reminders')) {
        db.createObjectStore('reminders', { keyPath: 'id', autoIncrement: true }).createIndex('dueAt', 'dueAt')
      }
      if (!db.objectStoreNames.contains('conversations')) {
        db.createObjectStore('conversations', { keyPath: 'id', autoIncrement: true }).createIndex('createdAt', 'createdAt')
      }
    }
  })
}

/** @param {{ text: string, done?: boolean }} item */
export async function addShoppingItem(item) {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('shopping', 'readwrite')
    const req = tx.objectStore('shopping').add({
      text: item.text.trim(),
      done: !!item.done,
      createdAt: Date.now(),
    })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
    tx.oncomplete = () => db.close()
  })
}

export async function getShoppingItems() {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('shopping', 'readonly')
    const req = tx.objectStore('shopping').getAll()
    req.onsuccess = () => resolve(req.result || [])
    req.onerror = () => reject(req.error)
    tx.oncomplete = () => db.close()
  })
}

/** @param {number} id @param {boolean} done */
export async function setShoppingDone(id, done) {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('shopping', 'readwrite')
    const store = tx.objectStore('shopping')
    const g = store.get(id)
    g.onsuccess = () => {
      const v = g.result
      if (!v) {
        reject(new Error('missing'))
        return
      }
      v.done = done
      const p = store.put(v)
      p.onerror = () => reject(p.error)
    }
    g.onerror = () => reject(g.error)
    tx.oncomplete = () => {
      db.close()
      resolve()
    }
  })
}

export async function clearPurchasedShopping() {
  const db = await openDb()
  const items = await new Promise((resolve, reject) => {
    const tx = db.transaction('shopping', 'readonly')
    const req = tx.objectStore('shopping').getAll()
    req.onsuccess = () => resolve(req.result || [])
    req.onerror = () => reject(req.error)
  })
  await new Promise((resolve, reject) => {
    const tx = db.transaction('shopping', 'readwrite')
    const store = tx.objectStore('shopping')
    for (const it of items) {
      if (it.done) store.delete(it.id)
    }
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
  db.close()
}

/** @param {{ text: string, dueAt: number }} r */
export async function addReminder(r) {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('reminders', 'readwrite')
    const req = tx.objectStore('reminders').add({
      text: r.text.trim(),
      dueAt: r.dueAt,
      fired: false,
      createdAt: Date.now(),
    })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
    tx.oncomplete = () => db.close()
  })
}

export async function getReminders() {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('reminders', 'readonly')
    const req = tx.objectStore('reminders').getAll()
    req.onsuccess = () => resolve(req.result || [])
    req.onerror = () => reject(req.error)
    tx.oncomplete = () => db.close()
  })
}

export async function deleteReminder(id) {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('reminders', 'readwrite')
    const req = tx.objectStore('reminders').delete(id)
    req.onsuccess = () => resolve()
    req.onerror = () => reject(req.error)
    tx.oncomplete = () => db.close()
  })
}

/** @param {number} id */
export async function markReminderFired(id) {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('reminders', 'readwrite')
    const store = tx.objectStore('reminders')
    const g = store.get(id)
    g.onsuccess = () => {
      const v = g.result
      if (v) {
        v.fired = true
        store.put(v)
      }
    }
    g.onerror = () => reject(g.error)
    tx.oncomplete = () => {
      db.close()
      resolve()
    }
  })
}

/** @param {{ query: string, response: string }} row */
export async function addConversation(row) {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('conversations', 'readwrite')
    const req = tx.objectStore('conversations').add({
      query: row.query.slice(0, 2000),
      response: row.response.slice(0, 8000),
      createdAt: Date.now(),
    })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
    tx.oncomplete = () => db.close()
  })
}
