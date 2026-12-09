import { useState, useEffect, useMemo } from 'react'
import Swal from 'sweetalert2'
import { exito } from '../components/SwalConfig'
import { addToQueue, fetchWithOffline, fetchConTimeout } from '../services/syncQueue'
import { nuevoClienteId, ahoraLocal } from '../services/registrosLocales'
import { comprimirFoto } from '../services/cosechaLocal'

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8007'

// Mismo orden y textos que el backend (routers/bpas.py)
const FALTAS = [
  ['falta_alimentos_lote', 'Alimentos dentro del lote'],
  ['falta_cofia', 'Uso de cofia'],
  ['falta_accesorios', 'Uso de accesorios personales'],
  ['falta_guantes_herramientas', 'Estado de guantes y herramientas'],
  ['falta_higiene', 'Higiene personal'],
]
const VACIO = { persona: null, faltas: {}, observaciones: '', fotos: [] }
const hoy = () => ahoraLocal().slice(0, 10)
const haceDias = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10) }
const sinTildes = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()

/** BPAs: reporte de faltas del personal de Nintanga (funciona sin internet). */
function Bpas() {
  const [personal, setPersonal] = useState([])
  const [busqueda, setBusqueda] = useState('')
  const [form, setForm] = useState(VACIO)
  const [guardando, setGuardando] = useState(false)
  const [reportes, setReportes] = useState([])
  const [desde, setDesde] = useState(haceDias(30))
  const [hasta, setHasta] = useState(hoy())
  const [cargando, setCargando] = useState(false)
  const [fotoGrande, setFotoGrande] = useState(null)
  const [abierto, setAbierto] = useState(false)
  const cerrar = () => { setAbierto(false); setForm(VACIO); setBusqueda('') }

  useEffect(() => {
    fetchWithOffline(`${API_URL}/api/bpas/personal`, 'bpa_personal')
      .then(({ data }) => setPersonal(Array.isArray(data) ? data : []))
  }, [])

  const cargarReportes = async () => {
    setCargando(true)
    try {
      const r = await fetchConTimeout(`${API_URL}/api/bpas?desde=${desde}&hasta=${hasta}`, 15000)
      if (r.ok) setReportes(await r.json())
    } catch { /* sin señal: se queda la lista anterior */ } finally { setCargando(false) }
  }
  useEffect(() => { cargarReportes() }, [desde, hasta])  // eslint-disable-line react-hooks/exhaustive-deps

  const coincidencias = useMemo(() => {
    const q = sinTildes(busqueda).trim()
    if (q.length < 2) return []
    return personal.filter(p => sinTildes(p.nombre).includes(q) || String(p.cedula).includes(q)).slice(0, 12)
  }, [busqueda, personal])

  const agregarFotos = async (files) => {
    try {
      const nuevas = await Promise.all(Array.from(files || []).map(f => comprimirFoto(f)))
      setForm(f => ({ ...f, fotos: [...f.fotos, ...nuevas].slice(0, 6) }))
    } catch {
      Swal.fire({ icon: 'error', title: 'No se pudo leer la foto' })
    }
  }

  const guardar = async () => {
    if (!form.persona) return Swal.fire({ icon: 'warning', title: 'Seleccione a la persona' })
    if (!FALTAS.some(([k]) => form.faltas[k])) return Swal.fire({ icon: 'warning', title: 'Seleccione al menos una falta' })
    if (guardando) return
    setGuardando(true)
    const body = {
      cliente_id: nuevoClienteId(), fecha: ahoraLocal(), cedula: form.persona.cedula,
      ...Object.fromEntries(FALTAS.map(([k]) => [k, !!form.faltas[k]])),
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
        await exito('Reporte BPA guardado')
        cargarReportes()
      } else {
        // sin señal o servidor caído: queda en el celular y se envía solo
        await addToQueue(`${API_URL}/api/bpas`, 'POST', body, 'bpa', `BPA ${form.persona.nombre}`)
        await exito('Guardado en el celular — se enviará cuando haya señal')
      }
      cerrar()
    } finally {
      setGuardando(false)
    }
  }

  const anular = async (r) => {
    const ok = await Swal.fire({ icon: 'question', title: 'Anular reporte', text: `${r.nombre || r.cedula} — ${r.faltas.join(', ')}`,
      showCancelButton: true, confirmButtonText: 'Anular', cancelButtonText: 'Cancelar' })
    if (!ok.isConfirmed) return
    const res = await fetch(`${API_URL}/api/bpas/${r.id}`, { method: 'DELETE' }).catch(() => null)
    if (res && res.ok) cargarReportes()
    else Swal.fire({ icon: 'error', title: 'No se pudo anular', text: res?.status === 403 ? 'Requiere permiso de Reportes de seguridad' : 'Sin conexión' })
  }

  return (
    <>
      <div className="page-header" style={{ display: 'grid', gridTemplateColumns: '1fr auto', alignItems: 'center' }}>
        <div>
          <h1><i className='bx bx-clipboard'></i> BPAs</h1>
          <p className="page-subtitle">Buenas Prácticas Agrícolas — irregularidades del personal</p>
        </div>
        <button className="btn btn-primary" onClick={() => setAbierto(true)}>
          <i className='bx bx-plus'></i> Nuevo reporte
        </button>
      </div>

      <div className={`drawer-overlay ${abierto ? 'active' : ''}`} onClick={cerrar}></div>
      <div className={`drawer ${abierto ? 'open' : ''}`}>
        <div className="drawer-header">
          <div className="drawer-header-top">
            <h2><i className='bx bx-clipboard'></i> Nuevo reporte BPA</h2>
            <button className="drawer-close" onClick={cerrar}><i className='bx bx-x'></i></button>
          </div>
        </div>
        <div className="drawer-content">
        <div className="drawer-section">
        <div className="form-group" style={{ position: 'relative' }}>
          <label className="form-label">Persona (Nintanga)</label>
          {form.persona ? (
            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
              <input className="form-control" readOnly value={`${form.persona.nombre} — ${form.persona.cedula}${form.persona.cargo ? ' · ' + form.persona.cargo : ''}`} />
              <button className="btn btn-secondary" onClick={() => setForm(f => ({ ...f, persona: null }))}><i className='bx bx-x'></i></button>
            </div>
          ) : (
            <>
              <input className="form-control" autoComplete="off" value={busqueda} onChange={e => setBusqueda(e.target.value)}
                placeholder={personal.length ? 'Buscar por nombre o cédula…' : 'Cargando personal…'} />
              {coincidencias.length > 0 && (
                <ul style={{ listStyle: 'none', margin: 0, padding: 0, position: 'absolute', zIndex: 20, left: 0, right: 0,
                  background: 'var(--color-bg-white)', color: 'var(--color-text-primary)', border: '1px solid var(--color-border)',
                  borderRadius: 6, maxHeight: 260, overflowY: 'auto', boxShadow: 'var(--shadow-md)' }}>
                  {coincidencias.map(p => (
                    <li key={p.cedula} onClick={() => { setForm(f => ({ ...f, persona: p })); setBusqueda('') }}
                      onMouseEnter={e => { e.currentTarget.style.background = 'var(--color-bg-light)' }}
                      onMouseLeave={e => { e.currentTarget.style.background = '' }}
                      style={{ padding: '0.5rem 0.75rem', cursor: 'pointer', borderBottom: '1px solid var(--color-border)' }}>
                      <strong>{p.nombre}</strong> <small style={{ color: 'var(--color-text-secondary)' }}>{p.cedula}{p.cargo ? ` · ${p.cargo}` : ''}</small>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>

        <div className="form-group">
          <label className="form-label">Falta(s) encontrada(s)</label>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '0.4rem' }}>
            {FALTAS.map(([k, t]) => (
              <label key={k} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', cursor: 'pointer', padding: '0.45rem 0.6rem',
                borderRadius: 6, border: '1px solid var(--color-border)', background: form.faltas[k] ? 'rgba(220,53,69,0.12)' : undefined }}>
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
          <label className="form-label">Fotografía</label>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <label className="btn btn-primary" style={{ cursor: 'pointer' }}>
              <i className='bx bx-camera'></i> Tomar foto
              <input type="file" accept="image/*" capture="environment" style={{ display: 'none' }} onChange={e => { agregarFotos(e.target.files); e.target.value = '' }} />
            </label>
            <label className="btn btn-secondary" style={{ cursor: 'pointer' }}>
              <i className='bx bx-upload'></i> Subir foto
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

        <p style={{ fontSize: '0.8rem', color: 'var(--color-text-secondary)', margin: 0 }}>La fecha y quién reporta se guardan automáticamente.</p>
        </div>
        </div>
        <div className="drawer-footer">
          <button className="btn btn-secondary" onClick={cerrar}>Cancelar</button>
          <button className="btn btn-primary" onClick={guardar} disabled={guardando}>
            <i className={`bx ${guardando ? 'bx-loader-alt bx-spin' : 'bx-save'}`}></i> Guardar reporte
          </button>
        </div>
      </div>

      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'end', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
        <div><label className="form-label">Desde</label><input type="date" className="form-control" value={desde} onChange={e => setDesde(e.target.value)} /></div>
        <div><label className="form-label">Hasta</label><input type="date" className="form-control" value={hasta} onChange={e => setHasta(e.target.value)} /></div>
        <button className="btn btn-secondary" onClick={cargarReportes} disabled={cargando}>
          <i className={`bx bx-refresh ${cargando ? 'bx-spin' : ''}`}></i> Actualizar
        </button>
      </div>

      <div className="tabla-container">
        <table className="tabla">
          <thead>
            <tr><th>Fecha</th><th>Persona</th><th>Faltas</th><th>Observaciones</th><th>Fotos</th><th>Reportó</th><th></th></tr>
          </thead>
          <tbody>
            {reportes.length === 0 && <tr><td colSpan={7} style={{ textAlign: 'center', opacity: 0.7 }}>{cargando ? 'Cargando…' : 'Sin reportes en estas fechas'}</td></tr>}
            {reportes.map(r => (
              <tr key={r.id}>
                <td>{String(r.fecha || '').replace('T', ' ').slice(0, 16)}</td>
                <td>{r.nombre || '—'}<br /><small style={{ opacity: 0.7 }}>{r.cedula}</small></td>
                <td>{r.faltas.join(', ')}</td>
                <td>{r.observaciones}</td>
                <td>
                  <div style={{ display: 'flex', gap: 4 }}>
                    {r.fotos.map((u, i) => (
                      <img key={i} src={`${API_URL}${u}`} alt="" onClick={() => setFotoGrande(`${API_URL}${u}`)}
                        style={{ width: 40, height: 40, objectFit: 'cover', borderRadius: 4, cursor: 'pointer' }} />
                    ))}
                  </div>
                </td>
                <td>{r.creado_por}</td>
                <td><button className="btn btn-secondary" title="Anular" onClick={() => anular(r)}><i className='bx bx-trash'></i></button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {fotoGrande && (
        <div onClick={() => setFotoGrande(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.85)', zIndex: 1000,
          display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <img src={fotoGrande} alt="" style={{ maxWidth: '95vw', maxHeight: '90vh', borderRadius: 8 }} />
        </div>
      )}
    </>
  )
}

export default Bpas
