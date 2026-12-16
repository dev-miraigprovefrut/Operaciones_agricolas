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
const borde = '1px solid var(--color-border)'
const PUNTOS = FALTAS_BPA.map(([k, t]) => [k.replace(/^falta_/, ''), t])

// Las fotos estan en un bucket privado: se piden con fetch (cookie de sesion, con
// renovacion si vencio) y se muestran desde un blob. Un <img src> directo no
// renueva la sesion y salia vacio.
const cacheFotos = new Map()
const cargarFoto = (url) => {
  if (!cacheFotos.has(url)) {
    const p = fetch(`${API_URL}${url}`).then(async r => {
      if (!r.ok) throw new Error(String(r.status))
      return URL.createObjectURL(await r.blob())
    })
    p.catch(() => cacheFotos.delete(url))
    cacheFotos.set(url, p)
  }
  return cacheFotos.get(url)
}

function Miniatura({ url, onAbrir, tam = 44 }) {
  const [src, setSrc] = useState(null)
  const [fallo, setFallo] = useState(false)
  useEffect(() => { let vivo = true; cargarFoto(url).then(s => vivo && setSrc(s)).catch(() => vivo && setFallo(true)); return () => { vivo = false } }, [url])
  const caja = { width: tam, height: tam, borderRadius: 6, flexShrink: 0, border: borde }
  if (fallo) return <div title="No se pudo cargar la foto" style={{ ...caja, display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: 0.6 }}><i className='bx bx-image-alt'></i></div>
  if (!src) return <div style={{ ...caja, background: 'var(--color-bg-light)' }} />
  return <img src={src} alt="Foto BPA" onClick={onAbrir} style={{ ...caja, objectFit: 'cover', cursor: 'zoom-in' }} />
}

function Visor({ fotos, indice, onCerrar, onCambiar }) {
  const [src, setSrc] = useState(null)
  useEffect(() => { setSrc(null); cargarFoto(fotos[indice]).then(setSrc).catch(() => setSrc('')) }, [fotos, indice])
  const flecha = (lado, d) => fotos.length > 1 && (
    <button onClick={e => { e.stopPropagation(); onCambiar((indice + d + fotos.length) % fotos.length) }} aria-label={lado === 'l' ? 'Anterior' : 'Siguiente'}
      style={{ position: 'absolute', top: '50%', [lado === 'l' ? 'left' : 'right']: 12, transform: 'translateY(-50%)', width: 44, height: 44, borderRadius: '50%',
        border: 'none', background: 'rgba(255,255,255,0.25)', color: '#fff', fontSize: '1.6rem', cursor: 'pointer' }}>
      <i className={`bx ${lado === 'l' ? 'bx-chevron-left' : 'bx-chevron-right'}`}></i>
    </button>)
  return (
    <div onClick={onCerrar} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.88)', zIndex: 1100, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      {src ? <img src={src} alt="" onClick={e => e.stopPropagation()} style={{ maxWidth: '92vw', maxHeight: '88vh', borderRadius: 8 }} />
        : <span style={{ color: '#fff' }}>{src === '' ? 'No se pudo cargar la foto' : 'Cargando…'}</span>}
      {flecha('l', -1)}{flecha('r', 1)}
      <button onClick={onCerrar} aria-label="Cerrar" style={{ position: 'absolute', top: 12, right: 12, width: 40, height: 40, borderRadius: '50%', border: 'none',
        background: 'rgba(255,255,255,0.25)', color: '#fff', fontSize: '1.4rem', cursor: 'pointer' }}><i className='bx bx-x'></i></button>
      {fotos.length > 1 && <span style={{ position: 'absolute', bottom: 14, color: '#fff', fontSize: '0.9rem' }}>{indice + 1} / {fotos.length}</span>}
    </div>
  )
}

