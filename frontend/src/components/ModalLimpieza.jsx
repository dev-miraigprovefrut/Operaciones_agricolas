import { useState } from 'react'
import Swal from 'sweetalert2'
import { exito } from './SwalConfig'
import { addToQueue, fetchConTimeout } from '../services/syncQueue'
import { nuevoClienteId, ahoraLocal } from '../services/registrosLocales'
import { comprimirFoto } from '../services/cosechaLocal'

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8007'
const MAX_FOTOS = 10
export const PUNTOS_LIMPIEZA = [
  ['gavetas', 'Limpieza y desinfección de gavetas'],
  ['herramientas', 'Limpieza y desinfección de herramientas'],
  ['chimbuzos', 'Limpieza y desinfección de chimbuzos'],
]
const CLAVE_HOY = 'oa_limpieza_hecha'   // fecha (YYYY-MM-DD) del ultimo checklist hecho en este celular
const VACIO = { marcas: {}, observaciones: '', fotos: [] }

/** ¿Ya se hizo el checklist hoy? (celular primero: sirve sin internet; si no, pregunta al servidor) */
export async function limpiezaHechaHoy() {
  const hoy = ahoraLocal().slice(0, 10)
  if (localStorage.getItem(CLAVE_HOY) === hoy) return true
  try {
    const r = await fetchConTimeout(`${API_URL}/api/limpieza-cosecha/hoy`, 6000)
    if (r.ok && (await r.json()).hecho) { localStorage.setItem(CLAVE_HOY, hoy); return true }
  } catch { /* sin señal */ }
  return false
}

