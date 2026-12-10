/**
 * MODO TABLET: la app corre como APK ("Tractor Nintanga", Capacitor) en una
 * tablet fija en el tractor (reemplaza a la Raspberry).
 *
 * - La PRIMERA vez se elige el tractor del catalogo en la misma tablet (como el
 *   tractor.txt de la Raspberry); se da de baja en Catalogos > Tractoristas. Su llave (la misma de dispositivo.js) viaja en la
 *   cabecera X-Equipo; el tractor queda fijo en la bitacora.
 * - Telemetria (como telemetria.py de la Raspberry): GPS de la tablet + horas
 *   de motor. La tablet va conectada al cargador del tractor: al conectarse el
 *   cargador empieza el conteo de horas y al desconectarlo se cierra. Cada
 *   reporte se guarda en una cola local y se envia al haber internet, con su
 *   hora real. Los registros de actividades usan tambien el GPS de la tablet.
 *
 * Los plugins nativos se usan por window.Capacitor.Plugins (no hace falta
 * importarlos en la web: fuera del APK todo esto no hace nada).
 */
import { llaveDispositivo, nombreDispositivo } from './dispositivo.js'

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8007'
const CLAVE_TABLET = 'oa_tablet'
const CLAVE_COLA = 'oa_telemetria_cola'
const CLAVE_ULTIMO = 'oa_telemetria_ultimo'
const CLAVE_CONTANDO = 'oa_motor_contando'
const INTERVALO_MS = 60 * 1000
const REVISION_MS = 10 * 1000
const MAX_COLA = 20000                     // ~2 semanas de reportes por minuto

export const esApp = () => !!window.Capacitor?.isNativePlatform?.()
const plugin = nombre => window.Capacitor?.Plugins?.[nombre]

export function tabletVinculada() {
  try { return JSON.parse(localStorage.getItem(CLAVE_TABLET) || 'null') } catch { return null }
}
export const tractorFijo = () => (esApp() && tabletVinculada()?.tractor) || ''

/** Cabecera de la tablet para las llamadas al backend (solo en el APK vinculado). */
export const cabeceraEquipo = () => (esApp() && tabletVinculada() ? { 'X-Equipo': llaveDispositivo() } : {})

// Sesion de CADA tractorista que entro en la tablet (la del login con internet,
// 30 dias). Cada accion va con la de quien la hizo, aunque se envie despues
// desde la cola y otro tractorista haya entrado en medio.
const CLAVE_SESIONES = 'oa_tablet_sesiones'
const leerSesiones = () => { try { return JSON.parse(localStorage.getItem(CLAVE_SESIONES) || '{}') || {} } catch { return {} } }
export function guardarSesionTablet(username, token) {
  if (!username || !token) return
  const s = leerSesiones()
  s[username.toLowerCase()] = token
  localStorage.setItem(CLAVE_SESIONES, JSON.stringify(s))
}
export const sesionTablet = username => (esApp() && username ? leerSesiones()[username.toLowerCase()] : null) || null

/** Tractores del catalogo para elegir el de esta tablet (primera apertura). */
export async function tractoresCatalogo() {
  const res = await fetch(`${API_URL}/api/tractores`)
  if (!res.ok) throw new Error('No se pudo leer el catálogo de tractores')
  return (await res.json()).map(t => t.nombre || `${t.marca} ${t.modelo} - ${t.numeracion}`).filter(Boolean).sort()
}

/**
 * Si la tablet perdio su vinculacion guardada pero conserva su llave y en el servidor sigue
 * atada a un tractor, la recupera sola (10-dic-2026: volvia a pedir el equipo ya elegido).
 * Devuelve el tractor o null.
 */
