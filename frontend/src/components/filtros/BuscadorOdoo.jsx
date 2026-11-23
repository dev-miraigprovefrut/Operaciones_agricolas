/**
 * Buscador único al estilo Odoo (va debajo del título de cada pantalla).
 *
 *  - Lo buscado queda como ETIQUETAS dentro de la caja ("Hacienda: KOSHER o SAN ALFONSO ×").
 *  - Al escribir se despliega "Buscar <Campo>: texto" por cada campo; Enter = el primero.
 *  - Borrar con la caja vacía quita la última etiqueta.
 *  - La flecha ▾ abre el panel: FILTROS rápidos (se marcan/desmarcan) y, a la derecha,
 *    lo que la pantalla pase como `children` (orden, rangos, opciones avanzadas).
 *
 * Mismo campo = O (cualquiera de los valores); campos distintos = Y. Ver `cumpleBusqueda`.
 *
 * Props:
 *   campos   [{ clave, etiqueta }]                         campos de texto buscables
 *   filtros  [{ grupo, exclusivo?, opciones: [{ clave, etiqueta }] }]  filtros rápidos
 *   facetas  [{ tipo: 'texto', campo, valor } | { tipo: 'filtro', clave }]  (controlado)
 *   onChange(facetas)
 *   placeholder, children (panel derecho), acciones (botones a la derecha de la barra)
 */
import { useEffect, useRef, useState } from 'react'

// Una etiqueta con varios valores no crece en líneas: "3 seleccionados" (la lista va en el title)
// La caja del buscador va en UNA sola línea: se ven hasta 6 etiquetas (se achican con "…") y el resto en "+N filtros"
export const MAX_ETIQUETAS = 6
export const resumir =(valores) => (valores.length > 1 ? `${valores.length} seleccionados` : valores[0] || '')

// Selección arrastrando: al presionar sobre una opción se decide marcar o desmarcar
// (lo contrario de su estado) y, mientras el botón siga presionado, cada opción por la
// que pase el mouse queda igual. Devuelve los props de mouse para cada opción.
let arrastreActual = null
let inicioArrastre = null
const oyentesFin = new Set()
if (typeof document !== 'undefined') document.addEventListener('mouseup', () => {
  const habia = arrastreActual !== null
  arrastreActual = null; inicioArrastre = null
  if (habia) oyentesFin.forEach((f) => f())   // al soltar, las listas se reordenan (marcadas arriba)
})

// Repinta el componente al soltar el mouse, para que lo marcado suba al inicio de la lista
export function useFinArrastre() {
  const [, repintar] = useState(0)
  useEffect(() => {
    const f = () => repintar((x) => x + 1)
    oyentesFin.add(f)
    return () => { oyentesFin.delete(f) }
  }, [])
}
export const arrastrando = () => arrastreActual !== null

// Mientras se arrastra, el orden de la lista no cambia (las marcadas suben al soltar)
export function useOrdenFijo(ordenadas) {
  useFinArrastre()
  const ref = useRef(null)
  if (!arrastrando() || !ref.current) ref.current = ordenadas
  return ref.current
}

export function useArrastre() {
  // alEmpezar(): opcional, se ejecuta al presionar antes de marcar (ej. dejar la lista vacía)
  return (marcarAlEmpezar, aplicar, alEmpezar) => ({
    onMouseDown: (e) => {
      if (e.button !== 0) return
      e.preventDefault()
      alEmpezar?.()
      arrastreActual = marcarAlEmpezar
      inicioArrastre = { x: e.clientX, y: e.clientY }
      aplicar(marcarAlEmpezar)
    },
    // Solo cuenta si el botón sigue presionado y el mouse de verdad se movió: si el panel
    // se corre (aparece la etiqueta arriba) y queda otra opción bajo el puntero, NO se marca.
    onMouseEnter: (e) => {
      if (arrastreActual === null || !(e.buttons & 1) || !inicioArrastre) return
      if (Math.abs(e.clientY - inicioArrastre.y) < 8 && Math.abs(e.clientX - inicioArrastre.x) < 8) return
      aplicar(arrastreActual)
    },
    onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); aplicar(marcarAlEmpezar) } },
  })
}

