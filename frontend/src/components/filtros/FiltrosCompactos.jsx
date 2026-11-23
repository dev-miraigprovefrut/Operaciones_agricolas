/**
 * Filtro unificado estilo Odoo para TODAS las pantallas de Mantenimiento (copiado de
 * Producción Agrícola, layout/FiltrosCompactos.jsx; pedido 23-nov: "debe usar el filtro
 * como estamos cambiando todos los filtros en una sola").
 *
 * Se monta UNA vez en App.jsx (dentro de <main className="app-main">). Sin tocar la
 * lógica de cada pantalla: delante de cada `.filters-container` pone una caja
 *   [🔍 (Estado: ABIERTA ×) (Desde: 01/11/2026 ×)  Clic para elegir filtros   ▾]
 *  - Etiquetas: lo filtrado, leído de los mismos campos; la × lo quita de verdad
 *    (vacía la lista/caja, desmarca la casilla o limpia el selector).
 *  - Clic en la caja o ▾: despliega la barra original como panel de COLUMNAS
 *    (cada filtro en su columna, las listas para marcar con clic).
 *  - Los botones de la barra (Buscar, Excel, Limpiar...) quedan fijos a la derecha del
 *    título de la página (.page-header); en teléfono van en su propia fila.
 *
 * Diferencias con Producción Agrícola:
 *  - Sin el orden fijo de columnas por Hacienda/Proyecto/Lote: aquí se respeta el orden
 *    en que la pantalla pone sus filtros.
 *  - Sin las listas de Año/Semana (Mantenimiento filtra por fechas Desde/Hasta).
 *  - Solo la PRIMERA barra de cada página ancla sus botones al título; si hay otra
 *    (ej. KPIs: fechas + gráficos a la medida) sus botones van a la derecha de su caja.
 *  - Búsqueda en tablas: cualquier <table> de resultados (no solo .tabla), para no
 *    cambiar el aspecto de las tablas existentes.
 */
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation } from 'react-router'
import { resumir, MAX_ETIQUETAS } from './BuscadorOdoo'

const limpiar = (t) => (t || '').replace(/[×✕]/g, '').replace(/\s+/g, ' ').trim()

// Cambia el valor de un campo controlado por React y avisa (React escucha input/change)
function ponerValor(el, valor) {
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, valor)
  el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
}

function etiquetaDe(bloque) {
  for (const el of bloque.querySelectorAll('label, span')) {
    if (el.closest('.tag')) continue
    const t = limpiar(el.childNodes[0]?.textContent || el.textContent)
    if (t && t.length < 60) return t.replace(/\s*\(.*?\)\s*$/, '')
  }
  return ''
}

// Facetas de un bloque de filtro: [{ etq, val, quitar }]
function facetasDe(bloque) {
  // Columnas de opciones (SelectorMultiple dentro de la barra de filtros)
  const columnas = bloque.matches('.filtro-columna') ? [bloque] : Array.from(bloque.querySelectorAll('.filtro-columna'))
  if (columnas.length) {
    return columnas.flatMap((col) => {
      const marcadas = Array.from(col.querySelectorAll('.filtro-opcion.marcada')).map((b) => limpiar(b.textContent))
      if (!marcadas.length) return []
      const val = marcadas.includes('Todos') ? 'TODOS' : resumir(marcadas)
      return [{ etq: limpiar(col.querySelector('.filtro-columna-titulo span')?.textContent), val, todo: marcadas.join(', '),
        quitar: () => col.querySelector('.filtro-columna-limpiar')?.click() }]
    })
  }
  const etq = etiquetaDe(bloque)
  const out = []
  const tags = Array.from(bloque.querySelectorAll('.tag'))
  if (tags.length) {
    const vals = tags.map((t) => limpiar(t.textContent))
    out.push({ etq, val: resumir(vals), todo: vals.join(', '),
      quitar: () => tags.forEach((t) => t.querySelector('.tag-remove, button')?.click()) })
  }
  bloque.querySelectorAll('select').forEach((s) => {
    if (s.value === '' || s.disabled) return
    const val = limpiar(s.options[s.selectedIndex]?.text)
    const vacio = Array.from(s.options).some((o) => o.value === '')
    if (val) out.push({ etq, val, quitar: vacio ? () => ponerValor(s, '') : null })
  })
  bloque.querySelectorAll('input').forEach((i) => {
    if (i.closest('.tag') || i.disabled) return
    if (i.type === 'checkbox') { if (i.checked) out.push({ etq: '', val: limpiar(i.closest('label')?.textContent) || etq || 'Sí', quitar: () => i.click() }); return }
    if (['number', 'date', 'text', 'search', 'month', 'week'].includes(i.type) && i.value && !tags.length) {
      // fechas en día/mes/año, igual que en las tablas
      const val = i.type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(i.value) ? i.value.split('-').reverse().join('/') : i.value
      out.push({ etq: limpiar(i.placeholder) && !etq ? limpiar(i.placeholder) : etq, val, quitar: () => ponerValor(i, '') })
    }
  })
  return out
}