export async function recuperarVinculacion() {
  const llave = localStorage.getItem('oa_dispositivo')   // no crear una llave nueva aqui
  if (!esApp() || !llave || navigator.onLine === false) return null
  try {
    const r = await fetch(`${API_URL}/api/tablets/yo`, { headers: { 'X-Equipo': llave } })
    if (!r.ok) return null
    const d = await r.json()
    if (!d.tractor) return null
    localStorage.setItem(CLAVE_TABLET, JSON.stringify({ tractor: d.tractor, id: d.id }))
    return d.tractor
  } catch { return null }
}

export async function vincularTablet(tractor, horometro) {
  const res = await fetch(`${API_URL}/api/tablets/registrar`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tractor, llave: llaveDispositivo(), descripcion: nombreDispositivo(), horometro })
  })
  const d = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(d.detail || 'No se pudo vincular la tablet')
  localStorage.setItem(CLAVE_TABLET, JSON.stringify({ tractor: d.tractor, id: d.id }))
  return d
}

// --------------------------------------------- horometro y ajustes (engranaje)
const CLAVE_HOROMETRO = 'oa_tablet_horometro'

/** Horometro actual del equipo (Mantenimiento). Sin señal: el ultimo que se leyo. */
export async function horometroTablet() {
  const guardado = (() => { try { return JSON.parse(localStorage.getItem(CLAVE_HOROMETRO) || 'null') } catch { return null } })()
  if (!esApp() || !tabletVinculada() || navigator.onLine === false) return guardado
  try {
    const r = await fetch(`${API_URL}/api/tablets/yo`, { headers: cabeceraEquipo() })
    if (!r.ok) return guardado
    const d = await r.json()
    if (d.horometro == null) return guardado
    const v = { horas: Number(d.horometro), fecha: new Date().toISOString() }
    localStorage.setItem(CLAVE_HOROMETRO, JSON.stringify(v))
    return v
  } catch { return guardado }
}

/**
 * Engranaje: con el codigo de ajuste cambia el equipo y/o fija el horometro.
 * Sin cambios solo valida el codigo (para abrir el panel). Lanza Error con el mensaje.
 */
export async function ajustarTablet(codigo, { tractor, horometro } = {}) {
  let res
  try {
    res = await fetch(`${API_URL}/api/tablets/ajustar`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...cabeceraEquipo() },
      body: JSON.stringify({ codigo, tractor: tractor || null, horometro: horometro ?? null })
    })
  } catch { throw new Error('Sin conexión: los ajustes necesitan internet') }
  const d = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(typeof d.detail === 'string' ? d.detail : 'Código de 4 a 8 dígitos')
  if (d.tractor) localStorage.setItem(CLAVE_TABLET, JSON.stringify({ tractor: d.tractor, id: d.id }))
  if (tractor) localStorage.removeItem(CLAVE_HOROMETRO)      // el horometro guardado era del equipo anterior
  if (horometro != null && !d.horometro_error) {
    localStorage.setItem(CLAVE_HOROMETRO, JSON.stringify({ horas: Number(horometro), fecha: new Date().toISOString() }))
  }
  return d
}

// ------------------------------------------------------------- telemetria
const leerCola = () => { try { return JSON.parse(localStorage.getItem(CLAVE_COLA) || '[]') } catch { return [] } }
const guardarCola = c => localStorage.setItem(CLAVE_COLA, JSON.stringify(c.slice(-MAX_COLA)))
const ahoraLocal = () => {
  const d = new Date()
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19)
}

// GPS de la TABLET: se sigue la posicion todo el tiempo y se guarda la ultima
// (la usan la telemetria y los registros de actividades).
let ultimaPos = null
// Sin Servicios de Google Play el plugin falla (y Android muestra un aviso cada vez):
// tras el primer fallo se usa SOLO el GPS del navegador (WebView), que no los necesita.
let usarNavegador = localStorage.getItem('oa_gps_navegador') === '1'
const guardarPos = p => { if (p?.coords) ultimaPos = { lat: p.coords.latitude, lon: p.coords.longitude, t: Date.now() } }
const pasarANavegador = () => { usarNavegador = true; localStorage.setItem('oa_gps_navegador', '1') }