// Columna de opciones para hacer clic (Hacienda, Proyecto...): marca/desmarca una
// etiqueta de texto de ese campo con el valor exacto.
function ColumnaLista({ lista, facetas, onChange }) {
  const [q, setQ] = useState('')
  const marcadas = new Set(facetas.filter((f) => f.tipo === 'texto' && f.campo === lista.campo).map((f) => f.valor.toLowerCase()))
  const t = q.trim().toLowerCase()
  const opciones = lista.opciones.filter((o) => !t || o.toLowerCase().includes(t))
  const ordenadas = useOrdenFijo([...opciones.filter((o) => marcadas.has(o.toLowerCase())), ...opciones.filter((o) => !marcadas.has(o.toLowerCase()))])
  // `ultimas`: al arrastrar rápido llegan varios eventos antes de que React repinte
  const ultimas = useRef(facetas)
  ultimas.current = facetas
  const poner = (o, marcar) => {
    const actual = ultimas.current
    const es = (f) => f.tipo === 'texto' && f.campo === lista.campo && f.valor.toLowerCase() === o.toLowerCase()
    if (marcar === actual.some(es)) return
    const nuevas = marcar ? [...actual, { tipo: 'texto', campo: lista.campo, valor: o }] : actual.filter((f) => !es(f))
    ultimas.current = nuevas
    onChange(nuevas)
  }
  // Arrastrar con el mouse presionado marca (o desmarca) varias seguidas, como la primera
  const arrastre = useArrastre()
  const props = (o) => arrastre(!marcadas.has(o.toLowerCase()), (m) => poner(o, m))
  return (
    <div className="buscador-odoo-columna">
      <div className="buscador-odoo-columna-titulo">{lista.etiqueta}</div>
      {lista.opciones.length > 10 && <input className="filtro-columna-buscar" placeholder="Buscar…" value={q} onChange={(e) => setQ(e.target.value)} />}
      <div className="filtro-columna-lista">
        {!lista.opciones.length && <span className="filtro-columna-vacio">{lista.vacio || 'Consulte primero'}</span>}
        {ordenadas.slice(0, 150).map((o) => (
          <button type="button" key={o} className={`buscador-odoo-opcion${marcadas.has(o.toLowerCase()) ? ' marcada' : ''}`} title={o} {...props(o)}>
            <i className={`bx ${marcadas.has(o.toLowerCase()) ? 'bx-check' : ''}`}></i> {o}
          </button>
        ))}
      </div>
    </div>
  )
}