const leerFacetas = (form) => Array.from(form.children)
  .filter((b) => !(b.matches('.btn, button') || b.querySelector(':scope > .btn')))
  .flatMap(facetasDe)

// ---------------------------------------------------------------- búsqueda en tablas
// Tablas de resultados de la página (fuera de la barra y sin contar las anidadas en una fila)
const tablasDe = (main, form) => Array.from(main.querySelectorAll('table'))
  .filter((t) => !form.contains(t) && t.tBodies.length && t.tHead && !t.parentElement?.closest('table'))
const textoTh = (th) => limpiar(th.textContent)

function columnasDe(main, form) {
  const vistas = new Set()
  tablasDe(main, form).forEach((t) => t.querySelectorAll('thead tr:last-child th').forEach((th) => { const c = textoTh(th); if (c && c.length < 40) vistas.add(c) }))
  return [...vistas]
}

function aplicarBusqueda(main, form, busquedas) {
  tablasDe(main, form).forEach((t) => {
    const ths = Array.from(t.querySelectorAll('thead tr:last-child th')).map(textoTh)
    const porCol = {}
    busquedas.forEach((b) => { (porCol[b.col] ||= []).push(b.texto.toLowerCase()) })
    Array.from(t.tBodies).forEach((tb) => Array.from(tb.rows).forEach((tr) => {
      const ok = Object.entries(porCol).every(([col, textos]) => {
        const celdas = Array.from(tr.cells)
        const txt = col === '*' ? tr.textContent : (celdas[ths.indexOf(col)]?.textContent ?? null)
        if (txt == null) return true            // tabla sin esa columna: no se filtra
        return textos.some((x) => txt.toLowerCase().includes(x))
      })
      if (ok) tr.removeAttribute('data-oculto-busqueda'); else tr.setAttribute('data-oculto-busqueda', '')
    }))
  })
}

// Los botones (Buscar, Excel, Limpiar...) no son filtros: van anclados al título
const esAccion = (el) => el.classList.contains('accion-fija') || el.matches('.btn') || !!el.querySelector('.btn')

// Barra con UN solo campo de texto y nada más (ej. Usuarios): no tiene sentido un panel;
// se escribe directo en la caja, que maneja ese campo.
function campoUnico(form) {
  const bloques = Array.from(form.children).filter((b) => !esAccion(b))
  if (bloques.some((b) => b.querySelector('select, .filtro-columna, .tag') || b.matches('select, .filtro-columna'))) return null
  const campos = bloques.flatMap((b) => (b.matches('input') ? [b] : Array.from(b.querySelectorAll('input'))))
  return campos.length === 1 && ['text', 'search'].includes(campos[0].type) ? campos[0] : null
}