function seguirConNavegador() {
  navigator.geolocation?.watchPosition(guardarPos, () => {}, { enableHighAccuracy: true, maximumAge: 10000 })
}

async function seguirGps() {
  const geo = plugin('Geolocation')
  if (usarNavegador || !geo) return seguirConNavegador()
  try {
    await geo.watchPosition({ enableHighAccuracy: true, timeout: 30000, maximumAge: 10000 }, (p, err) => {
      if (err) { pasarANavegador(); seguirConNavegador(); return }
      guardarPos(p)
    })
  } catch { pasarANavegador(); seguirConNavegador() }
}

const navegadorUnaVez = ms => new Promise(ok => navigator.geolocation
  ? navigator.geolocation.getCurrentPosition(ok, () => ok(null), { enableHighAccuracy: true, timeout: ms, maximumAge: 60000 })
  : ok(null))

/** Ultima ubicacion; si no hay una reciente se intenta como mucho `ms` (no frena al usuario). */
async function posicion(ms = 15000) {
  if (ultimaPos && Date.now() - ultimaPos.t < 2 * INTERVALO_MS) return ultimaPos
  const geo = plugin('Geolocation')
  if (!usarNavegador && geo) {
    try {
      guardarPos(await geo.getCurrentPosition({ enableHighAccuracy: true, timeout: ms, maximumAge: 60000 }))
      return ultimaPos
    } catch { pasarANavegador() }
  }
  guardarPos(await navegadorUnaVez(ms))
  return ultimaPos
}

/** Ubicacion de la tablet "lat,lon" para los registros (null si no es el APK o no hay GPS).
 * Iniciar / pausar / finalizar no esperan al GPS: usan la ultima posicion (o 3 s como mucho). */
export async function ubicacionTablet() {
  if (!esApp() || !tabletVinculada()) return null
  const p = ultimaPos || await posicion(3000)
  return p ? `${p.lat.toFixed(6)},${p.lon.toFixed(6)}` : null
}

async function motorEncendido() {
  try {
    const b = await plugin('Device')?.getBatteryInfo()
    return !!b?.isCharging
  } catch { return false }
}

/** Guarda en la cola las horas desde la ultima muestra (como maximo 2 intervalos:
 * si la app estuvo cerrada no se inventan horas). */
async function registrarHoras(ahora) {
  const ultimo = Number(localStorage.getItem(CLAVE_ULTIMO) || ahora)
  localStorage.setItem(CLAVE_ULTIMO, String(ahora))
  const horas = Math.min(Math.max(ahora - ultimo, 0), 2 * INTERVALO_MS) / 3600000
  if (horas <= 0) return
  const pos = await posicion()
  const cola = leerCola()
  cola.push({ horas_delta: Number(horas.toFixed(5)), lat: pos?.lat ?? null, lon: pos?.lon ?? null,
    fecha: ahoraLocal(), operador: localStorage.getItem('usuario_nombre') || null })
  guardarCola(cola)
}

/**
 * Horas de motor: al CONECTAR el cargador empieza el conteo (desde ese
 * momento, no antes); mientras siga cargando se registra cada minuto; al
 * DESCONECTARLO se registra el tramo final. Se revisa cada 10 s y al instante
 * con el evento de carga del navegador.
 */
let revisando = false
async function revisarCarga() {
  if (revisando) return
  revisando = true
  try {
    const ahora = Date.now()
    const cargando = await motorEncendido()
    const contando = localStorage.getItem(CLAVE_CONTANDO) === '1'
    if (cargando && !contando) {                       // se conecto: arranca el conteo
      localStorage.setItem(CLAVE_CONTANDO, '1')
      localStorage.setItem(CLAVE_ULTIMO, String(ahora))
    } else if (cargando && ahora - Number(localStorage.getItem(CLAVE_ULTIMO) || ahora) >= INTERVALO_MS) {
      await registrarHoras(ahora)
    } else if (!cargando && contando) {                // se desconecto: cierra el tramo
      await registrarHoras(ahora)
      localStorage.removeItem(CLAVE_CONTANDO)
    }
    // Sin cargador (motor apagado / tablet sin cable) NO se envia nada: ni horas ni ubicacion
    // (decision del usuario 16-nov-2026: ubicacion y horometro solo con el cargador conectado).
  } finally { revisando = false }
}

