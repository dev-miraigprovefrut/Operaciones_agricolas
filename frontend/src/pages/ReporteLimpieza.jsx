import { useState, useEffect, useMemo } from 'react'
import Swal from 'sweetalert2'
import ExcelJS from 'exceljs'
import { fetchConTimeout } from '../services/syncQueue'
import { ahoraLocal } from '../services/registrosLocales'
import { PUNTOS_LIMPIEZA } from '../components/ModalLimpieza'

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8007'
const hoy = () => ahoraLocal().slice(0, 10)
const haceDias = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10) }
const fechaTxt = (f) => String(f || '').replace('T', ' ').slice(0, 16)
const marca = (v) => v ? <span style={{ color: '#28a745', fontWeight: 700 }}>✓</span> : <span style={{ color: '#dc3545', fontWeight: 700 }}>✗</span>

/** Reportes > Limpieza y desinfección: todos los checklists registrados (registro aparte de BPAs). */
function ReporteLimpieza() {
  const [filas, setFilas] = useState([])
  const [desde, setDesde] = useState(haceDias(30))
  const [hasta, setHasta] = useState(hoy())
  const [busqueda, setBusqueda] = useState('')
  const [soloFallas, setSoloFallas] = useState(false)
  const [cargando, setCargando] = useState(false)
  const [fotoGrande, setFotoGrande] = useState(null)

  const cargar = async () => {
    setCargando(true)
    try {
      const r = await fetchConTimeout(`${API_URL}/api/limpieza-cosecha?desde=${desde}&hasta=${hasta}`, 15000)
      if (r.ok) setFilas(await r.json())
    } catch { /* sin señal */ } finally { setCargando(false) }
  }
  useEffect(() => { cargar() }, [desde, hasta])  // eslint-disable-line react-hooks/exhaustive-deps

  const filtradas = useMemo(() => {
    const q = busqueda.trim().toLowerCase()
    return filas.filter(f => (!q || String(f.creado_por).toLowerCase().includes(q) || String(f.observaciones).toLowerCase().includes(q))
      && (!soloFallas || PUNTOS_LIMPIEZA.some(([k]) => !f[k])))
  }, [filas, busqueda, soloFallas])

  const anular = async (f) => {
    const ok = await Swal.fire({ icon: 'question', title: 'Anular checklist', text: `${fechaTxt(f.fecha)} — ${f.creado_por}`,
      showCancelButton: true, confirmButtonText: 'Anular', cancelButtonText: 'Cancelar' })
    if (!ok.isConfirmed) return
    const res = await fetch(`${API_URL}/api/limpieza-cosecha/${f.id}`, { method: 'DELETE' }).catch(() => null)
    if (res && res.ok) cargar()
    else Swal.fire({ icon: 'error', title: 'No se pudo anular', text: res?.status === 403 ? 'Requiere permiso de Reportes de seguridad' : 'Sin conexión' })
  }

  const exportar = async () => {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('Limpieza')
    ws.columns = [{ header: 'Fecha', key: 'fecha', width: 17 },
      ...PUNTOS_LIMPIEZA.map(([k, t]) => ({ header: t, key: k, width: 22 })),
      { header: 'Observaciones', key: 'observaciones', width: 40 }, { header: 'Fotos', key: 'fotos', width: 8 },
      { header: 'Registró', key: 'creado_por', width: 22 }]
    filtradas.forEach(f => ws.addRow({ ...f, fecha: fechaTxt(f.fecha), fotos: f.fotos.length,
      ...Object.fromEntries(PUNTOS_LIMPIEZA.map(([k]) => [k, f[k] ? 'Sí' : 'No'])) }))
    ws.getRow(1).font = { bold: true }
    const blob = new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob); a.download = `Limpieza_${desde}_${hasta}.xlsx`; a.click()
    URL.revokeObjectURL(a.href)
  }

  return (
    <>
      <div className="page-header">
        <h1><i className='bx bx-spray-can'></i> Limpieza y desinfección</h1>
        <p className="page-subtitle">Checklist antes de iniciar la cosecha — {filtradas.length} registro(s)</p>
      </div>

      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'end', flexWrap: 'wrap', margin: '0.75rem 0' }}>
        <div><label className="form-label">Desde</label><input type="date" className="form-control" value={desde} onChange={e => setDesde(e.target.value)} /></div>
        <div><label className="form-label">Hasta</label><input type="date" className="form-control" value={hasta} onChange={e => setHasta(e.target.value)} /></div>
        <div style={{ flex: '1 1 220px' }}><label className="form-label">Buscar</label>
          <input className="form-control" value={busqueda} onChange={e => setBusqueda(e.target.value)} placeholder="Quién registró u observación" /></div>
        <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', paddingBottom: '0.5rem' }}>
          <input type="checkbox" checked={soloFallas} onChange={e => setSoloFallas(e.target.checked)} /> Solo con algo sin limpiar
        </label>
        <button className="btn btn-secondary" onClick={cargar} disabled={cargando}>
          <i className={`bx bx-refresh ${cargando ? 'bx-spin' : ''}`}></i> Actualizar
        </button>
        <button className="btn btn-primary" onClick={exportar} disabled={!filtradas.length}><i className='bx bx-download'></i> Excel</button>
      </div>

      <div className="tabla-container">
        <table className="tabla">
          <thead>
            <tr><th>Fecha</th><th>Gavetas</th><th>Herramientas</th><th>Chimbuzos</th><th>Observaciones</th><th>Fotos</th><th>Registró</th><th></th></tr>
          </thead>
          <tbody>
            {filtradas.length === 0 && <tr><td colSpan={8} style={{ textAlign: 'center', opacity: 0.7 }}>{cargando ? 'Cargando…' : 'Sin registros en estas fechas'}</td></tr>}
            {filtradas.map(f => (
              <tr key={f.id}>
                <td>{fechaTxt(f.fecha)}</td>
                <td style={{ textAlign: 'center' }}>{marca(f.gavetas)}</td>
                <td style={{ textAlign: 'center' }}>{marca(f.herramientas)}</td>
                <td style={{ textAlign: 'center' }}>{marca(f.chimbuzos)}</td>
                <td>{f.observaciones}</td>
                <td>
                  <div style={{ display: 'flex', gap: 4 }}>
                    {f.fotos.map((u, i) => (
                      <img key={i} src={`${API_URL}${u}`} alt="" onClick={() => setFotoGrande(`${API_URL}${u}`)}
                        style={{ width: 40, height: 40, objectFit: 'cover', borderRadius: 4, cursor: 'pointer' }} />
                    ))}
                  </div>
                </td>
                <td>{f.creado_por}</td>
                <td><button className="btn btn-secondary" title="Anular" onClick={() => anular(f)}><i className='bx bx-trash'></i></button></td>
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

export default ReporteLimpieza
