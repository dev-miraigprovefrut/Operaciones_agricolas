import { useState, useEffect, useMemo } from 'react'
import Swal from 'sweetalert2'
import { exito } from '../components/SwalConfig'
import { FALTAS_BPA } from '../components/ModalBpa'
import { addToQueue, fetchWithOffline } from '../services/syncQueue'
import { nuevoClienteId, ahoraLocal } from '../services/registrosLocales'
import { comprimirFoto } from '../services/cosechaLocal'

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8007'
const MAX_FOTOS = 10
const hoy = () => ahoraLocal().slice(0, 10)
const haceDias = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) }
const sinTildes = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()
const borde = '1px solid var(--color-border)'

// Los 8 puntos del checklist: [clave, texto]; en el servidor cumple_<clave> / falta_<clave>
const PUNTOS = FALTAS_BPA.map(([k, t]) => [k.replace(/^falta_/, ''), t])
const TODOS_CUMPLEN = Object.fromEntries(PUNTOS.map(([k]) => [k, true]))
const incumplimientoVacio = () => ({ uid: nuevoClienteId(), persona: null, faltas: {}, observaciones: '', fotos: [] })

const tarjeta = { background: 'var(--color-bg-white)', color: 'var(--color-text-primary)', border: borde, borderRadius: 10,
  padding: '1rem', marginBottom: '1rem', boxShadow: 'var(--shadow-sm)' }