let enviando = false
async function enviarCola() {
  if (enviando || !navigator.onLine) return
  enviando = true
  try {
    let cola = leerCola()
    while (cola.length) {
      const r = cola[0]
      let res
      try {
        res = await fetch(`${API_URL}/api/telemetria`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', ...cabeceraEquipo() },
          body: JSON.stringify(r)
        })
      } catch { break }                                 // sin red: se reintenta despues
      if (res.status === 401) {                         // tablet dada de baja
        localStorage.removeItem(CLAVE_TABLET)
        // Dada de baja en Catalogos: vuelve a elegir tractor (si no, sigue mostrando el viejo
        // y los tractoristas entran como si fuera su telefono)
        window.location.href = '/vincular-tablet'
        break
      }
      if (!res.ok && res.status < 500) console.warn('telemetria descartada', res.status)
      if (!res.ok && res.status >= 500) break           // Mantenimiento caido: reintentar
      cola = leerCola().slice(1)
      guardarCola(cola)
    }
  } finally { enviando = false }
}

let iniciada = false
/** En el APK vinculado: pantalla siempre encendida, permiso de GPS y telemetria cada minuto. */
export async function iniciarModoTablet() {
  if (iniciada || !esApp() || !tabletVinculada()) return
  iniciada = true
  // Con señal se confirma al abrir que la tablet sigue vinculada (pudo darse de baja en Catalogos)
  if (navigator.onLine) {
    fetch(`${API_URL}/api/tablets/yo`, { headers: cabeceraEquipo() }).then(r => {
      if (r.status === 401 || r.status === 403 || r.status === 404) {
        localStorage.removeItem(CLAVE_TABLET)
        window.location.href = '/vincular-tablet'
      }
    }).catch(() => { /* sin red: sigue con el tractor guardado */ })
  }
  try { await plugin('KeepAwake')?.keepAwake() } catch { /* sin plugin */ }
  if (!usarNavegador) {
    try { await plugin('Geolocation')?.requestPermissions() } catch { pasarANavegador() }
  }
  seguirGps()
  // Al abrir la app no se cuentan horas de cuando estuvo cerrada
  localStorage.removeItem(CLAVE_CONTANDO)
  revisarCarga()
  setInterval(revisarCarga, REVISION_MS)
  try {                                                // aviso inmediato al conectar/desconectar
    const bateria = await navigator.getBattery?.()
    bateria?.addEventListener('chargingchange', revisarCarga)
  } catch { /* el WebView no lo soporta: queda la revision cada 10 s */ }
  setInterval(enviarCola, INTERVALO_MS)
  window.addEventListener('online', enviarCola)
  enviarCola()
}

/** Para la pantalla de estado: reportes pendientes de enviar. */
export const telemetriaPendiente = () => leerCola().length

// ------------------------------------------------------------ actualizacion
/** Version de ESTE APK (la pone publicar.ps1 al compilar; 0 = compilado a mano / web). */
export const VERSION_APP = Number(import.meta.env.VITE_APK_VERSION_CODE || 0)
export const VERSION_APP_NOMBRE = import.meta.env.VITE_APK_VERSION_NAME || 'desarrollo'

/** Si hay un APK mas nuevo publicado devuelve {version_name, notas, url}; si no, null. */
export async function revisarActualizacion() {
  if (!esApp() || !navigator.onLine) return null
  try {
    const r = await fetch(`${API_URL}/api/app-tablet/version`)
    if (!r.ok) return null
    const v = await r.json()
    return Number(v.version_code) > VERSION_APP ? v : null
  } catch { return null }
}