export default function BuscadorOdoo({ campos = [], filtros = [], listas = [], facetas, onChange, placeholder = 'Buscar...', children, acciones }) {
  const [texto, setTexto] = useState('')
  const [abierto, setAbierto] = useState(false)           // panel de filtros
  const [activo, setActivo] = useState(0)                 // sugerencia resaltada
  const ref = useRef(null)
  const inputRef = useRef(null)

  useEffect(() => {
    const fuera = (e) => { if (ref.current && !ref.current.contains(e.target)) { setAbierto(false); setTexto('') } }
    const tecla = (e) => { if (e.key === 'Escape') { setAbierto(false); setTexto('') } }
    document.addEventListener('mousedown', fuera)
    document.addEventListener('keydown', tecla)
    return () => { document.removeEventListener('mousedown', fuera); document.removeEventListener('keydown', tecla) }
  }, [])

  // Al Consultar (envío del formulario que contiene el buscador) se cierra el panel
  useEffect(() => {
    const form = ref.current?.closest('form')
    if (!form) return undefined
    const cerrar = () => { setAbierto(false); setTexto('') }
    form.addEventListener('submit', cerrar)
    return () => form.removeEventListener('submit', cerrar)
  }, [])

  // Botones (acciones) a la DERECHA DEL TÍTULO de la página (pedido 2026-11-17), en escritorio
  const accionesRef = useRef(null)
  useEffect(() => {
    const el = accionesRef.current
    const barra = el?.parentElement
    const titulo = barra?.closest('.page-container')?.querySelector(':scope > .page-header')
    if (!el || !titulo) return
    const ajustar = () => {
      if (window.innerWidth <= 900) { el.classList.remove('en-titulo'); el.style.top = el.style.right = ''; titulo.style.paddingRight = ''; return }
      el.classList.add('en-titulo')
      const rb = barra.getBoundingClientRect(), rt = titulo.getBoundingClientRect(), r = el.getBoundingClientRect()
      el.style.top = `${Math.round(rt.top - rb.top + (rt.height - r.height) / 2)}px`
      el.style.right = `${Math.round(rb.right - rt.right) + 14}px`
      titulo.style.paddingRight = `${Math.ceil(r.width) + 22}px`
    }
    ajustar()
    const ro = new ResizeObserver(ajustar)
    ro.observe(barra); ro.observe(titulo); ro.observe(el)
    window.addEventListener('resize', ajustar)
    return () => { ro.disconnect(); window.removeEventListener('resize', ajustar); titulo.style.paddingRight = '' }
  }, [])

  const sugerencias = texto.trim() ? campos.map((c) => ({ ...c, valor: texto.trim() })) : []

  const agregarTexto = (campo, valor) => {
    if (!facetas.some((f) => f.tipo === 'texto' && f.campo === campo && f.valor.toLowerCase() === valor.toLowerCase())) {
      onChange([...facetas, { tipo: 'texto', campo, valor }])
    }
    setTexto(''); setActivo(0); inputRef.current?.focus()
  }

  const grupoDe = (clave) => filtros.find((g) => g.opciones.some((o) => o.clave === clave))
  const alternarFiltro = (clave) => {
    const marcado = facetas.some((f) => f.tipo === 'filtro' && f.clave === clave)
    if (marcado) { onChange(facetas.filter((f) => !(f.tipo === 'filtro' && f.clave === clave))); return }
    const g = grupoDe(clave)
    const quitar = g?.exclusivo ? new Set(g.opciones.map((o) => o.clave)) : new Set()
    onChange([...facetas.filter((f) => !(f.tipo === 'filtro' && quitar.has(f.clave))), { tipo: 'filtro', clave }])
  }

  // Etiquetas: una por campo de texto (valores unidos con "o") y una por grupo de filtros
  const etiquetas = []
  campos.forEach((c) => {
    const valores = facetas.filter((f) => f.tipo === 'texto' && f.campo === c.clave).map((f) => f.valor)
    if (valores.length) etiquetas.push({ id: `t-${c.clave}`, titulo: c.etiqueta, texto: resumir(valores), todo: valores.join(', '),
      quitar: () => onChange(facetas.filter((f) => !(f.tipo === 'texto' && f.campo === c.clave))) })
  })
  filtros.forEach((g) => {
    const marcadas = g.opciones.filter((o) => facetas.some((f) => f.tipo === 'filtro' && f.clave === o.clave))
    if (marcadas.length) etiquetas.push({ id: `f-${g.grupo}`, titulo: g.grupo, icono: 'bx-filter-alt', texto: resumir(marcadas.map((o) => o.etiqueta)), todo: marcadas.map((o) => o.etiqueta).join(', '),
      quitar: () => onChange(facetas.filter((f) => !(f.tipo === 'filtro' && marcadas.some((o) => o.clave === f.clave)))) })
  })

  const alTeclear = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      if (sugerencias[activo]) agregarTexto(sugerencias[activo].clave, sugerencias[activo].valor)
    } else if (e.key === 'ArrowDown') { e.preventDefault(); setActivo((a) => Math.min(a + 1, sugerencias.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActivo((a) => Math.max(a - 1, 0)) }
    else if (e.key === 'Backspace' && !texto && etiquetas.length) etiquetas[etiquetas.length - 1].quitar()
    else if (e.key === 'Escape') { setTexto(''); setAbierto(false) }
  }

  return (
    <div className="buscador-odoo-barra">
      <div ref={ref} className="buscador-odoo">
        {/* Clic en la caja: despliega el panel; Esc o clic afuera lo cierran */}
        <div className={`buscador-odoo-caja${abierto ? ' abierto' : ''}`}
          onMouseDown={(e) => { if (!e.target.closest('button')) setAbierto(true) }}
          onClick={() => inputRef.current?.focus()}>
          <i className="bx bx-search buscador-odoo-lupa"></i>
          {etiquetas.slice(0, MAX_ETIQUETAS).map((t) => (
            <span key={t.id} className="buscador-odoo-faceta" title={`${t.titulo}: ${t.todo}`}>
              <span className="buscador-odoo-faceta-titulo">{t.titulo}</span>
              <span className="buscador-odoo-faceta-valor">{t.texto}</span>
              <button type="button" onClick={(e) => { e.stopPropagation(); t.quitar() }} title="Quitar">×</button>
            </span>
          ))}
          {etiquetas.length > MAX_ETIQUETAS && (
            <span className="buscador-odoo-faceta buscador-odoo-mas" title={etiquetas.slice(MAX_ETIQUETAS).map((t) => `${t.titulo}: ${t.todo}`).join('\n')}>
              <span className="buscador-odoo-faceta-valor">+{etiquetas.length - MAX_ETIQUETAS} filtro{etiquetas.length - MAX_ETIQUETAS > 1 ? 's' : ''}</span>
            </span>
          )}
          {/* Sin escribir (pedido 2026-11-17): todo se elige en el panel de filtros */}
          <span className="buscador-odoo-pista">{etiquetas.length ? '' : 'Clic para elegir filtros'}</span>
          <input hidden
            ref={inputRef} value={texto} placeholder={etiquetas.length ? '' : placeholder}
            onChange={(e) => { setTexto(e.target.value); setActivo(0); setAbierto(!e.target.value) }} onKeyDown={alTeclear}
          />
          <button type="button" className="buscador-odoo-flecha" title="Filtros" onClick={(e) => { e.stopPropagation(); setAbierto((v) => !v); setTexto('') }}>
            <i className={`bx bx-caret-${abierto ? 'up' : 'down'}`}></i>
          </button>
        </div>

        {sugerencias.length > 0 && (
          <ul className="buscador-odoo-sugerencias">
            {sugerencias.map((s, i) => (
              <li key={s.clave} className={i === activo ? 'activa' : ''} onMouseEnter={() => setActivo(i)}
                onMouseDown={(e) => { e.preventDefault(); agregarTexto(s.clave, s.valor) }}>
                Buscar <strong>{s.etiqueta}</strong>: <em>{s.valor}</em>
              </li>
            ))}
          </ul>
        )}

        {abierto && (
          <div className="buscador-odoo-panel">
            {/* Orden y rangos (children) van primero, a la izquierda (pedido 2026-11-17) */}
            {children && <div className="buscador-odoo-columna">{children}</div>}
            {filtros.length > 0 && (
              <div className="buscador-odoo-columna">
                <div className="buscador-odoo-columna-titulo"><i className="bx bx-filter-alt"></i> Filtros</div>
                {filtros.map((g, gi) => (
                  <div key={g.grupo}>
                    {gi > 0 && <hr />}
                    {g.opciones.map((o) => {
                      const marcado = facetas.some((f) => f.tipo === 'filtro' && f.clave === o.clave)
                      return (
                        <button type="button" key={o.clave} className={`buscador-odoo-opcion${marcado ? ' marcada' : ''}`} onClick={() => alternarFiltro(o.clave)}>
                          <i className={`bx ${marcado ? 'bx-check' : ''}`}></i> {o.etiqueta}
                        </button>
                      )
                    })}
                  </div>
                ))}
              </div>
            )}
            {listas.map((l) => <ColumnaLista key={l.campo} lista={l} facetas={facetas} onChange={onChange} />)}
          </div>
        )}
      </div>
      {acciones && <div ref={accionesRef} className="buscador-odoo-acciones">{acciones}</div>}
    </div>
  )
}

/** ¿El registro cumple las búsquedas de texto? `valorDe(campo, registro)` devuelve el texto del campo. */
export function cumpleBusqueda(facetas, registro, valorDe) {
  const porCampo = {}
  facetas.filter((f) => f.tipo === 'texto').forEach((f) => { (porCampo[f.campo] ||= []).push(f.valor.toLowerCase()) })
  return Object.entries(porCampo).every(([campo, valores]) => {
    const v = String(valorDe(campo, registro) ?? '').toLowerCase()
    return valores.some((x) => v.includes(x))
  })
}

/** ¿Está marcado este filtro rápido? */
export const filtroActivo = (facetas, clave) => facetas.some((f) => f.tipo === 'filtro' && f.clave === clave)
