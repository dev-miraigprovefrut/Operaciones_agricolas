/**
 * Cola de sincronización offline
 * Guarda requests pendientes en IndexedDB y los envía cuando hay conexión
 */

import { sesionTablet } from './tablet.js'

const DB_NAME = 'opagricola_offline'
const DB_VERSION = 1
const STORE_QUEUE = 'sync_queue'
const STORE_CACHE = 'data_cache'

// ---- IndexedDB helpers ----

function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = (e) => {
      const db = e.target.result
      if (!db.objectStoreNames.contains(STORE_QUEUE)) {
        const store = db.createObjectStore(STORE_QUEUE, { keyPath: 'id', autoIncrement: true })
        store.createIndex('status', 'status', { unique: false })
        store.createIndex('createdAt', 'createdAt', { unique: false })
      }
      if (!db.objectStoreNames.contains(STORE_CACHE)) {
        db.createObjectStore(STORE_CACHE, { keyPath: 'key' })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function dbTransaction(storeName, mode, callback) {
  return openDB().then(db => {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode)
      const store = tx.objectStore(storeName)
      const result = callback(store)
      tx.oncomplete = () => resolve(result.result !== undefined ? result.result : undefined)
      tx.onerror = () => reject(tx.error)
    })
  })
}

// ---- Cola de sincronización ----

/**
 * Agregar un request a la cola offline
 * @param {string} url - URL del endpoint
 * @param {string} method - GET, POST, PUT, DELETE
 * @param {object} body - Datos del request
 * @param {string} tipo - Tipo de operación ('registro', 'cosecha', 'check')
 * @param {string} descripcion - Descripción legible para el usuario
 */
export async function addToQueue(url, method, body, tipo, descripcion) {
  // Modo entrenamiento: nada a la cola (si no, se subiria al salir del modo)
  if (localStorage.getItem('modo_entrenamiento') === 'true') return null
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, 'readwrite')
    const store = tx.objectStore(STORE_QUEUE)
    const item = {
      url,
      method,
      body,
      tipo,
      descripcion,
      status: 'pending',
      createdAt: new Date().toISOString(),
      retries: 0,
      usuario: localStorage.getItem('usuario_nombre') || 'desconocido',
      // tablet del tractor: se envia con la sesion de quien lo hizo
      username: localStorage.getItem('usuario_username') || null
    }
    const req = store.add(item)
    req.onsuccess = () => resolve(req.result)
    tx.onerror = () => reject(tx.error)
  })
}

/**
 * Obtener todos los items pendientes de la cola
 */
export async function getPendingItems() {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, 'readonly')
    const store = tx.objectStore(STORE_QUEUE)
    const index = store.index('status')
    const req = index.getAll('pending')
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

/**
 * Obtener conteo de items pendientes
 */
export async function getPendingCount() {
  const items = await getPendingItems()
  return items.length
}

/**
 * Marcar un item como sincronizado: se borra de inmediato, no hace falta conservarlo
 */
async function markSynced(id) {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, 'readwrite')
    const store = tx.objectStore(STORE_QUEUE)
    store.delete(id)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

/**
 * Marcar un item como fallido
 */
async function markFailed(id, error, contar = true, rechazado = false) {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, 'readwrite')
    const store = tx.objectStore(STORE_QUEUE)
    const req = store.get(id)
    req.onsuccess = () => {
      const item = req.result
      if (item) {
        if (contar) item.retries += 1     // sin red no cuenta: se reintenta hasta que haya conexion
        item.lastError = error
        // El servidor lo rechazo por su contenido (4xx: ficha ya aplicada, dato invalido...):
        // reenviarlo da siempre lo mismo. Queda aparte, con el motivo, para que el usuario lo descarte.
        item.rechazado = rechazado
        if (rechazado || item.retries >= 5) {
          item.status = 'failed'
        }
        store.put(item)
      }
      resolve()
    }
    tx.onerror = () => reject(tx.error)
  })
}

/**
 * Limpiar items fallidos definitivos (mas de 7 dias). Los sincronizados ya se borran
 * al instante en markSynced, no necesitan limpieza. Los fallidos se conservan
 * unos dias para poder diagnosticar, pero no deben acumularse para siempre.
 */