/** Checklist de limpieza y desinfección (registro aparte, antes de iniciar la cosecha del día). */
function ModalLimpieza({ open, onClose, onGuardado }) {
  const [form, setForm] = useState(VACIO)
  const [guardando, setGuardando] = useState(false)
  if (!open) return null

  const cerrar = () => { setForm(VACIO); onClose() }
  const agregarFotos = async (files) => {
    try {
      const nuevas = await Promise.all(Array.from(files || []).map(f => comprimirFoto(f)))
      setForm(f => ({ ...f, fotos: [...f.fotos, ...nuevas].slice(0, MAX_FOTOS) }))
    } catch {
      Swal.fire({ icon: 'error', title: 'No se pudo leer la foto' })
    }
  }

  const guardar = async () => {
    const todo = PUNTOS_LIMPIEZA.every(([k]) => form.marcas[k])
    if (!todo && !form.observaciones.trim()) {
      return Swal.fire({ icon: 'warning', title: 'Lo que no se limpió debe explicarse en Observaciones' })
    }
    if (guardando) return
    setGuardando(true)
    const body = { cliente_id: nuevoClienteId(), fecha: ahoraLocal(),
      ...Object.fromEntries(PUNTOS_LIMPIEZA.map(([k]) => [k, !!form.marcas[k]])),
      observaciones: form.observaciones.trim() || null, imagenes: form.fotos }
    try {
      let res = null
      try {
        res = await fetch(`${API_URL}/api/limpieza-cosecha`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      } catch { res = null }
      if (res && res.status >= 400 && res.status < 500) {
        const e = await res.json().catch(() => ({}))
        return Swal.fire({ icon: 'error', title: 'No se guardó', text: typeof e.detail === 'string' ? e.detail : 'Revise los datos' })
      }
      if (res && res.ok) await exito('Checklist de limpieza guardado')
      else {
        await addToQueue(`${API_URL}/api/limpieza-cosecha`, 'POST', body, 'limpieza', 'Checklist de limpieza')
        await exito('Guardado en el celular — se enviará cuando haya señal')
      }
      localStorage.setItem(CLAVE_HOY, ahoraLocal().slice(0, 10))
      if (onGuardado) onGuardado()   // antes de cerrar: la pantalla puede abrir la ficha nueva
      cerrar()
    } finally {
      setGuardando(false)
    }
  }

  const borde = '1px solid var(--color-border)'
  const lleno = form.fotos.length >= MAX_FOTOS ? { opacity: 0.5, pointerEvents: 'none' } : {}
  return (
    <div onClick={cerrar} style={{ position: 'fixed', inset: 0, zIndex: 1050, background: 'rgba(0,0,0,0.55)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
      <div onClick={e => e.stopPropagation()} role="dialog" aria-modal="true"
        style={{ width: '100%', maxWidth: 520, maxHeight: '92vh', display: 'flex', flexDirection: 'column',
          background: 'var(--color-bg-white)', color: 'var(--color-text-primary)', borderRadius: 10, border: borde, boxShadow: 'var(--shadow-lg)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.85rem 1rem', borderBottom: borde }}>
          <h3 style={{ margin: 0, fontSize: '1.1rem', color: 'var(--color-primary)' }}><i className='bx bx-spray-can'></i> Limpieza y desinfección</h3>
          <button className="drawer-close" onClick={cerrar} aria-label="Cerrar"><i className='bx bx-x'></i></button>
        </div>

        <div style={{ padding: '1rem', overflowY: 'auto' }}>
          <p style={{ fontSize: '0.85rem', color: 'var(--color-text-secondary)', marginTop: 0 }}>
            Antes de iniciar la cosecha: marque lo que SÍ se limpió y desinfectó.
          </p>
          <div className="form-group">
            <div style={{ display: 'grid', gap: '0.4rem' }}>
              {PUNTOS_LIMPIEZA.map(([k, t]) => (
                <label key={k} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', cursor: 'pointer', padding: '0.45rem 0.6rem',
                  borderRadius: 6, border: borde, background: form.marcas[k] ? 'rgba(40,167,69,0.14)' : undefined }}>
                  <input type="checkbox" checked={!!form.marcas[k]} onChange={e => setForm(f => ({ ...f, marcas: { ...f.marcas, [k]: e.target.checked } }))} />
                  {t}
                </label>
              ))}
            </div>
          </div>

          <div className="form-group">
            <label className="form-label">Observaciones</label>
            <textarea className="form-control" rows={2} value={form.observaciones} maxLength={2000}
              onChange={e => setForm(f => ({ ...f, observaciones: e.target.value }))} placeholder="Obligatorio si algo no se limpió" />
          </div>

          <div className="form-group">
            <label className="form-label">Fotografías <small style={{ color: 'var(--color-text-secondary)', fontWeight: 400 }}>
              ({form.fotos.length}/{MAX_FOTOS}) — puede tomar o subir varias</small></label>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <label className="btn btn-primary" style={{ cursor: 'pointer', ...lleno }}>
                <i className='bx bx-camera'></i> {form.fotos.length ? 'Otra foto' : 'Tomar foto'}
                <input type="file" accept="image/*" capture="environment" style={{ display: 'none' }} onChange={e => { agregarFotos(e.target.files); e.target.value = '' }} />
              </label>
              <label className="btn btn-secondary" style={{ cursor: 'pointer', ...lleno }}>
                <i className='bx bx-upload'></i> Subir fotos
                <input type="file" accept="image/*" multiple style={{ display: 'none' }} onChange={e => { agregarFotos(e.target.files); e.target.value = '' }} />
              </label>
            </div>
            <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', marginTop: '0.5rem' }}>
              {form.fotos.map((src, i) => (
                <div key={i} style={{ position: 'relative' }}>
                  <img src={src} alt="" style={{ width: 70, height: 70, objectFit: 'cover', borderRadius: 6 }} />
                  <span onClick={() => setForm(f => ({ ...f, fotos: f.fotos.filter((_, j) => j !== i) }))}
                    style={{ position: 'absolute', top: -6, right: -6, background: '#dc3545', color: '#fff', borderRadius: '50%', width: 18, height: 18,
                      fontSize: '0.7rem', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>×</span>
                </div>
              ))}
            </div>
          </div>
          <p style={{ fontSize: '0.8rem', color: 'var(--color-text-secondary)', margin: 0 }}>La fecha y quién lo hizo se guardan automáticamente.</p>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', padding: '0.85rem 1rem', borderTop: borde }}>
          <button className="btn btn-secondary" onClick={cerrar}>Cancelar</button>
          <button className="btn btn-primary" onClick={guardar} disabled={guardando}>
            <i className={`bx ${guardando ? 'bx-loader-alt bx-spin' : 'bx-save'}`}></i> Guardar
          </button>
        </div>
      </div>
    </div>
  )
}

export default ModalLimpieza