const titulo = { margin: '0 0 0.75rem', fontSize: '1.05rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '0.5rem' }

/** Selector de una persona del personal (busca por nombre o cédula). */
function SelectorPersona({ personal, excluidas, valor, onChange }) {
  const [busqueda, setBusqueda] = useState('')
  const coincidencias = useMemo(() => {
    const q = sinTildes(busqueda).trim()
    if (q.length < 2) return []
    return personal.filter(p => !excluidas.has(p.cedula) && (sinTildes(p.nombre).includes(q) || String(p.cedula).includes(q))).slice(0, 12)
  }, [busqueda, personal, excluidas])

  if (valor) {
    return (
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
        <input className="form-control" readOnly value={`${valor.nombre} — ${valor.cedula}${valor.cargo ? ' · ' + valor.cargo : ''}`} />
        <button type="button" className="btn btn-secondary" title="Cambiar persona" onClick={() => onChange(null)}><i className='bx bx-x'></i></button>
      </div>
    )
  }
  return (
    <div style={{ position: 'relative' }}>
      <input className="form-control" autoComplete="off" value={busqueda} onChange={e => setBusqueda(e.target.value)}
        placeholder={personal.length ? 'Buscar por nombre o cédula…' : 'Cargando personal…'} />
      {coincidencias.length > 0 && (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, position: 'absolute', zIndex: 20, left: 0, right: 0,
          background: 'var(--color-bg-white)', color: 'var(--color-text-primary)', border: borde,
          borderRadius: 6, maxHeight: 240, overflowY: 'auto', boxShadow: 'var(--shadow-md)' }}>
          {coincidencias.map(p => (
            <li key={p.cedula} onClick={() => { onChange(p); setBusqueda('') }}
              style={{ padding: '0.6rem 0.75rem', cursor: 'pointer', borderBottom: borde }}>
              <strong>{p.nombre}</strong> <small style={{ color: 'var(--color-text-secondary)' }}>{p.cedula}{p.cargo ? ` · ${p.cargo}` : ''}</small>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Registrar > BPAs: checklist de Buenas Prácticas Agrícolas (funciona sin internet). */
function RegistrarBpa() {
  const [fecha, setFecha] = useState(hoy())
  const [cumple, setCumple] = useState(TODOS_CUMPLEN)
  const [observaciones, setObservaciones] = useState('')
  const [incumplimientos, setIncumplimientos] = useState([])
  const [personal, setPersonal] = useState([])
  const [guardando, setGuardando] = useState(false)

  useEffect(() => {
    fetchWithOffline(`${API_URL}/api/bpas/personal`, 'bpa_personal')
      .then(({ data }) => setPersonal(Array.isArray(data) ? data : []))
  }, [])

  const noCumplen = PUNTOS.filter(([k]) => !cumple[k])
  const cumplenN = PUNTOS.length - noCumplen.length
  const elegidas = useMemo(() => new Set(incumplimientos.map(i => i.persona?.cedula).filter(Boolean)), [incumplimientos])
  // puntos que todavía no tienen ninguna persona
  const sinPersona = noCumplen.filter(([k]) => !incumplimientos.some(i => i.faltas[k]))

  const cambiarIncumplimiento = (uid, cambios) =>
    setIncumplimientos(lista => lista.map(i => i.uid === uid ? { ...i, ...cambios } : i))

  const agregarFotos = async (uid, files) => {
    try {
      const nuevas = await Promise.all(Array.from(files || []).map(f => comprimirFoto(f)))
      setIncumplimientos(lista => lista.map(i => i.uid === uid ? { ...i, fotos: [...i.fotos, ...nuevas].slice(0, MAX_FOTOS) } : i))
    } catch {
      Swal.fire({ icon: 'error', title: 'No se pudo leer la foto' })
    }
  }

  const alternar = (k, valor) => setCumple(c => ({ ...c, [k]: valor }))

  const limpiar = () => {
    setFecha(hoy()); setCumple(TODOS_CUMPLEN); setObservaciones(''); setIncumplimientos([])
  }

  const guardar = async () => {
    if (guardando) return
    const aviso = (text) => Swal.fire({ icon: 'warning', title: 'Revise el checklist', text })
    for (const [i, inc] of incumplimientos.entries()) {
      if (!inc.persona) return aviso(`Seleccione la persona del incumplimiento ${i + 1}`)
      if (!noCumplen.some(([k]) => inc.faltas[k])) return aviso(`Marque qué puntos incumplió ${inc.persona.nombre}`)
    }
    if (sinPersona.length) return aviso(`«${sinPersona[0][1]}» no se cumple: agregue al menos una persona que lo incumplió`)
    setGuardando(true)
    const body = {
      cliente_id: nuevoClienteId(),
      fecha: fecha === hoy() ? ahoraLocal() : `${fecha}T12:00:00`,
      cumple: Object.fromEntries(PUNTOS.map(([k]) => [k, !!cumple[k]])),
      observaciones: observaciones.trim() || null,
      incumplimientos: incumplimientos.map(inc => ({
        cedula: inc.persona.cedula,
        faltas: noCumplen.filter(([k]) => inc.faltas[k]).map(([k]) => k),
        observaciones: inc.observaciones.trim() || null,
        imagenes: inc.fotos,
      })),
    }
    try {
      let res = null
      try {
        res = await fetch(`${API_URL}/api/bpas/inspeccion`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      } catch { res = null }
      if (res && res.status >= 400 && res.status < 500 && ![401, 408, 429].includes(res.status)) {
        const e = await res.json().catch(() => ({}))
        return Swal.fire({ icon: 'error', title: 'No se guardó', text: typeof e.detail === 'string' ? e.detail : 'Revise los datos' })
      }
      if (res && res.ok) {
        await exito('Checklist BPA guardado')
      } else {
        // sin señal o servidor caído: queda en el celular y se envía solo
        await addToQueue(`${API_URL}/api/bpas/inspeccion`, 'POST', body, 'bpa', `Checklist BPA ${fecha}`)
        await exito('Guardado en el celular — se enviará cuando haya señal')
      }
      limpiar()
    } finally {
      setGuardando(false)
    }
  }

  return (
    <>
      <style>{`
        .bpa-pagina { max-width: 860px; margin: 0 auto; }
        .bpa-punto { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; padding: 0.6rem 0.75rem;
          border: ${borde}; border-radius: 8px; margin-bottom: 0.5rem; }
        .bpa-punto-ok { border-left: 4px solid #28a745; }
        .bpa-punto-no { border-left: 4px solid #dc3545; background: rgba(220,53,69,0.08); }
        .bpa-punto-texto { font-weight: 600; flex: 1; min-width: 0; }
        .bpa-seg { display: flex; flex-shrink: 0; border-radius: 8px; overflow: hidden; border: ${borde}; }
        .bpa-seg button { border: none; cursor: pointer; padding: 0.55rem 0.9rem; font-weight: 600; min-height: 44px; display: flex; align-items: center; gap: 0.3rem;
          background: var(--color-bg-light); color: var(--color-text-secondary); }
        .bpa-seg button.on-ok { background: #28a745; color: #fff; }
        .bpa-seg button.on-no { background: #dc3545; color: #fff; }
        .bpa-falta { display: flex; gap: 0.5rem; align-items: center; cursor: pointer; padding: 0.55rem 0.7rem; border-radius: 6px; border: ${borde}; min-height: 44px; }
        .bpa-falta input { width: 20px; height: 20px; flex-shrink: 0; }
        .bpa-barra { display: flex; justify-content: flex-end; gap: 0.5rem; }
        @media (max-width: 600px) {
          .bpa-punto { flex-direction: column; align-items: stretch; }
          .bpa-seg { width: 100%; } .bpa-seg button { flex: 1; justify-content: center; }
          .bpa-barra { position: sticky; bottom: 0; background: var(--color-bg-white); padding: 0.6rem 0; border-top: ${borde}; z-index: 5; padding-right: 3.5rem; }
          .bpa-barra .btn { flex: 1; justify-content: center; min-height: 46px; }
        }
      `}</style>
      <div className="page-header">
        <h1><i className='bx bx-clipboard'></i> Checklist BPA</h1>
        <p className="page-subtitle">Buenas Prácticas Agrícolas — registre qué se cumplió y quién incumplió</p>
      </div>

      <div className="bpa-pagina">
        <div style={tarjeta}>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label className="form-label">Fecha</label>
            <input type="date" className="form-control" value={fecha} min={haceDias(30)} max={hoy()}
              onChange={e => setFecha(e.target.value || hoy())} style={{ maxWidth: 220 }} />
          </div>
        </div>

        <div style={tarjeta}>
          <h3 style={titulo}><i className='bx bx-list-check'></i> Puntos a verificar
            <span style={{ marginLeft: 'auto', fontSize: '0.85rem', fontWeight: 600, color: noCumplen.length ? '#dc3545' : '#28a745' }}>
              {cumplenN}/{PUNTOS.length} cumplen
            </span>
          </h3>
          {PUNTOS.map(([k, t]) => (
            <div key={k} className={`bpa-punto ${cumple[k] ? 'bpa-punto-ok' : 'bpa-punto-no'}`}>
              <span className="bpa-punto-texto">{t}</span>
              <div className="bpa-seg" role="group" aria-label={t}>
                <button type="button" className={cumple[k] ? 'on-ok' : ''} aria-pressed={!!cumple[k]} onClick={() => alternar(k, true)}>
                  <i className='bx bx-check'></i> Cumple
                </button>
                <button type="button" className={!cumple[k] ? 'on-no' : ''} aria-pressed={!cumple[k]} onClick={() => alternar(k, false)}>
                  <i className='bx bx-x'></i> No cumple
                </button>
              </div>
            </div>
          ))}
          <div className="form-group" style={{ margin: '0.75rem 0 0' }}>
            <label className="form-label">Observaciones generales</label>
            <textarea className="form-control" rows={2} value={observaciones} maxLength={2000}
              onChange={e => setObservaciones(e.target.value)} placeholder="Comentarios del checklist…" />
          </div>
        </div>

        {noCumplen.length > 0 && (
          <div style={{ ...tarjeta, borderColor: 'rgba(220,53,69,0.5)' }}>
            <h3 style={titulo}><i className='bx bx-error' style={{ color: '#dc3545' }}></i> Incumplimientos por persona</h3>
            {sinPersona.length > 0 && (
              <div style={{ marginBottom: '0.75rem', padding: '0.6rem 0.75rem', borderRadius: 8, background: 'rgba(255,193,7,0.15)', fontSize: '0.9rem' }}>
                Falta una persona para: {sinPersona.map(([, t]) => t).join(' · ')}
              </div>
            )}
            {incumplimientos.map((inc, idx) => (
              <div key={inc.uid} style={{ border: borde, borderRadius: 8, padding: '0.85rem', marginBottom: '0.85rem', background: 'var(--color-bg-light)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                  <strong>Persona {idx + 1}</strong>
                  <button type="button" className="btn btn-secondary" title="Quitar esta persona"
                    onClick={() => setIncumplimientos(l => l.filter(i => i.uid !== inc.uid))}><i className='bx bx-trash'></i></button>
                </div>
                <div className="form-group">
                  <label className="form-label">Persona (Nintanga)</label>
                  <SelectorPersona personal={personal} excluidas={elegidas} valor={inc.persona}
                    onChange={p => cambiarIncumplimiento(inc.uid, { persona: p })} />
                </div>
                <div className="form-group">
                  <label className="form-label">Puntos que incumplió</label>
                  <div style={{ display: 'grid', gap: '0.4rem' }}>
                    {noCumplen.map(([k, t]) => (
                      <label key={k} className="bpa-falta" style={{ background: inc.faltas[k] ? 'rgba(220,53,69,0.12)' : 'var(--color-bg-white)' }}>
                        <input type="checkbox" checked={!!inc.faltas[k]}
                          onChange={e => cambiarIncumplimiento(inc.uid, { faltas: { ...inc.faltas, [k]: e.target.checked } })} />
                        {t}
                      </label>
                    ))}
                  </div>
                </div>
                <div className="form-group">
                  <label className="form-label">Observación</label>
                  <textarea className="form-control" rows={2} value={inc.observaciones} maxLength={2000}
                    onChange={e => cambiarIncumplimiento(inc.uid, { observaciones: e.target.value })} placeholder="Qué se observó…" />
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Fotografías <small style={{ color: 'var(--color-text-secondary)', fontWeight: 400 }}>
                    ({inc.fotos.length}/{MAX_FOTOS}) — puede tomar o subir varias</small></label>
                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <label className="btn btn-primary" style={{ cursor: 'pointer', ...(inc.fotos.length >= MAX_FOTOS ? { opacity: 0.5, pointerEvents: 'none' } : {}) }}>
                      <i className='bx bx-camera'></i> {inc.fotos.length ? 'Otra foto' : 'Tomar foto'}
                      <input type="file" accept="image/*" capture="environment" style={{ display: 'none' }} onChange={e => { agregarFotos(inc.uid, e.target.files); e.target.value = '' }} />
                    </label>
                    <label className="btn btn-secondary" style={{ cursor: 'pointer', ...(inc.fotos.length >= MAX_FOTOS ? { opacity: 0.5, pointerEvents: 'none' } : {}) }}>
                      <i className='bx bx-upload'></i> Subir fotos
                      <input type="file" accept="image/*" multiple style={{ display: 'none' }} onChange={e => { agregarFotos(inc.uid, e.target.files); e.target.value = '' }} />
                    </label>
                  </div>
                  {inc.fotos.length > 0 && (
                    <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.6rem' }}>
                      {inc.fotos.map((src, i) => (
                        <div key={i} style={{ position: 'relative' }}>
                          <img src={src} alt="" style={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 6 }} />
                          <span onClick={() => cambiarIncumplimiento(inc.uid, { fotos: inc.fotos.filter((_, j) => j !== i) })}
                            style={{ position: 'absolute', top: -7, right: -7, background: '#dc3545', color: '#fff', borderRadius: '50%', width: 22, height: 22,
                              fontSize: '0.85rem', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>×</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
            <button type="button" className="btn btn-secondary" onClick={() => setIncumplimientos(l => [...l, incumplimientoVacio()])}>
              <i className='bx bx-plus'></i> Agregar persona
            </button>
          </div>
        )}

        <div className="bpa-barra">
          <button type="button" className="btn btn-secondary" onClick={limpiar} disabled={guardando}>
            <i className='bx bx-reset'></i> Limpiar
          </button>
          <button type="button" className="btn btn-primary" onClick={guardar} disabled={guardando}>
            <i className={`bx ${guardando ? 'bx-loader-alt bx-spin' : 'bx-save'}`}></i> Guardar checklist
          </button>
        </div>
      </div>
    </>
  )
}

export default RegistrarBpa