export async function cleanSyncedItems() {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, 'readwrite')
    const store = tx.objectStore(STORE_QUEUE)
    const index = store.index('status')
    const req = index.getAll('failed')
    req.onsuccess = () => {
      const items = req.result
      const hace7dias = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
      items.forEach(item => {
        if (item.createdAt && item.createdAt < hace7dias) {
          store.delete(item.id)
        }
      })
      resolve()
    }
    tx.onerror = () => reject(tx.error)
  })
}

/**
 * Obtener conteo de items fallidos definitivamente (para mostrar al usuario)
 */
export async function getFailedCount() {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, 'readonly')
    const store = tx.objectStore(STORE_QUEUE)
    const index = store.index('status')
    const req = index.getAll('failed')
    req.onsuccess = () => resolve(req.result.length)
    req.onerror = () => reject(req.error)
  })
}

/**
 * Obtener el detalle de los items fallidos (descripcion, error) para mostrarlos
 */
export async function getFailedItems() {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, 'readonly')
    const store = tx.objectStore(STORE_QUEUE)
    const index = store.index('status')
    const req = index.getAll('failed')
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

/**
 * Reintentar items fallidos: los vuelve a poner en 'pending' con retries en 0
 * para que processQueue() los tome de nuevo. Se usa cuando el usuario pide
 * reintentar manualmente (ej. ya recupero señal).
 */
export async function retryFailedItems({ incluirRechazados = false } = {}) {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, 'readwrite')
    const store = tx.objectStore(STORE_QUEUE)
    const index = store.index('status')
    const req = index.getAll('failed')
    req.onsuccess = () => {
      req.result.forEach(item => {
        // los rechazados por el servidor no se reintentan solos (volverian a fallar en ciclo)
        if (item.rechazado && !incluirRechazados) return
        item.status = 'pending'
        item.rechazado = false
        item.retries = 0
        store.put(item)
      })
      resolve(req.result.length)
    }
    tx.onerror = () => reject(tx.error)
  })
}

/**
 * Descartar un item fallido (el usuario confirma que no se debe enviar, ej. el servidor
 * lo rechazo porque la ficha ya estaba aplicada). Solo borra items en estado 'failed'.
 */
export async function discardFailedItem(id) {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, 'readwrite')
    const store = tx.objectStore(STORE_QUEUE)
    const req = store.get(id)
    req.onsuccess = () => {
      if (req.result && req.result.status === 'failed') store.delete(id)
    }
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

/**
 * Procesar la cola - enviar todos los pendientes al servidor
 * @returns {{ synced: number, failed: number }}
 */
// Una sola vuelta a la vez (la bitacora y el indicador offline la disparan al
// volver la señal): dos vueltas en paralelo mandaban todo dos veces y en desorden.
let vueltaEnCurso = null
export function processQueue() {
  if (!vueltaEnCurso) vueltaEnCurso = procesarCola().finally(() => { vueltaEnCurso = null })
  return vueltaEnCurso
}

