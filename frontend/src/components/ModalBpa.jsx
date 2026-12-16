import { useState, useEffect, useMemo } from 'react'
import Swal from 'sweetalert2'
import { exito } from './SwalConfig'
import { addToQueue, fetchWithOffline } from '../services/syncQueue'
import { nuevoClienteId, ahoraLocal } from '../services/registrosLocales'
import { comprimirFoto } from '../services/cosechaLocal'

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8007'

// Mismo orden y textos que el backend (routers/bpas.py)
export const FALTAS_BPA = [
  ['falta_alimentos_lote', 'Alimentos dentro del lote'],
  ['falta_cofia', 'Uso de cofia'],
  ['falta_accesorios', 'Uso de accesorios personales'],
  ['falta_guantes_herramientas', 'Estado de guantes y herramientas'],
  ['falta_higiene', 'Higiene personal'],
  ['falta_gavetas', 'Limpieza y desinfección de gavetas'],
  ['falta_herramientas_limpieza', 'Limpieza y desinfección de herramientas'],
  ['falta_chimbuzos', 'Limpieza y desinfección de chimbuzos'],
]
const MAX_FOTOS = 10
const VACIO = { persona: null, faltas: {}, observaciones: '', fotos: [] }
const sinTildes = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()

/** Ventana para reportar una falta BPA del personal de Nintanga (funciona sin internet). */
function ModalBpa({ open, onClose, onGuardado }) {
  const [personal, setPersonal] = useState([])
  const [busqueda, setBusqueda] = useState('')
  const [form, setForm] = useState(VACIO)
  const [guardando, setGuardando] = useState(false)

  useEffect(() => {
    if (!open || personal.length) return
    fetchWithOffline(`${API_URL}/api/bpas/personal`, 'bpa_personal')
      .then(({ data }) => setPersonal(Array.isArray(data) ? data : []))
  }, [open])  // eslint-disable-line react-hooks/exhaustive-deps

  const coincidencias = useMemo(() => {
    const q = sinTildes(busqueda).trim()
    if (q.length < 2) return []
    return personal.filter(p => sinTildes(p.nombre).includes(q) || String(p.cedula).includes(q)).slice(0, 12)
  }, [busqueda, personal])

  if (!open) return null

  const cerrar = () => { setForm(VACIO); setBusqueda(''); onClose() }

  const agregarFotos = async (files) => {
    try {
      const nuevas = await Promise.all(Array.from(files || []).map(f => comprimirFoto(f)))
      setForm(f => ({ ...f, fotos: [...f.fotos, ...nuevas].slice(0, MAX_FOTOS) }))
    } catch {
      Swal.fire({ icon: 'error', title: 'No se pudo leer la foto' })
    }
  }

  const guardar = async () => {
    if (!form.persona) return Swal.fire({ icon: 'warning', title: 'Seleccione a la persona' })
    if (!FALTAS_BPA.some(([k]) => form.faltas[k])) return Swal.fire({ icon: 'warning', title: 'Seleccione al menos un incumplimiento' })
    if (guardando) return
    setGuardando(true)
    const body = {
      cliente_id: nuevoClienteId(), fecha: ahoraLocal(), cedula: form.persona.cedula,
      ...Object.fromEntries(FALTAS_BPA.map(([k]) => [k, !!form.faltas[k]])),
      observaciones: form.observaciones.trim() || null, imagenes: form.fotos,
    }
    try {
      let res = null
      try {
        res = await fetch(`${API_URL}/api/bpas`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      } catch { res = null }
      if (res && res.status >= 400 && res.status < 500) {
        const e = await res.json().catch(() => ({}))
        return Swal.fire({ icon: 'error', title: 'No se guardó', text: typeof e.detail === 'string' ? e.detail : 'Revise los datos' })
      }
      if (res && res.ok) {
        await exito('Incumplimiento BPA guardado')
      } else {
        // sin señal o servidor caído: queda en el celular y se envía solo
        await addToQueue(`${API_URL}/api/bpas`, 'POST', body, 'bpa', `BPA ${form.persona.nombre}`)
        await exito('Guardado en el celular — se enviará cuando haya señal')
      }
      cerrar()
      if (onGuardado) onGuardado()
    } finally {
      setGuardando(false)
    }
  }

  const borde = '1px solid var(--color-border)'
  return (
    <div onClick={cerrar} style={{ position: 'fixed', inset: 0, zIndex: 1050, background: 'rgba(0,0,0,0.55)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
      <div onClick={e => e.stopPropagation()} role="dialog" aria-modal="true"
        style={{ width: '100%', maxWidth: 520, maxHeight: '92vh', display: 'flex', flexDirection: 'column',
          background: 'var(--color-bg-white)', color: 'var(--color-text-primary)', borderRadius: 10, border: borde,
          boxShadow: 'var(--shadow-lg)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.9rem 1.1rem',
          background: '#dc3545', color: '#fff', borderRadius: '10px 10px 0 0' }}>
          <h3 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 700, color: '#fff', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <i className='bx bx-error' style={{ fontSize: '1.5rem' }}></i> Alerta BPA
          </h3>
          <button onClick={cerrar} aria-label="Cerrar" style={{ background: 'rgba(255,255,255,0.2)', border: 'none', color: '#fff',
            width: 34, height: 34, borderRadius: '50%', cursor: 'pointer', fontSize: '1.3rem', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <i className='bx bx-x'></i>
          </button>
        </div>

        <div style={{ padding: '1rem', overflowY: 'auto' }}>
          <div className="form-group" style={{ position: 'relative' }}>
            <label className="form-label">Persona (Nintanga)</label>
            {form.persona ? (
              <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                <input className="form-control" readOnly value={`${form.persona.nombre} — ${form.persona.cedula}${form.persona.cargo ? ' · ' + form.persona.cargo : ''}`} />
                <button className="btn btn-secondary" onClick={() => setForm(f => ({ ...f, persona: null }))}><i className='bx bx-x'></i></button>
              </div>
            ) : (
              <>
                <input className="form-control" autoComplete="off" autoFocus value={busqueda} onChange={e => setBusqueda(e.target.value)}
                  placeholder={personal.length ? 'Buscar por nombre o cédula…' : 'Cargando personal…'} />
                {coincidencias.length > 0 && (
                  <ul style={{ listStyle: 'none', margin: 0, padding: 0, position: 'absolute', zIndex: 20, left: 0, right: 0,
                    background: 'var(--color-bg-white)', color: 'var(--color-text-primary)', border: borde,
                    borderRadius: 6, maxHeight: 240, overflowY: 'auto', boxShadow: 'var(--shadow-md)' }}>
                    {coincidencias.map(p => (
                      <li key={p.cedula} onClick={() => { setForm(f => ({ ...f, persona: p })); setBusqueda('') }}
                        onMouseEnter={e => { e.currentTarget.style.background = 'var(--color-bg-light)' }}
                        onMouseLeave={e => { e.currentTarget.style.background = '' }}
                        style={{ padding: '0.5rem 0.75rem', cursor: 'pointer', borderBottom: borde }}>
                        <strong>{p.nombre}</strong> <small style={{ color: 'var(--color-text-secondary)' }}>{p.cedula}{p.cargo ? ` · ${p.cargo}` : ''}</small>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>

          <div className="form-group">
            <label className="form-label">Incumplimiento detectado</label>
            <div style={{ display: 'grid', gap: '0.4rem' }}>
              {FALTAS_BPA.map(([k, t]) => (
                <label key={k} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', cursor: 'pointer', padding: '0.45rem 0.6rem',
                  borderRadius: 6, border: borde, background: form.faltas[k] ? 'rgba(220,53,69,0.12)' : undefined }}>
                  <input type="checkbox" checked={!!form.faltas[k]} onChange={e => setForm(f => ({ ...f, faltas: { ...f.faltas, [k]: e.target.checked } }))} />
                  {t}
                </label>
              ))}
            </div>
          </div>

          <div className="form-group">
            <label className="form-label">Observaciones</label>
            <textarea className="form-control" rows={2} value={form.observaciones} maxLength={2000}
              onChange={e => setForm(f => ({ ...f, observaciones: e.target.value }))} placeholder="Qué se observó…" />
          </div>

          <div className="form-group">
            <label className="form-label">Fotografías <small style={{ color: 'var(--color-text-secondary)', fontWeight: 400 }}>
              ({form.fotos.length}/{MAX_FOTOS}) — puede tomar o subir varias</small></label>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <label className="btn btn-primary" style={{ cursor: 'pointer', ...(form.fotos.length >= MAX_FOTOS ? { opacity: 0.5, pointerEvents: 'none' } : {}) }}>
                <i className='bx bx-camera'></i> {form.fotos.length ? 'Otra foto' : 'Tomar foto'}
                <input type="file" accept="image/*" capture="environment" style={{ display: 'none' }} onChange={e => { agregarFotos(e.target.files); e.target.value = '' }} />
              </label>
              <label className="btn btn-secondary" style={{ cursor: 'pointer', ...(form.fotos.length >= MAX_FOTOS ? { opacity: 0.5, pointerEvents: 'none' } : {}) }}>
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

export default ModalBpa
