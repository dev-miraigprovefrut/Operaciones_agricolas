import { useState, useEffect, useMemo } from 'react'
import Swal from 'sweetalert2'
import ExcelJS from 'exceljs'
import { fetchConTimeout } from '../services/syncQueue'
import { ahoraLocal } from '../services/registrosLocales'
import { FALTAS_BPA } from '../components/ModalBpa'

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8007'
const hoy = () => ahoraLocal().slice(0, 10)
const haceDias = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10) }
const sinTildes = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()
const fechaTxt = (f) => String(f || '').replace('T', ' ').slice(0, 16)

/** Reportes > BPAs: todo lo registrado con el boton «+ BPA» de Cosecha. */
function Bpas() {
  const [reportes, setReportes] = useState([])
  const [desde, setDesde] = useState(haceDias(30))
  const [hasta, setHasta] = useState(hoy())
  const [busqueda, setBusqueda] = useState('')
  const [falta, setFalta] = useState('')
  const [cargando, setCargando] = useState(false)
  const [fotoGrande, setFotoGrande] = useState(null)

  const cargar = async () => {
    setCargando(true)
    try {
      const r = await fetchConTimeout(`${API_URL}/api/bpas?desde=${desde}&hasta=${hasta}`, 15000)
      if (r.ok) setReportes(await r.json())
    } catch { /* sin señal: se queda la lista anterior */ } finally { setCargando(false) }
  }
  useEffect(() => { cargar() }, [desde, hasta])  // eslint-disable-line react-hooks/exhaustive-deps

  const filtrados = useMemo(() => {
    const q = sinTildes(busqueda).trim()
    return reportes.filter(r => (!q || sinTildes(r.nombre).includes(q) || String(r.cedula).includes(q) || sinTildes(r.creado_por).includes(q))
      && (!falta || r[falta]))
  }, [reportes, busqueda, falta])

  const anular = async (r) => {
    const ok = await Swal.fire({ icon: 'question', title: 'Anular reporte', text: `${r.nombre || r.cedula} — ${r.faltas.join(', ')}`,
      showCancelButton: true, confirmButtonText: 'Anular', cancelButtonText: 'Cancelar' })
    if (!ok.isConfirmed) return
    const res = await fetch(`${API_URL}/api/bpas/${r.id}`, { method: 'DELETE' }).catch(() => null)
    if (res && res.ok) cargar()
    else Swal.fire({ icon: 'error', title: 'No se pudo anular', text: res?.status === 403 ? 'Requiere permiso de Reportes de seguridad' : 'Sin conexión' })
  }

  const exportar = async () => {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('BPAs')
    ws.columns = [
      { header: 'Fecha', key: 'fecha', width: 17 }, { header: 'Persona', key: 'nombre', width: 36 },
      { header: 'Cédula', key: 'cedula', width: 13 },
      ...FALTAS_BPA.map(([k, t]) => ({ header: t, key: k, width: 16 })),
      { header: 'Observaciones', key: 'observaciones', width: 40 }, { header: 'Fotos', key: 'fotos', width: 8 },
      { header: 'Reportó', key: 'creado_por', width: 20 },
    ]
    filtrados.forEach(r => ws.addRow({ ...r, fecha: fechaTxt(r.fecha), fotos: r.fotos.length,
      ...Object.fromEntries(FALTAS_BPA.map(([k]) => [k, r[k] ? 'Sí' : ''])) }))
    ws.getRow(1).font = { bold: true }
    const blob = new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob); a.download = `BPAs_${desde}_${hasta}.xlsx`; a.click()
    URL.revokeObjectURL(a.href)
  }

  return (
    <>
      <div className="page-header">
        <h1><i className='bx bx-clipboard'></i> Incumplimientos BPA</h1>
        <p className="page-subtitle">Buenas Prácticas Agrícolas — {filtrados.length} reporte(s)</p>
      </div>

      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'end', flexWrap: 'wrap', margin: '0.75rem 0' }}>
        <div><label className="form-label">Desde</label><input type="date" className="form-control" value={desde} onChange={e => setDesde(e.target.value)} /></div>
        <div><label className="form-label">Hasta</label><input type="date" className="form-control" value={hasta} onChange={e => setHasta(e.target.value)} /></div>
        <div style={{ flex: '1 1 220px' }}><label className="form-label">Buscar</label>
          <input className="form-control" value={busqueda} onChange={e => setBusqueda(e.target.value)} placeholder="Persona, cédula o quién reportó" /></div>
        <div><label className="form-label">Incumplimiento</label>
          <select className="form-control" value={falta} onChange={e => setFalta(e.target.value)}>
            <option value="">Todas</option>
            {FALTAS_BPA.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
          </select></div>
        <button className="btn btn-secondary" onClick={cargar} disabled={cargando}>
          <i className={`bx bx-refresh ${cargando ? 'bx-spin' : ''}`}></i> Actualizar
        </button>
        <button className="btn btn-primary" onClick={exportar} disabled={!filtrados.length}>
          <i className='bx bx-download'></i> Excel
        </button>
      </div>

      <div className="tabla-container">
        <table className="tabla">
          <thead>
            <tr><th>Fecha</th><th>Persona</th><th>Incumplimiento</th><th>Observaciones</th><th>Fotos</th><th>Reportó</th><th></th></tr>
          </thead>
          <tbody>
            {filtrados.length === 0 && <tr><td colSpan={7} style={{ textAlign: 'center', opacity: 0.7 }}>{cargando ? 'Cargando…' : 'Sin reportes en estas fechas'}</td></tr>}
            {filtrados.map(r => (
              <tr key={r.id}>
                <td>{fechaTxt(r.fecha)}</td>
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