async function procesarCola() {
  // En modo entrenamiento las escrituras no llegan al servidor (sesion.js): si se procesara la
  // cola, lo pendiente REAL se daria por subido y se perderia. Espera a salir del modo.
  if (localStorage.getItem('modo_entrenamiento') === 'true') return { synced: 0, failed: 0 }
  const pending = await getPendingItems()
  if (pending.length === 0) return { synced: 0, failed: 0 }

  let synced = 0
  let failed = 0
  // Acciones de un mismo registro (cliente_id) van en orden: si una falla, las
  // siguientes de ese registro esperan a la proxima vuelta (no gastan reintentos).
  const dependencia = (item) => {
    const url = String(item.url || '')
    const m = url.match(/\/cliente\/([^/?]+)/) || url.match(/[?&]cliente_transporte=([^&]+)/)
    if (m) return decodeURIComponent(m[1])
    const b = item.body || {}
    if (b.cliente_id || b.cliente_registro || b.cliente_transporte) return b.cliente_id || b.cliente_registro || b.cliente_transporte
    const t = url.match(/\/cosecha-transp\/(\d+)/) || url.match(/[?&]id_transporte=(\d+)/)
    if (t || b.id_transporte) return `t:${t ? t[1] : b.id_transporte}`
    const r = url.match(/\/api\/registros\/(\d+)/)
    return r ? `r:${r[1]}` : null
  }
  const bloqueados = new Set()

  for (const item of pending) {
    const dep = dependencia(item)
    if (dep && bloqueados.has(dep)) continue
    try {
      // La sesion va en la cookie (services/sesion.js agrega credentials y
      // la renueva con el HUB si vencio), asi el reintento usa la vigente.
      const options = {
        method: item.method,
        headers: { 'Content-Type': 'application/json' }
      }
      const sesion = sesionTablet(item.username)
      if (sesion) options.headers.Authorization = `Bearer ${sesion}`
      if (item.body && item.method !== 'GET') {
        options.body = JSON.stringify(item.body)
      }

      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), 10000)
      options.signal = controller.signal

      const res = await fetch(item.url, options)
      clearTimeout(timeout)

      if (res.ok) {
        await markSynced(item.id)
        synced++
      } else {
        // 4xx = el servidor rechazo el contenido (no es falta de señal): no se reintenta en
        // ciclo. 401 (sesion), 408 (tiempo) y 429 (demasiadas) si son pasajeros.
        const rechazado = res.status >= 400 && res.status < 500 && ![401, 408, 429].includes(res.status)
        let detalle = ''
        try {
          const data = await res.json()
          detalle = typeof data.detail === 'string' ? data.detail : (data.mensaje || data.message || '')
        } catch { detalle = '' }
        const msg = res.status === 401
          ? 'Sesión expirada: vuelve a iniciar sesión para reintentar'
          : (detalle ? `${detalle} (HTTP ${res.status})` : `HTTP ${res.status}`)
        // 401 (sesion) no cuenta como intento: se reintenta al volver a entrar
        await markFailed(item.id, msg, res.status !== 401, rechazado)
        failed++
        if (dep) bloqueados.add(dep)
      }
    } catch (err) {
      await markFailed(item.id, err.message, false)
      failed++
      if (dep) bloqueados.add(dep)
      // Si falla por red, no seguir intentando los demás
      if (err.name === 'AbortError' || !navigator.onLine) break
    }
  }

  // Limpiar items viejos ya sincronizados
  await cleanSyncedItems()

  return { synced, failed }
}

// ---- Cache de datos (catálogos) ----

/**
 * Guardar datos en cache local para uso offline
 */
export async function cacheData(key, data) {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_CACHE, 'readwrite')
    const store = tx.objectStore(STORE_CACHE)
    store.put({ key, data, updatedAt: new Date().toISOString() })
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

/**
 * Obtener datos del cache local
 */
export async function getCachedData(key) {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_CACHE, 'readonly')
    const store = tx.objectStore(STORE_CACHE)
    const req = store.get(key)
    req.onsuccess = () => resolve(req.result ? req.result.data : null)
    req.onerror = () => reject(req.error)
  })
}

/** fetch con tiempo limite (con señal debil el servidor puede no responder nunca) */
export async function fetchConTimeout(url, ms = 6000, opciones = {}) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), ms)
  try {
    return await fetch(url, { ...opciones, signal: controller.signal })
  } finally {
    clearTimeout(timeout)
  }
}

/**
 * Fetch con soporte offline: intenta fetch, si falla usa cache
 * Si tiene éxito, actualiza el cache
 */
export async function fetchWithOffline(url, cacheKey) {
  try {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 8000)
    const res = await fetch(url, { signal: controller.signal })
    clearTimeout(timeout)

    if (res.ok) {
      const data = await res.json()
      await cacheData(cacheKey, data)
      return { data, fromCache: false }
    }
    throw new Error(`HTTP ${res.status}`)
  } catch {
    // Intentar desde cache
    const cached = await getCachedData(cacheKey)
    if (cached) {
      return { data: cached, fromCache: true }
    }
    return { data: [], fromCache: true }
  }
}