function Barra({ form, main }) {
  const [abierto, setAbierto] = useState(false)
  const [facetas, setFacetas] = useState([])
  const [texto, setTexto] = useState('')
  const [busquedas, setBusquedas] = useState([])     // [{ col, texto }]
  const [columnas, setColumnas] = useState([])
  const [activa, setActiva] = useState(0)
  const [unico, setUnico] = useState(null)          // campo de texto único de la barra
  const [valorUnico, setValorUnico] = useState('')
  const [conPanel, setConPanel] = useState(false)   // búsqueda principal + panel con los demás filtros
  const ref = useRef(null)

  // Clasificación de cada filtro del panel (se repite antes de cada acomodo: una pantalla
  // puede agregar o quitar filtros con el panel abierto).
  //  - filtro-doble: bloque con dos listas lado a lado -> ocupa dos columnas del panel.
  //  - filtro-corto: pocas opciones / campo simple (fechas, texto) -> se apilan en una columna.
  // El orden es el de la pantalla (sin el orden fijo de haciendas/lotes de Producción
  // Agrícola); una pantalla puede forzarlo con data-orden-panel (SelectorMultiple ordenPanel).
  const clasificar = () => {
    Array.from(form.children).forEach((el, i) => {
      if (esAccion(el)) return
      const forzado = el.dataset.ordenPanel ?? el.querySelector('[data-orden-panel]')?.dataset.ordenPanel
      el.style.order = String(forzado != null && forzado !== '' ? Number(forzado) * 10 : i)
      const doble = Array.from(el.querySelectorAll('div')).some((d) => Array.from(d.children).filter((h) => h.matches('.filtro-columna')).length >= 2)
      el.classList.toggle('filtro-doble', doble)
      const opciones = el.querySelectorAll('.filtro-opcion, option').length
      const largo = el.querySelector('.filtro-columna-buscar') || opciones > 9
      el.classList.toggle('filtro-corto', !largo)
    })
  }
  useEffect(() => { clasificar() }, [abierto, form]) // eslint-disable-line react-hooks/exhaustive-deps

  // Acomodo del panel en COLUMNAS ORDENADAS (escritorio):
  //  - se respeta el orden de izquierda a derecha;
  //  - cada lista larga va en su propia columna;
  //  - los filtros cortos se apilan de arriba hacia abajo en una columna hasta llenar el
  //    alto de las listas, y recién ahí pasan a la siguiente columna;
  //  - columnas de ancho fijo, alineadas a la izquierda (sin estirarse).
  useEffect(() => {
    if (!abierto || window.innerWidth <= 900) return undefined
    const FILA = 4                                   // alto de fila del grid (px)
    const hijos = () => Array.from(form.children)
      .filter((el) => !esAccion(el))
      .sort((a, b) => (Number(a.style.order) || 0) - (Number(b.style.order) || 0))
    let ultimaClave = ''
    const acomodar = () => {
      clasificar()
      const lista = hijos()
      lista.forEach((el) => { el.style.gridColumn = ''; el.style.gridRow = '' })
      const altos = lista.map((el) => Math.ceil(el.getBoundingClientRect().height) + 8)
      const clave = altos.join(',') + '|' + lista.map((el) => el.className).join(',')
      const largos = lista.map((el) => !el.classList.contains('filtro-corto'))
      const tope = Math.max(240, ...altos.filter((_, i) => largos[i] && !lista[i].classList.contains('filtro-doble')))
      let col = 1
      let usado = 0                                 // alto ya usado en la columna de cortos actual
      lista.forEach((el, i) => {
        const alto = altos[i]
        const filas = Math.max(1, Math.ceil(alto / FILA))
        const ancho = el.classList.contains('filtro-doble') ? 2 : 1
        if (largos[i] || ancho === 2) {
          if (usado > 0) { col += 1; usado = 0 }
          el.style.gridColumn = `${col} / span ${ancho}`
          el.style.gridRow = `1 / span ${filas}`
          col += ancho
          return
        }
        if (usado > 0 && usado + alto > tope) { col += 1; usado = 0 }
        el.style.gridColumn = `${col}`
        el.style.gridRow = `${Math.floor(usado / FILA) + 1} / span ${filas}`
        usado += alto
      })
      const total = usado > 0 ? col : col - 1
      form.style.setProperty('grid-template-columns', `repeat(${Math.max(total, 1)}, minmax(0, 220px))`, 'important')
      ultimaClave = clave
    }
    acomodar()
    // re-acomodar solo si cambian los altos (evita un ciclo con el ResizeObserver)
    const quizas = () => requestAnimationFrame(() => {
      const lista = hijos()
      const clave = lista.map((el) => Math.ceil(el.getBoundingClientRect().height) + 8).join(',') + '|' + lista.map((el) => el.className).join(',')
      if (clave !== ultimaClave) acomodar()
    })
    const ro = new ResizeObserver(quizas)
    hijos().forEach((el) => ro.observe(el))
    const mo = new MutationObserver(quizas)
    mo.observe(form, { childList: true, subtree: true })
    return () => {
      ro.disconnect(); mo.disconnect()
      hijos().forEach((el) => { el.style.gridColumn = ''; el.style.gridRow = '' })
      form.style.removeProperty('grid-template-columns')
    }
  }, [abierto, form]) // eslint-disable-line react-hooks/exhaustive-deps

  // Al Buscar/Consultar/Filtrar se cierra el panel: envío del formulario o clic en un
  // botón con esos nombres (algunas pantallas no usan <form>)
  useEffect(() => {
    const cerrar = () => setAbierto(false)
    const clic = (e) => { const b = e.target.closest?.('button'); if (b && /consultar|buscar|filtrar|aplicar/i.test(b.textContent)) cerrar() }
    form.addEventListener('submit', cerrar)
    form.addEventListener('click', clic)
    return () => { form.removeEventListener('submit', cerrar); form.removeEventListener('click', clic) }
  }, [form])

  // Clic fuera del buscador y del panel, o Esc: se cierra el panel
  useEffect(() => {
    if (!abierto) return undefined
    const fuera = (e) => {
      if (ref.current?.contains(e.target) || form.contains(e.target)) return
      // ventanas sobre la página no cuentan como "fuera"
      if (e.target.closest?.('.swal2-container, [role="dialog"]')) return
      setAbierto(false)
    }
    const tecla = (e) => { if (e.key === 'Escape') setAbierto(false) }
    document.addEventListener('mousedown', fuera)
    document.addEventListener('keydown', tecla)
    return () => { document.removeEventListener('mousedown', fuera); document.removeEventListener('keydown', tecla) }
  }, [abierto, form])

  useEffect(() => {
    form.classList.toggle('filtros-plegados', !abierto)
    // Listas simples (<select>) como columna de opciones abierta, igual que los
    // selectores múltiples (el atributo size no lo maneja React: no se pisa)
    if (abierto) {
      form.querySelectorAll('select:not([multiple])').forEach((s) => {
        s.size = Math.max(2, Math.min(s.options.length, 7))
        s.classList.add('select-columna')
      })
    }
  }, [abierto, form])

  // Marca con .pa-con-boton cada contenedor que tiene botones adentro: el CSS del panel
  // plegado lo usa en vez de :has() (los navegadores de teléfonos antiguos no lo entienden).
  useEffect(() => {
    const marcar = () => form.querySelectorAll('.btn').forEach((b) => {
      for (let p = b.parentElement; p && p !== form; p = p.parentElement) p.classList.add('pa-con-boton')
    })
    marcar()
    const mo = new MutationObserver(marcar)
    mo.observe(form, { childList: true, subtree: true })
    return () => mo.disconnect()
  }, [form])

  // Los botones de la barra (Buscar, Limpiar, Excel...) quedan FIJOS a la derecha del
  // título de la página (.page-header), esté el panel abierto o cerrado. Si la página
  // tiene más de una barra, solo la primera usa el título; las demás los ponen a la
  // derecha de su propia caja.
  useEffect(() => {
    const acciones = () => Array.from(form.children).filter(esAccion)
    const pagina = form.closest('.page-container')
    const primera = pagina?.querySelector('.filters-container') === form
    const titulo = primera ? pagina.querySelector(':scope > .page-header') : null
    const ajustar = () => {
      const barra = ref.current
      if (!barra) return
      const lista = acciones()
      // Teléfono (≤ 900 px): los botones van en su propia fila bajo el buscador (CSS), sin anclar
      if (window.innerWidth <= 900) {
        lista.forEach((el) => { el.classList.remove('accion-fija'); el.style.removeProperty('right'); el.style.removeProperty('top') })
        barra.style.paddingRight = ''
        if (titulo) titulo.style.paddingRight = ''
        return
      }
      lista.forEach((el) => el.classList.add('accion-fija'))
      const rf = form.getBoundingClientRect()
      const rt = titulo?.getBoundingClientRect()
      let derecha = rt ? Math.round(rf.right - rt.right) + 14 : 12
      for (const el of [...lista].reverse()) {
        const r = el.getBoundingClientRect()
        el.style.right = `${derecha}px`
        el.style.top = rt
          ? `${Math.round(rt.top - rf.top + (rt.height - r.height) / 2)}px`
          : `${-Math.round(barra.offsetHeight / 2 + r.height / 2)}px`
        derecha += Math.ceil(r.width) + 6
      }
      barra.style.paddingRight = !rt && lista.length ? `${derecha + 4}px` : ''
      if (titulo) titulo.style.paddingRight = lista.length ? `${derecha - Math.round(rf.right - rt.right) + 8}px` : ''
    }
    ajustar()
    const ro = new ResizeObserver(ajustar)
    ro.observe(form)
    if (ref.current) ro.observe(ref.current)
    if (titulo) ro.observe(titulo)
    window.addEventListener('scroll', ajustar, { passive: true })
    window.addEventListener('resize', ajustar)
    acciones().forEach((el) => ro.observe(el))
    // los botones pueden cambiar (ej. "Filtrar" <-> "Eliminar filtro"): volver a anclar
    const mo = new MutationObserver(() => requestAnimationFrame(ajustar))
    mo.observe(form, { childList: true })
    return () => {
      ro.disconnect(); mo.disconnect()
      window.removeEventListener('scroll', ajustar)
      window.removeEventListener('resize', ajustar)
      if (titulo) titulo.style.paddingRight = ''
      acciones().forEach((el) => { el.classList.remove('accion-fija'); el.style.removeProperty('right'); el.style.removeProperty('top') })
    }
  }, [abierto, form])

  useEffect(() => {
    const leer = () => {
      setFacetas(leerFacetas(form)); setColumnas(columnasDe(main, form))
      // Búsqueda principal: <input hidden data-busqueda-principal> en la barra; se escribe en la caja
      const u = campoUnico(form) || form.querySelector('input[data-busqueda-principal]')
      setUnico(u); setValorUnico(u ? u.value : '')
      setConPanel(!!u && u.hasAttribute('data-busqueda-principal'))
      form.classList.toggle('filtros-solo-texto', !!u)
    }
    leer()
    const obs = new MutationObserver(leer)
    obs.observe(form, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['value', 'checked', 'class'] })
    form.addEventListener('input', leer)
    form.addEventListener('change', leer)
    return () => { obs.disconnect(); form.removeEventListener('input', leer); form.removeEventListener('change', leer); form.classList.remove('filtros-plegados') }
  }, [form, main])

  // La búsqueda de texto se vuelve a aplicar cuando cambian las tablas (nueva consulta, página...)
  useEffect(() => {
    const aplicar = () => { aplicarBusqueda(main, form, busquedas); setColumnas(columnasDe(main, form)) }
    aplicar()
    const obs = new MutationObserver((ms) => { if (ms.some((m) => !form.contains(m.target) && !ref.current?.contains(m.target))) aplicar() })
    obs.observe(main, { childList: true, subtree: true })
    return () => obs.disconnect()
  }, [busquedas, form, main])

  useEffect(() => () => main.querySelectorAll('tr[data-oculto-busqueda]').forEach((tr) => tr.removeAttribute('data-oculto-busqueda')), [main])

  // Lo escrito se busca PRIMERO en las listas de los filtros y se ofrece marcar la
  // coincidencia. Después, buscar en una columna de la tabla.
  const sinTildes = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
  const coincidenciasFiltro = () => {
    const q = sinTildes(texto)
    if (!q) return []
    const out = []
    form.querySelectorAll('.filtro-columna').forEach((col) => {
      const titulo = limpiar(col.querySelector('.filtro-columna-titulo span')?.textContent) || 'Filtro'
      col.querySelectorAll('.filtro-opcion').forEach((b) => {
        const v = limpiar(b.textContent)
        if (!v || v === 'Todos' || b.disabled || !sinTildes(v).includes(q)) return
        out.push({ tipo: 'filtro', id: `${titulo}|${v}`, etq: titulo, valor: v, boton: b, marcada: b.classList.contains('marcada') })
      })
    })
    out.sort((a, b) => Number(!sinTildes(a.valor).startsWith(q)) - Number(!sinTildes(b.valor).startsWith(q)))
    return out.slice(0, 8)
  }
  const sugerencias = texto.trim()
    ? [...coincidenciasFiltro(), ...columnas.map((c) => ({ col: c, etq: c, id: `c|${c}` })), { col: '*', etq: 'Cualquier columna', id: 'c|*' }]
    : []
  const agregar = (s) => {
    if (s.tipo === 'filtro') {
      // marcar la opción como si se hiciera clic (las opciones reaccionan al mousedown)
      if (!s.marcada) {
        s.boton.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
        document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
      }
    } else {
      setBusquedas((p) => [...p, { col: s.col, etq: s.etq, texto: texto.trim() }])
    }
    setTexto(''); setActiva(0)
  }
  const alTeclear = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); if (sugerencias[activa]) agregar(sugerencias[activa]) }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActiva((a) => Math.min(a + 1, sugerencias.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActiva((a) => Math.max(a - 1, 0)) }
    else if (e.key === 'Backspace' && !texto && busquedas.length) setBusquedas((p) => p.slice(0, -1))
    else if (e.key === 'Escape') { setTexto(''); setAbierto(false) }
  }

  // Búsquedas de texto agrupadas por columna (como Odoo: "Equipo: T01 o T02")
  const porColumna = busquedas.reduce((acc, b) => { (acc[b.etq] ||= []).push(b.texto); return acc }, {})

  if (unico && !conPanel) {
    return (
      <div ref={ref} className="filtros-compactos">
        <label className="buscador-odoo-caja">
          <i className="bx bx-search buscador-odoo-lupa"></i>
          <input className="buscador-odoo-texto" type="search" value={valorUnico}
            placeholder={unico.placeholder || 'Buscar…'}
            onChange={(e) => { setValorUnico(e.target.value); ponerValor(unico, e.target.value) }} />
        </label>
      </div>
    )
  }

  return (
    <div ref={ref} className="filtros-compactos">
      {/* Clic en la caja: se despliega el panel de filtros */}
      <div className={`buscador-odoo-caja${abierto ? ' abierto' : ''}`}
        onMouseDown={(e) => { if (!e.target.closest('button, .buscador-odoo-texto')) setAbierto(true) }}>
        <i className="bx bx-search buscador-odoo-lupa"></i>
        {/* Una sola línea: hasta MAX_ETIQUETAS etiquetas y el resto en "+N" */}
        {(() => {
          const todas = [
            ...facetas.map((f, i) => ({ id: `f${i}`, etq: f.etq, val: f.val, todo: f.todo || f.val, quitar: f.quitar })),
            ...Object.entries(porColumna).map(([etq, textos]) => ({ id: `b${etq}`, etq, val: resumir(textos), todo: textos.join(', '),
              quitar: () => setBusquedas((p) => p.filter((b) => b.etq !== etq)) })),
          ]
          const resto = todas.slice(MAX_ETIQUETAS)
          return (
            <>
              {todas.slice(0, MAX_ETIQUETAS).map((f) => (
                <span key={f.id} className="buscador-odoo-faceta" title={`${f.etq ? `${f.etq}: ` : ''}${f.todo}`}>
                  {f.etq && <span className="buscador-odoo-faceta-titulo">{f.etq}</span>}
                  <span className="buscador-odoo-faceta-valor">{f.val}</span>
                  {f.quitar && <button type="button" title="Quitar" onClick={() => f.quitar()}>×</button>}
                </span>
              ))}
              {resto.length > 0 && (
                <span className="buscador-odoo-faceta buscador-odoo-mas" title={resto.map((f) => `${f.etq ? `${f.etq}: ` : ''}${f.todo}`).join('\n')}>
                  <span className="buscador-odoo-faceta-valor">+{resto.length} filtro{resto.length > 1 ? 's' : ''}</span>
                </span>
              )}
            </>
          )
        })()}
        {/* Sin escribir: todo se elige en el panel de filtros */}
        {conPanel ? (
          <input className="buscador-odoo-texto" type="search" value={valorUnico} placeholder={unico.placeholder || 'Buscar…'}
            onChange={(e) => { setValorUnico(e.target.value); ponerValor(unico, e.target.value) }}
            onKeyDown={(e) => { if (e.key === 'Escape') setAbierto(false) }} />
        ) : (
          <span className="buscador-odoo-pista">{facetas.length ? '' : 'Clic para elegir filtros'}</span>
        )}
        <input hidden value={texto} onChange={(e) => { setTexto(e.target.value); setActiva(0) }} onKeyDown={alTeclear}
          placeholder={columnas.length ? 'Buscar: escriba y elija en qué columna' : 'Consulte para poder buscar en la tabla'} />
        <button type="button" className="buscador-odoo-flecha" title={abierto ? 'Ocultar filtros' : 'Más filtros'} onClick={() => setAbierto((v) => !v)}>
          <i className={`bx bx-caret-${abierto ? 'up' : 'down'}`}></i>
        </button>
      </div>
      {sugerencias.length > 0 && (
        <ul className="buscador-odoo-sugerencias">
          {sugerencias.map((s, i) => (
            <li key={s.id} className={i === activa ? 'activa' : ''} onMouseEnter={() => setActiva(i)} onMouseDown={(e) => { e.preventDefault(); agregar(s) }}>
              {s.tipo === 'filtro'
                ? <><i className={`bx ${s.marcada ? 'bx-check-square' : 'bx-filter-alt'}`}></i> {s.marcada ? 'Ya marcado en' : 'Marcar en'} <strong>{s.etq}</strong>: <em>{s.valor}</em></>
                : <>Buscar en la tabla, <strong>{s.etq}</strong>: <em>{texto.trim()}</em></>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export default function FiltrosCompactos() {
  const { pathname } = useLocation()
  const [barras, setBarras] = useState([])   // [{ form, host }]
  const [main, setMain] = useState(null)

  useEffect(() => {
    const m = document.querySelector('.app-main')
    setMain(m)
    if (!m) return undefined
    const revisar = () => {
      setBarras((prev) => {
        const vivas = prev.filter((b) => m.contains(b.form) && b.host.isConnected)
        prev.filter((b) => !vivas.includes(b)).forEach((b) => b.host.remove())
        const nuevas = []
        m.querySelectorAll('.filters-container').forEach((form) => {
          if (vivas.some((b) => b.form === form)) return
          const host = document.createElement('div')
          host.className = 'filtros-compactos-host'
          form.parentNode.insertBefore(host, form)
          nuevas.push({ form, host, id: ++contadorBarras })
        })
        return nuevas.length || vivas.length !== prev.length ? [...vivas, ...nuevas] : prev
      })
    }
    revisar()
    const obs = new MutationObserver(revisar)
    obs.observe(m, { childList: true, subtree: true })
    return () => obs.disconnect()
  }, [pathname])

  if (!main) return null
  return barras.map((b) => createPortal(<Barra form={b.form} main={main} />, b.host, `filtros-${b.id}`))
}

// Identificador estable de cada barra (la clave del portal no cambia si se quita otra)
let contadorBarras = 0