const Chip = ({ ok, children }) => (
  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '0.2rem 0.6rem', borderRadius: 12, fontSize: '0.8rem', fontWeight: 600,
    background: ok ? 'rgba(40,167,69,0.15)' : 'rgba(220,53,69,0.15)', color: ok ? '#28a745' : '#dc3545' }}>{children}</span>
)

/** Reportes > BPAs: checklists (una fila cada uno, desplegable) y reportes individuales anteriores. */
function Bpas() {
  const [checklists, setChecklists] = useState([])
  const [sueltos, setSueltos] = useState([])
  const [desde, setDesde] = useState(haceDias(30))
  const [hasta, setHasta] = useState(hoy())
  const [busqueda, setBusqueda] = useState('')
  const [falta, setFalta] = useState('')
  const [cargando, setCargando] = useState(false)
  const [abiertas, setAbiertas] = useState({})
  const [visor, setVisor] = useState(null)   // { fotos, indice }

  const cargar = async () => {
    setCargando(true)
    try {
      const [a, b] = await Promise.all([
        fetchConTimeout(`${API_URL}/api/bpas/inspeccion?desde=${desde}&hasta=${hasta}`, 15000),
        fetchConTimeout(`${API_URL}/api/bpas?desde=${desde}&hasta=${hasta}`, 15000)])
      if (a.ok) setChecklists(await a.json())
      if (b.ok) setSueltos((await b.json()).filter(r => !r.id_inspeccion))   // los de un checklist ya vienen dentro de el
    } catch { /* sin señal: se queda la lista anterior */ } finally { setCargando(false) }
  }
  useEffect(() => { cargar() }, [desde, hasta])  // eslint-disable-line react-hooks/exhaustive-deps

  // Una fila por checklist; los reportes viejos (sin checklist) son un reporte de una sola persona
  const filas = useMemo(() => {
    const c = checklists.map(x => ({ ...x, tipo: 'check', key: `c${x.id}`,
      incumplen: x.puntos.filter(p => !p.cumple).length,
      fotos: x.incumplimientos.flatMap(i => i.fotos) }))
    const s = sueltos.map(r => ({ tipo: 'suelto', key: `r${r.id}`, id: r.id, fecha: r.fecha, creado_por: r.creado_por, observaciones: '',
      puntos: null, incumplen: r.faltas.length, fotos: r.fotos, incumplimientos: [r] }))
    return [...c, ...s].sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)))
  }, [checklists, sueltos])

  const filtrados = useMemo(() => {
    const q = sinTildes(busqueda).trim()
    const clave = falta.replace(/^falta_/, '')
    return filas.filter(f => {
      if (q && !(sinTildes(f.creado_por).includes(q) || f.incumplimientos.some(i => sinTildes(i.nombre).includes(q) || String(i.cedula).includes(q)))) return false
      if (!falta) return true
      return f.tipo === 'check' ? f.puntos.some(p => p.clave === clave && !p.cumple) : f.incumplimientos[0][falta]
    })
  }, [filas, busqueda, falta])

  const anular = async (f) => {
    const ok = await Swal.fire({ icon: 'question', title: f.tipo === 'check' ? 'Anular checklist' : 'Anular reporte',
      text: f.tipo === 'check' ? `${fechaTxt(f.fecha)} — ${f.creado_por}. También se anulan sus incumplimientos.` : `${f.incumplimientos[0].nombre || f.incumplimientos[0].cedula} — ${f.incumplimientos[0].faltas.join(', ')}`,
      showCancelButton: true, confirmButtonText: 'Anular', cancelButtonText: 'Cancelar' })
    if (!ok.isConfirmed) return
    const url = f.tipo === 'check' ? `${API_URL}/api/bpas/inspeccion/${f.id}` : `${API_URL}/api/bpas/${f.id}`
    const res = await fetch(url, { method: 'DELETE' }).catch(() => null)
    if (res && res.ok) cargar()
    else Swal.fire({ icon: 'error', title: 'No se pudo anular', text: res?.status === 403 ? 'Requiere permiso de Reportes de seguridad' : 'Sin conexión' })
  }

  const exportar = async () => {
    const wb = new ExcelJS.Workbook()
    const verde = { color: { argb: 'FF1E7E34' }, bold: true }, rojo = { color: { argb: 'FFC82333' }, bold: true }
    // Hoja 1: un renglon por checklist
    const w1 = wb.addWorksheet('Checklists')
    w1.columns = [
      { header: 'Fecha', key: 'fecha', width: 17 }, { header: 'Proyecto', key: 'proyecto', width: 22 }, { header: 'Reportó', key: 'creado_por', width: 20 },
      ...PUNTOS.map(([k, t]) => ({ header: t, key: k, width: 18 })),
      { header: 'Observaciones generales', key: 'observaciones', width: 40 },
      { header: 'Personas con incumplimiento', key: 'personas', width: 40 }, { header: 'Fotos', key: 'nfotos', width: 8 },
    ]
    filtrados.filter(f => f.tipo === 'check').forEach(f => {
      const row = w1.addRow({ fecha: fechaTxt(f.fecha), proyecto: f.proyecto || '', creado_por: f.creado_por, observaciones: f.observaciones,
        personas: f.incumplimientos.map(i => i.nombre || i.cedula).join(', '), nfotos: f.fotos.length,
        ...Object.fromEntries(f.puntos.map(p => [p.clave, p.cumple ? '✔ Cumple' : '✘ No cumple'])) })
      f.puntos.forEach((p, i) => { row.getCell(3 + i).font = p.cumple ? verde : rojo })
    })
    // Hoja 2: un renglon por persona incumplida (checklists y reportes individuales), con las fotos
    const w2 = wb.addWorksheet('Incumplimientos')
    const personas = filtrados.flatMap(f => f.incumplimientos.map(i => ({ f, i })))
    const maxFotos = Math.min(10, Math.max(0, ...personas.map(({ i }) => i.fotos.length)))
    w2.columns = [
      { header: 'Fecha', key: 'fecha', width: 17 }, { header: 'Checklist', key: 'check', width: 10 },
      { header: 'Reportó', key: 'creado_por', width: 20 }, { header: 'Persona', key: 'nombre', width: 34 },
      { header: 'Cédula', key: 'cedula', width: 13 },
      ...FALTAS_BPA.map(([k, t]) => ({ header: t, key: k, width: 16 })),
      { header: 'Observaciones', key: 'observaciones', width: 40 },
      ...Array.from({ length: maxFotos }, (_, n) => ({ header: `Foto ${n + 1}`, key: `foto${n}`, width: 14 })),
    ]
    const colFoto = 5 + FALTAS_BPA.length + 1   // indice (base 0) de «Foto 1»
    for (const { f, i } of personas) {
      const row = w2.addRow({ fecha: fechaTxt(f.fecha), check: f.tipo === 'check' ? f.id : '—', creado_por: f.creado_por,
        nombre: i.nombre, cedula: i.cedula, observaciones: i.observaciones,
        ...Object.fromEntries(FALTAS_BPA.map(([k]) => [k, i[k] ? 'Sí' : ''])) })
      if (i.fotos.length) row.height = 78
      for (const [n, u] of i.fotos.slice(0, 10).entries()) {
        try {
          const r = await fetch(`${API_URL}${u}`)
          if (!r.ok) continue
          const blob = await r.blob()
          const id = wb.addImage({ buffer: await blob.arrayBuffer(), extension: /png/.test(blob.type) ? 'png' : 'jpeg' })
          w2.addImage(id, { tl: { col: colFoto + n + 0.05, row: row.number - 1 + 0.05 }, ext: { width: 92, height: 98 } })
        } catch { /* foto no disponible: la fila sigue */ }
      }
    }
    ;[w1, w2].forEach(w => { w.getRow(1).font = { bold: true }; w.views = [{ state: 'frozen', ySplit: 1 }] })
    const blob = new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob); a.download = `BPAs_${desde}_${hasta}.xlsx`; a.click()
    URL.revokeObjectURL(a.href)
  }

  const [exportando, setExportando] = useState(false)
  const alExportar = async () => { setExportando(true); try { await exportar() } finally { setExportando(false) } }

  const fotosDe = (f) => f.fotos
  const miniaturas = (lista, tam) => lista.map((u, i) => <Miniatura key={u} url={u} tam={tam} onAbrir={() => setVisor({ fotos: lista, indice: i })} />)

  const detalle = (f) => (
    <div className="bpa-detalle" style={{ padding: '0.75rem 0.5rem', display: 'grid', gap: '0.85rem' }}>
      {f.puntos && (
        <div>
          <div style={{ fontWeight: 700, marginBottom: '0.4rem' }}>Puntos verificados</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: '0.4rem' }}>
            {f.puntos.map(p => (
              <div key={p.clave} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.4rem 0.6rem', border: borde, borderRadius: 6,
                borderLeft: `4px solid ${p.cumple ? '#28a745' : '#dc3545'}` }}>
                <i className={`bx ${p.cumple ? 'bx-check-circle' : 'bx-x-circle'}`} style={{ color: p.cumple ? '#28a745' : '#dc3545', fontSize: '1.3rem' }}></i>
                <span style={{ flex: 1 }}>{p.texto}</span>
                <small style={{ color: p.cumple ? '#28a745' : '#dc3545', fontWeight: 600 }}>{p.cumple ? 'Cumple' : 'No cumple'}</small>
              </div>
            ))}
          </div>
        </div>
      )}
      {f.observaciones && <div><strong>Observaciones generales:</strong> {f.observaciones}</div>}
      {f.incumplimientos.length > 0 && (
        <div>
          <div style={{ fontWeight: 700, marginBottom: '0.4rem' }}>Incumplimientos por persona</div>
          <div style={{ display: 'grid', gap: '0.5rem' }}>
            {f.incumplimientos.map(i => (
              <div key={i.id} style={{ border: borde, borderRadius: 8, padding: '0.6rem 0.75rem', background: 'var(--color-bg-white)' }}>
                <div><strong>{i.nombre || '—'}</strong> <small style={{ opacity: 0.7 }}>{i.cedula}</small></div>
                <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap', margin: '0.35rem 0' }}>
                  {i.faltas.map(t => <Chip key={t}>{(FALTAS_BPA.find(([k]) => k === `falta_${t}`) || [])[1] || t}</Chip>)}
                </div>
                {i.observaciones && <div style={{ marginBottom: '0.35rem' }}>{i.observaciones}</div>}
                {i.fotos.length > 0 && <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>{miniaturas(i.fotos, 76)}</div>}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )

  return (
    <>
      <style>{`.bpa-solo-movil { display: none } @media (max-width: 768px) { 
        .bpa-detalle { text-align: left; white-space: normal; }
        @media (max-width: 768px) { .bpa-solo-movil { display: inline } .bpa-detalle { position: sticky; left: 0; width: calc(100vw - 3.2rem); max-width: 100%; box-sizing: border-box; } .bpa-detalle > div > div { grid-template-columns: 1fr !important; } }`}</style>
      <div className="page-header">
        <h1><i className='bx bx-clipboard'></i> Checklists BPA</h1>
        <p className="page-subtitle">Buenas Prácticas Agrícolas — {filtrados.length} registro(s)</p>
      </div>

      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'end', flexWrap: 'wrap', margin: '0.75rem 0' }}>
        <div><label className="form-label">Desde</label><input type="date" className="form-control" value={desde} onChange={e => setDesde(e.target.value)} /></div>
        <div><label className="form-label">Hasta</label><input type="date" className="form-control" value={hasta} onChange={e => setHasta(e.target.value)} /></div>
        <div style={{ flex: '1 1 220px' }}><label className="form-label">Buscar</label>
          <input className="form-control" value={busqueda} onChange={e => setBusqueda(e.target.value)} placeholder="Persona, cédula o quién reportó" /></div>
        <div><label className="form-label">Incumplimiento</label>
          <select className="form-control" value={falta} onChange={e => setFalta(e.target.value)}>
            <option value="">Todos</option>
            {FALTAS_BPA.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
          </select></div>
        <button className="btn btn-secondary" onClick={cargar} disabled={cargando}>
          <i className={`bx bx-refresh ${cargando ? 'bx-spin' : ''}`}></i> Actualizar
        </button>
        <button className="btn btn-primary" onClick={alExportar} disabled={!filtrados.length || exportando}>
          <i className={`bx ${exportando ? 'bx-loader-alt bx-spin' : 'bx-download'}`}></i> Excel
        </button>
      </div>

      <div className="tabla-container">
        <table className="tabla">
          <thead>
            <tr><th style={{ width: 36 }}></th><th>Fecha</th><th>Proyecto</th><th className="col-ocultar-movil">Reportó</th><th>Resultado</th>
              <th className="col-ocultar-movil">Personas</th><th className="col-ocultar-movil">Observaciones</th><th>Fotos</th><th></th></tr>
          </thead>
          <tbody>
            {filtrados.length === 0 && <tr><td colSpan={9} style={{ textAlign: 'center', opacity: 0.7 }}>{cargando ? 'Cargando…' : 'Sin registros en estas fechas'}</td></tr>}
            {filtrados.map(f => {
              const abierta = !!abiertas[f.key]
              return [
                <tr key={f.key} onClick={() => setAbiertas(a => ({ ...a, [f.key]: !a[f.key] }))} style={{ cursor: 'pointer' }}>
                  <td><i className={`bx ${abierta ? 'bx-chevron-down' : 'bx-chevron-right'}`} style={{ fontSize: '1.3rem' }}></i></td>
                  <td>{fechaTxt(f.fecha)}<br /><small className="bpa-solo-movil" style={{ opacity: 0.7 }}>{f.creado_por}</small></td>
                  <td>{f.proyecto || '—'}</td>
                  <td className="col-ocultar-movil">{f.creado_por}</td>
                  <td>{f.tipo === 'suelto'
                    ? <Chip ok={false}>{f.incumplimientos[0].nombre || f.incumplimientos[0].cedula}</Chip>
                    : f.incumplen === 0 ? <Chip ok><i className='bx bx-check'></i> Todo cumple</Chip>
                      : <Chip ok={false}><i className='bx bx-x'></i> {f.incumplen} de {f.puntos.length} no cumplen</Chip>}
                    <br /><small style={{ opacity: 0.7 }}>{f.tipo === 'check' ? `Checklist #${f.id}` : 'Reporte individual'}</small></td>
                  <td className="col-ocultar-movil">{f.incumplimientos.length || '—'}</td>
                  <td className="col-ocultar-movil">{f.observaciones}</td>
                  <td onClick={e => e.stopPropagation()}>
                    <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                      {miniaturas(fotosDe(f).slice(0, 3), 40)}
                      {f.fotos.length > 3 && <small style={{ opacity: 0.7 }}>+{f.fotos.length - 3}</small>}
                    </div>
                  </td>
                  <td onClick={e => e.stopPropagation()}><button className="btn btn-secondary" title="Anular" onClick={() => anular(f)}><i className='bx bx-trash'></i></button></td>
                </tr>,
                abierta && <tr key={`${f.key}-d`}><td colSpan={9} style={{ background: 'var(--color-bg-light)' }}>{detalle(f)}</td></tr>,
              ]
            })}
          </tbody>
        </table>
      </div>

      {visor && <Visor fotos={visor.fotos} indice={visor.indice} onCerrar={() => setVisor(null)} onCambiar={i => setVisor(v => ({ ...v, indice: i }))} />}
    </>
  )
}

export default Bpas
