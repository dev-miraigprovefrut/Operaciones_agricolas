import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useArrastre, arrastrando, useFinArrastre } from './BuscadorOdoo'

// Copiado de Producción Agrícola (shared/SelectorMultiple.jsx). En Mantenimiento se usa
// dentro de las barras de filtro (.filters-container): ahí se dibuja como COLUMNA de
// opciones para marcar (estilo Odoo). Fuera de una barra queda el combobox de siempre.
//
// Uso típico con un solo valor (filtros que antes eran <select>):
//   <SelectorMultiple etiqueta="Equipo" disponibles={[{ v: 'A', t: 'Tractor A' }]}
//     campoValor="v" campoLabel="t" seleccionados={valor ? [valor] : []}
//     onChange={(sel) => setValor(sel[sel.length - 1] || '')} />

// Filtros más compactos que el .form-control por defecto (pensado para
// formularios de detalle, no para una barra con ~10 campos).
const campoChico = { fontSize: '0.8rem', padding: '0.4rem 0.6rem' }
// Variante "grande" (pedido explícito, 2026-11-04: "la letra de los filtros
// en los reportes detalle... muy pequeña, aumentar... sin perder
// visibilidad de la tabla") — opt-in vía prop `grande`, default false, para
// no afectar las demás pantallas que ya usan este mismo componente.
const campoGrande = { fontSize: '0.95rem', padding: '0.5rem 0.7rem' }
// Variante "compacta" (pedido explícito, 2026-11-10, Resumen Cierre: "reducir
// la letra y casillas para que el alto de esta zona disminuya... ver en la
// pantalla los encabezados y los 3 gráficos") — opt-in vía prop `compacto`,
// default false: más chica todavía que `campoChico` (que ya es el default de
// TODAS las demás pantallas). Solo Resumen Cierre la usa hoy; el resto del
// módulo sigue exactamente igual.
const campoCompacto = { fontSize: '0.66rem', padding: '0.18rem 0.35rem' }

// Con muchos elegidos (ej. varias semanas) los chips de abajo se envolvían
// en cada vez más líneas sin límite, haciendo crecer el área de filtros y
// empujando hacia abajo todo lo demás (incluida la tabla) — pedido
// explícito, 2026-11-06: "debes en todas las tablas tener un ancho estable
// para el área de los filtros... si son muchos datos escogidos se debe
// disminuir el tamaño de las letras o numero". Regla general para TODO
// filtro de este componente (se usa en todas las pantallas): a partir de 8
// elegidos la letra de los chips se va achicando, y el conjunto de chips
// nunca crece más allá de una altura fija (ver maxHeight más abajo) — pasado
// ese punto se recorre con su propio scroll en vez de seguir empujando la
// página.
const escalaChip = (n) => {
  if (n <= 8) return 1
  if (n <= 16) return 0.85
  if (n <= 28) return 0.72
  return 0.6
}

// Valor de mentira para la opción "Todos" dentro del <select multiple>
// nativo (modo seleccionMultipleMouse) — nunca choca con un código real
// (los códigos de empresa/hacienda/etc. son numéricos).
const VALOR_TODOS = '__TODOS__'

// Combobox de selección múltiple genérico: se escribe para buscar, la lista
// de sugerencias aparece debajo del campo en letra chica, y cada seleccionado
// queda como chip removible (× para quitarlo y poder elegir otro). Vacío = todos.
// `campoValor`/`campoLabel` indican qué propiedad de cada item de `disponibles`
// es el código (lo que se guarda en `seleccionados`) y cuál el texto a mostrar
// en la lista de sugerencias. `campoLabelChip` (opcional) es el texto del chip
// YA elegido, si debe ser más corto que `campoLabel` — ej. Sembradora lista
// "FERRARI 20 - SEMBRADORA AUTOMATICA BROCOLI" para elegir, pero una vez
// elegida el chip solo necesita "FERRARI 20". Por defecto usa `campoLabel`.
//
// Compartido entre Plan de Siembra (situacion-actual/resumido) y Plan de
// Siembra Semanal — antes estaba duplicado en cada página; cualquier arreglo
// hecho en una copia y no en la otra terminaba pareciendo "se dañó de nuevo"
// en la pantalla que no se tocó.
// `comoConteo` default TRUE (pedido explícito, 2026-11-11: "tienes que
// aplicar a todas las hojas actuales y las futuras") — dejó de ser un
// opt-in puntual de 3 pantallas para ser el comportamiento ESTÁNDAR de
// TODO selector múltiple del módulo (presente y futuro, sin tener que
// acordarse de agregar la prop cada vez que se arma un filtro nuevo): con
// 1+ elegidos, el valor se muestra DENTRO de la misma casilla (nombre si es
// 1, "N seleccionados" si son varios), nunca en una fila de chips aparte.
// Sigue existiendo como prop (no se eliminó) por si alguna pantalla puntual
// necesitara volver al chip-por-elegido de antes — se pasaría `comoConteo={false}`
// explícito ahí, pero hoy ninguna pantalla lo pide.
export default function SelectorMultiple({ disponibles, seleccionados, onChange, campoValor, campoLabel, campoLabelChip, etiqueta, ancho = '190px', mayusculas = false, disabled = false, seleccionMultipleMouse = false, conLimpiarTodo = false, opcionTodos = false, alLimpiarTodo, grande = false, comoTexto = false, compacto = false, comoConteo = true, mensajeDeshabilitado, ordenPanel }) {
  const [busqueda, setBusqueda] = useState('')
  const [abierto, setAbierto] = useState(false)
  // Despliegue del resumen "N seleccionados" (pedido explícito, 2026-11-10:
  // "esta funcionalidad de poder abrir lo que está contraído necesito que
  // pongas en los filtros laterales" — mismo criterio que el desplegable de
  // FiltroCampoCruzado en las gráficas) — estado APARTE de `abierto` (ese es
  // el de buscar/agregar), ver más abajo.
  const [abiertoConteo, setAbiertoConteo] = useState(false)
  const ref = useRef(null)
  const ordenFijo = useRef(null)            // orden de la columna mientras se arrastra
  const ultimosSel = useRef(seleccionados)  // selección al día entre eventos del arrastre
  ultimosSel.current = seleccionados
  const arrastre = useArrastre()
  useFinArrastre()                          // al soltar: lo marcado sube al inicio
  // Dentro de una barra de filtros (.filters-container) se dibuja como COLUMNA de
  // opciones para hacer clic, al estilo del panel de filtros de Odoo (pedido
  // explícito, 2026-11-17: "cada cosa debe salir como una columna para dar clic, no
  // como cuadros"). En formularios y ventanas sigue siendo el combobox de siempre.
  const [enPanel, setEnPanel] = useState(false)
  const [filtroLista, setFiltroLista] = useState('')
  useLayoutEffect(() => { setEnPanel(!!ref.current?.closest('.filters-container')) }, [])

  useEffect(() => {
    const alClicFuera = (e) => {
      if (ref.current && !ref.current.contains(e.target)) { setAbierto(false); setAbiertoConteo(false) }
    }
    document.addEventListener('mousedown', alClicFuera)
    return () => document.removeEventListener('mousedown', alClicFuera)
  }, [])

  // Sin texto escrito se ofrece el listado completo (menos lo ya elegido);
  // al escribir, se filtra por PREFIJO (no "contiene") — si no, buscar "5."
  // en Lotes también trae "1-25." (contiene "25." → contiene "5."), y en
  // Haciendas/Proyectos/Productos cualquier nombre con una "g" en cualquier
  // posición, no solo los que empiezan con ella.
  // `disponibles` puede traer el mismo código repetido (ej. un mismo lote en
  // varias combinaciones hacienda/proyecto, como en /catalogos/lotes) — se
  // deduplica por campoValor, si no la sugerencia sale repetida en la lista
  // y React pierde/omite entradas al reconciliar keys repetidas.
  const termino = busqueda.trim().toLowerCase()
  const vistos = new Set()
  const sugerencias = disponibles.filter((p) => {
    const valor = p[campoValor]
    if (seleccionados.includes(valor)) return false
    if (termino && !String(p[campoLabel]).toLowerCase().startsWith(termino)) return false
    if (vistos.has(valor)) return false
    vistos.add(valor)
    return true
  })
  // Tope de renderizado (catálogos como Lotes pueden traer miles sin filtro);
  // escribir para buscar sigue funcionando sobre el listado completo.
  const MAX_VISIBLES = 50
  const visibles = sugerencias.slice(0, MAX_VISIBLES)

  const agregar = (codigo) => {
    onChange([...seleccionados, codigo])
    setBusqueda('')
  }

  const quitar = (codigo) => onChange(seleccionados.filter((c) => c !== codigo))

  const textoChip = (codigo) => disponibles.find((d) => d[campoValor] === codigo)?.[campoLabelChip || campoLabel] ?? codigo

  // "Todos" no es un código real: es un atajo que selecciona de una vez
  // todo lo que hay en `disponibles` (ej. en Empresas, agrega NINTANGA
  // S.A.S. y TERCEROS - PROPIOS juntos). Solo tiene sentido mostrarlo
  // mientras no se ha escrito nada a buscar y todavía falta algo por elegir.
  const mostrarOpcionTodos = opcionTodos && !termino && seleccionados.length < disponibles.length
  const seleccionarTodos = () => {
    onChange(disponibles.map((d) => d[campoValor]))
    setBusqueda('')
  }

  // Sin etiqueta y sin botón de limpiar que mostrar, este <span> quedaba
  // igual reservando su línea de alto (fontSize + el "gap" del contenedor
  // flex-column) — un hueco vacío entre el campo de arriba y el buscador,
  // más notorio en selectores compactos como el de Sembradora (etiqueta="").
  const mostrarEncabezado = etiqueta || (conLimpiarTodo && seleccionados.length > 0)

  // Con Todos seleccionado, el campo se ve como un <select> de una sola
  // opción (mismo look que "Tipo Producto": texto en mayúsculas, color de
  // acento, una sola línea) en vez del chip "Todos ×" debajo del buscador
  // (pedido explícito, 2026-10-30: "me gusta más la visualización [de Tipo
  // Producto]... solo cambias formato de visualización no el criterio de
  // selección") — sigue siendo la MISMA selección múltiple por debajo, el
  // criterio de elegir/quitar empresas una por una no cambia; la única
  // manera de salir de "Todos" es la × de este campo (limpia la selección
  // completa, igual que antes).
  const mostrarValorTodos = opcionTodos && disponibles.length > 0 && seleccionados.length === disponibles.length

  // `comoTexto` (pedido explícito, 2026-11-09 — Resumen Cierre: "el 2026 no
  // debería salir en rosado, debería mostrarse preseleccionado... como se
  // muestra en el filtro de detalle lotes cerrados"): mismo criterio que
  // mostrarValorTodos (texto plano dentro del campo, con su propia × para
  // limpiar) pero para CUALQUIER selección, no solo "todo elegido" — pensado
  // para selectores chicos (Año/Mes/Semana) donde el chip de abajo se ve
  // pesado/desalineado junto a un campo vecino sin nada elegido todavía.
  // Sigue siendo la MISMA selección múltiple por debajo (clic abre la lista
  // para agregar/quitar), solo cambia cómo se ve ya elegido.
  const mostrarValorTexto = comoTexto && !mostrarValorTodos && seleccionados.length > 0

  // `comoConteo` (pedido explícito, 2026-11-10/11, Análisis Cierres: primero
  // "usa el mismo criterio que usamos en el gráfico de solo indicar el
  // número de items escogidos"; después, viendo que igual quedaba un chip
  // rosado en SU PROPIA fila debajo del buscador vacío: "no se muestra lo
  // de rosado dentro de la casilla para no desperdiciar espacio... te pongo
  // el ejemplo de análisis cierre" [refiriéndose al look de `comoTexto`,
  // Año/Mes/Semana: el valor ya elegido reemplaza el placeholder DENTRO del
  // mismo campo, sin una fila aparte]) — mismo criterio que mostrarValorTexto,
  // pero el TEXTO adentro del campo es el nombre si hay 1 solo elegido, o
  // "N seleccionados" si hay 2+ (mostrarValorTexto en cambio siempre junta
  // TODOS los nombres con comas, poco práctico con catálogos grandes como
  // Lotes/Haciendas). Ya NO hay ninguna fila de chips aparte debajo del
  // campo para estos selectores — todo vive dentro de la misma casilla.
  const mostrarValorConteo = comoConteo && !mostrarValorTodos && seleccionados.length > 0
  const textoConteo = seleccionados.length === 1 ? textoChip(seleccionados[0]) : `${seleccionados.length} seleccionados`
  const mostrarValorResumen = mostrarValorTodos || mostrarValorTexto || mostrarValorConteo

  // Con el texto ESCRITO (termino) ya acotado a UNA sola coincidencia, no
  // hace falta desplegar la lista (pedido explícito, 2026-10-30: "ya
  // debería salir el nombre para hacer enter y no desplegarse esa leyenda")
  // — Enter ya elige esa única coincidencia (ver onKeyDown, que lee
  // `sugerencias` directo, no depende de que la lista esté visible). Con 2+
  // coincidencias la lista se sigue mostrando igual que antes.
  //
  // BUG encontrado y corregido en vivo (2026-10-30, reportado por el
  // usuario: "Rotación — Hacienda SAN SEBASTIAN, pedí que se muestren las
  // fechas de periodo y ya no están"): la primera versión ocultaba la lista
  // con sugerencias.length === 1 SIN mirar si había algo escrito — rompía
  // el caso de un catálogo que de entrada (sin escribir nada) solo tiene UNA
  // opción (ej. "Periodo Certificación" con un solo período disponible para
  // esa hacienda): antes se veía esa única opción en la lista para hacer
  // clic, ahora no se veía nada y no había forma de elegirla sin saber que
  // igual se podía (Enter no es intuitivo si no se ve ninguna sugerencia).
  // El criterio correcto es: ocultar SOLO cuando el usuario escribió algo Y
  // eso lo acotó a 1 — nunca cuando sugerencias.length===1 "de arranque".
  const ocultarPorUnaCoincidenciaEscrita = termino && sugerencias.length === 1
  const mostrarListaSugerencias = !ocultarPorUnaCoincidenciaEscrita && (sugerencias.length > 0 || mostrarOpcionTodos || mostrarValorTodos)

  if (enPanel) {
    // ---- Columna de opciones (barra de filtros estilo Odoo) ----
    const vistosLista = new Set()
    const t = filtroLista.trim().toLowerCase()
    const opciones = disponibles.filter((p) => {
      const v = p[campoValor]
      if (vistosLista.has(v)) return false
      vistosLista.add(v)
      return !t || String(p[campoLabel]).toLowerCase().includes(t)
    })
    // elegidas primero, luego el resto (tope para catálogos grandes; el buscador ve todo)
    // durante un arrastre el orden queda fijo (ver BuscadorOdoo: useArrastre)
    const ordenadas = (arrastrando() && ordenFijo.current) ? ordenFijo.current
      : (ordenFijo.current = [...opciones.filter((p) => seleccionados.includes(p[campoValor])), ...opciones.filter((p) => !seleccionados.includes(p[campoValor]))])
    const MAX_LISTA = 150
    const todos = disponibles.length > 0 && seleccionados.length === vistosLista.size
    // Arrastrar con el mouse presionado marca/desmarca varias seguidas
    const poner = (v, marcar) => {
      const actual = ultimosSel.current
      if (marcar === actual.includes(v)) return
      const nuevos = marcar ? [...actual, v] : actual.filter((c) => c !== v)
      ultimosSel.current = nuevos
      onChange(nuevos)
    }
    const limpiarTodo = () => { onChange([]); alLimpiarTodo?.() }
    return (
      <div ref={ref} className={`filtro-columna${disabled ? ' deshabilitada' : ''}`} data-orden-panel={ordenPanel}>
        <div className="filtro-columna-titulo">
          <span>{(etiqueta || 'Filtro').replace(/\s*\(.*?\)\s*/g, ' ').trim()}</span>
          {seleccionados.length > 0 && (
            <button type="button" className="filtro-columna-limpiar" onClick={limpiarTodo} title="Quitar este filtro">×</button>
          )}
        </div>
        {disponibles.length > 10 && (
          <input className="filtro-columna-buscar" placeholder="Buscar…" value={filtroLista} disabled={disabled}
            onChange={(e) => setFiltroLista(e.target.value)} />
        )}
        <div className="filtro-columna-lista">
          {disabled && <span className="filtro-columna-vacio">{mensajeDeshabilitado || 'Elija primero la empresa'}</span>}
          {!disabled && !disponibles.length && <span className="filtro-columna-vacio">Sin opciones</span>}
          {!disabled && opcionTodos && disponibles.length > 1 && !t && (
            <button type="button" className={`filtro-opcion${todos ? ' marcada' : ''}`}
              onClick={() => (todos ? limpiarTodo() : onChange(disponibles.map((d) => d[campoValor])))}>
              <i className={`bx ${todos ? 'bx-check' : ''}`}></i> Todos
            </button>
          )}
          {!disabled && ordenadas.slice(0, MAX_LISTA).map((p) => {
            const v = p[campoValor]
            const marcada = seleccionados.includes(v)
            return (
              <button type="button" key={v} className={`filtro-opcion${marcada ? ' marcada' : ''}`} title={String(p[campoLabel])}
                // Con "Todos" marcado, el clic elige SOLO esta opción (no la desmarca)
                {...arrastre(todos ? true : !marcada, (m) => poner(v, m), todos ? () => { ultimosSel.current = [] } : undefined)}
                style={mayusculas ? { textTransform: 'uppercase' } : undefined}>
                <i className={`bx ${marcada ? 'bx-check' : ''}`}></i> {p[campoLabel]}
              </button>
            )
          })}
          {!disabled && ordenadas.length > MAX_LISTA && <span className="filtro-columna-vacio">… escriba para buscar más ({ordenadas.length})</span>}
        </div>
      </div>
    )
  }

  return (
    <div ref={ref} style={{ position: 'relative', display: 'flex', flexDirection: 'column', gap: compacto ? '0.12rem' : '0.2rem', width: ancho }}>
      {mostrarEncabezado && (
        // minHeight de 2 líneas (pedido explícito, 2026-11-09: "orden de
        // cultivo no está alineado... esta regla de alineación horizontal
        // debe aplicar a todas las hojas y en las futuras que se hagan") —
        // etiquetas cortas quedan en una sola línea igual que antes, pero TODO
        // selector de la fila reserva el mismo alto de 2 líneas para su
        // etiqueta; así uno con etiqueta larga que SÍ se parte en 2 líneas
        // (ej. "Orden Cultivo (vacío = todas)" en un ancho angosto) ya no
        // empuja su buscador más abajo que el resto — es automático, no
        // depende de ajustar el ancho o el tamaño de letra caso por caso cada
        // vez que se agregue un filtro nuevo.
        <span style={{
          fontSize: compacto ? '0.6rem' : grande ? '0.85rem' : '0.7rem', lineHeight: 1.25, color: 'var(--color-text-secondary)',
          display: 'flex', alignItems: 'center', gap: '0.3rem', minHeight: compacto ? '0.95rem' : grande ? '2.2rem' : '1.8rem',
        }}>
          {etiqueta}
          {/* × roja junto a la etiqueta — SOLO si no hay ya una × equivalente
              DENTRO de la casilla (pedido explícito, 2026-11-11: "evalúa si
              es necesario o no conservar la × roja... si ya no tiene
              sentido elimínala donde se duplique la función") — con
              `comoConteo`/`comoTexto`/Todos activo (`mostrarValorResumen`,
              ver más abajo) ya existe una × adentro del campo que hace
              exactamente lo mismo (limpiar todo, con el mismo
              `alLimpiarTodo`, ver el botón del campo más abajo); mantener
              las dos sería duplicar la misma función dos veces en el mismo
              filtro. Sigue apareciendo en el único caso donde AÚN no hay
              otra × equivalente: la lista de chips sueltos de siempre
              (si alguna pantalla puntual pasara `comoConteo` en false). */}
          {conLimpiarTodo && seleccionados.length > 0 && !mostrarValorResumen && (
            <button
              type="button"
              onClick={() => { onChange([]); alLimpiarTodo?.() }}
              title={`Quitar todos los seleccionados de ${etiqueta}`}
              style={{ border: 'none', background: 'none', cursor: 'pointer', padding: 0, lineHeight: 1, color: 'var(--color-danger)', fontSize: '1.3rem', fontWeight: 700 }}
            >
              ×
            </button>
          )}
        </span>
      )}
      <div style={{ position: 'relative' }}>
        <input
          className="form-control"
          style={{
            ...(compacto ? campoCompacto : grande ? campoGrande : campoChico),
            // padding completo (no paddingRight suelto) para no mezclar
            // shorthand/longhand con el padding de campoChico — eso dispara
            // un warning de React al alternar con el otro modo del campo.
            ...(mostrarValorTodos
              ? { padding: '0.4rem 1.6rem 0.4rem 0.6rem', color: 'var(--color-primary)', fontWeight: 600, textTransform: 'uppercase', cursor: 'default' }
              : mostrarValorTexto || mostrarValorConteo
              // textTransform por `mayusculas` (pedido implícito al volver
              // `comoConteo` el default, 2026-11-11: ahora pasan por acá
              // también Productos/Variedades, que SÍ usan `mayusculas` —
              // antes nunca hacía falta para comoTexto/comoConteo porque
              // solo los usaban Año/Mes/Semana, sin esa prop).
              ? { padding: '0.4rem 1.6rem 0.4rem 0.6rem', color: 'var(--color-primary)', fontWeight: 600, cursor: 'default', textTransform: mayusculas ? 'uppercase' : 'none' }
              : {}),
          }}
          value={mostrarValorTodos ? 'Todos' : mostrarValorTexto ? seleccionados.map(textoChip).join(', ') : mostrarValorConteo ? textoConteo : busqueda}
          readOnly={mostrarValorResumen}
          disabled={disabled}
          onChange={(e) => { setBusqueda(e.target.value); setAbierto(true) }}
          // Con Todos/comoTexto/comoConteo activo el campo es de solo
          // lectura (el texto es fijo), pero SIGUE siendo clickeable para
          // abrir la lista y poder elegir uno puntual o varios a la vez
          // (pedido explícito, 2026-10-30) — antes esto se bloqueaba acá
          // mismo por error. `comoConteo` abre SU PROPIO desplegable
          // (`abiertoConteo`, más abajo — lo ya elegido primero), no el de
          // sugerencias genérico (ese excluye lo ya elegido, no serviría
          // para ver/desmarcar lo que ya está filtrado).
          onFocus={() => (mostrarValorConteo ? setAbiertoConteo(true) : setAbierto(true))}
          onClick={() => (mostrarValorConteo ? setAbiertoConteo((v) => !v) : setAbierto(true))}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            if (!sugerencias.length) return
            // El filtro es por substring, así que "5." también matchea "1-25."
            // (contiene "25." → contiene "5.") y esa puede ordenar antes que el
            // "5." exacto. Si lo que se escribió coincide tal cual con alguna
            // sugerencia, esa gana sobre "la primera de la lista".
            const exacta = sugerencias.find((s) => String(s[campoLabel]).toLowerCase() === termino)
            agregar((exacta || sugerencias[0])[campoValor])
          }}
          placeholder={opcionTodos && seleccionados.length === 0 ? 'Todos' : 'Escribe para buscar...'}
        />
        {mostrarValorResumen && (
          <button
            type="button"
            // alLimpiarTodo?.() también acá (pedido explícito, 2026-11-11)
            // — esta × reemplaza a la × roja de la etiqueta (ver más arriba,
            // ya no se muestra junto porque duplicaba la misma función), así
            // que debe hacer EXACTAMENTE lo mismo que esa, incluido avisar a
            // la pantalla que descarte resultados ya traídos si corresponde
            // (ej. Capacidad Instalada: `alLimpiarTodo={limpiarResultados}`).
            onClick={() => { onChange([]); alLimpiarTodo?.() }}
            title={mostrarValorTodos ? 'Quitar la selección de Todos' : 'Quitar la selección'}
            style={{
              position: 'absolute', right: '0.5rem', top: '50%', transform: 'translateY(-50%)',
              border: 'none', background: 'none', cursor: 'pointer', padding: 0, lineHeight: 1,
              color: 'var(--color-text-secondary)', fontSize: '1rem', fontWeight: 700,
            }}
          >
            ×
          </button>
        )}

        {/* Desplegable de `comoConteo` (pedido explícito, 2026-11-10: "pon la
            opción de poder ver cuales son al desplegar la lista") — a
            diferencia del desplegable de sugerencias genérico (excluye lo
            ya elegido, solo sirve para AGREGAR), acá se listan TODAS las
            opciones con lo YA elegido primero (mismo pedido explícito del
            orden, 2026-11-10) y marcado, para agregar/quitar de una vez vía
            Ctrl/Cmd-clic o Shift-clic, igual criterio que
            FiltroCampoCruzado en Resumen Cierre. */}
        {mostrarValorConteo && abiertoConteo && (() => {
          const vistosConteo = new Set()
          const opcionesConteo = disponibles.filter((p) => {
            const valor = p[campoValor]
            if (vistosConteo.has(valor)) return false
            vistosConteo.add(valor)
            return true
          })
          const opcionesOrdenadas = [...opcionesConteo].sort((a, b) => {
            const aSel = seleccionados.includes(a[campoValor]) ? 0 : 1
            const bSel = seleccionados.includes(b[campoValor]) ? 0 : 1
            return aSel - bSel
          })
          return (
            <select
              multiple
              size={Math.min(opcionesOrdenadas.length, 8)}
              className="form-control"
              defaultValue={seleccionados.map(String)}
              style={{
                position: 'absolute', top: '100%', left: 0, right: 0, marginTop: '0.2rem', zIndex: 30,
                fontSize: compacto ? '0.68rem' : grande ? '0.88rem' : '0.72rem', padding: 0, textTransform: mayusculas ? 'uppercase' : 'none',
              }}
              onChange={(e) => {
                const opciones = Array.from(e.target.selectedOptions)
                onChange(opciones.map((o) => opcionesOrdenadas[o.index][campoValor]))
              }}
            >
              {opcionesOrdenadas.map((p) => (
                <option key={p[campoValor]} value={String(p[campoValor])} style={{ padding: '0.2rem 0.5rem' }}>
                  {p[campoLabel]}
                </option>
              ))}
            </select>
          )
        })()}
      </div>

      {!disabled && abierto && mostrarListaSugerencias && (
        seleccionMultipleMouse ? (
          mostrarValorTodos ? (
            // Con Todos activo, la lista de "agregar" de abajo no sirve (ya
            // no queda nada sin elegir) — en su lugar se abre esta OTRA
            // lista con TODAS las empresas ya marcadas (clic + Ctrl/Cmd-clic
            // o Shift-clic cambia qué queda marcado), para poder quedarse
            // con una sola empresa o con varias puntuales sin tener que
            // limpiar todo primero y volver a escribir (pedido explícito,
            // 2026-10-30). Acá sí se REEMPLAZA la selección completa por lo
            // que quede marcado al soltar — no se "agrega", como abajo.
            <select
              multiple
              size={Math.min(disponibles.length, 8)}
              className="form-control"
              defaultValue={disponibles.map((p) => p[campoValor])}
              style={{
                position: 'absolute', top: '100%', left: 0, right: 0, marginTop: '0.2rem', zIndex: 20,
                fontSize: grande ? '0.88rem' : '0.72rem', padding: 0, textTransform: mayusculas ? 'uppercase' : 'none',
              }}
              onChange={(e) => {
                const opciones = Array.from(e.target.selectedOptions)
                onChange(opciones.map((o) => disponibles[o.index][campoValor]))
              }}
            >
              {disponibles.map((p) => (
                <option key={p[campoValor]} value={p[campoValor]} style={{ padding: '0.2rem 0.5rem' }}>
                  {p[campoLabel]}
                </option>
              ))}
            </select>
          ) : (
          // Listbox nativo: elegir varios con clic + Ctrl/Cmd-clic o
          // Shift-clic, o con el scroll para recorrer la lista. Se mantiene
          // visible aunque se escriba para buscar (la lista de opciones ya
          // se filtra por lo escrito vía `visibles`/`sugerencias`) — Enter
          // en el input de arriba sigue escogiendo directo el que coincide
          // exacto, sin necesidad de abrir/usar este recuadro.
          <select
            multiple
            size={Math.min(visibles.length + (mostrarOpcionTodos ? 1 : 0), 8)}
            className="form-control"
            style={{
              position: 'absolute', top: '100%', left: 0, right: 0, marginTop: '0.2rem', zIndex: 20,
              fontSize: grande ? '0.88rem' : '0.72rem', padding: 0, textTransform: mayusculas ? 'uppercase' : 'none',
            }}
            onChange={(e) => {
              const opciones = Array.from(e.target.selectedOptions)
              // "Todos" es una opción de mentira (VALOR_TODOS no es un código
              // real de `disponibles`) — si se eligió, se ignora cualquier
              // otra marcada junto con ella y se seleccionan todos de una vez.
              if (mostrarOpcionTodos && opciones.some((o) => o.value === VALOR_TODOS)) {
                seleccionarTodos()
                e.target.selectedIndex = -1
                return
              }
              // o.value siempre llega como string (así serializa el DOM el
              // atributo value); se recupera el tipo original (p.ej. código
              // numérico de hacienda/proyecto) desde `visibles` por índice,
              // si no la comparación estricta en textoChip/sugerencias falla
              // y el chip muestra el código en vez del nombre. Si "Todos" es
              // la primera opción del <select>, los índices de `visibles`
              // quedan corridos +1.
              const corrimiento = mostrarOpcionTodos ? 1 : 0
              const elegidos = opciones.map((o) => visibles[o.index - corrimiento][campoValor])
              if (!elegidos.length) return
              onChange([...seleccionados, ...elegidos])
              setBusqueda('')
              e.target.selectedIndex = -1
            }}
          >
            {/* Mismo padding que las opciones de abajo (sin negrita, no debe
                destacar por tamaño) y siempre en mayúsculas (pedido
                explícito) — textTransform fijo, no depende de `mayusculas`:
                esta fila es un atajo ("elegir todo"), no un valor real del
                catálogo que respete su propio formato. */}
            {mostrarOpcionTodos && (
              <option value={VALOR_TODOS} style={{ padding: '0.2rem 0.5rem', textTransform: 'uppercase' }}>
                Todos
              </option>
            )}
            {visibles.map((p) => (
              <option key={p[campoValor]} value={p[campoValor]} style={{ padding: '0.2rem 0.5rem' }}>
                {p[campoLabel]}
              </option>
            ))}
          </select>
          )
        ) : (
          <div style={{
            position: 'absolute', top: '100%', left: 0, right: 0, marginTop: '0.2rem', zIndex: 20,
            background: 'var(--color-bg-white)', border: '1px solid var(--color-border)', borderRadius: '6px',
            boxShadow: '0 4px 12px rgba(0,0,0,0.15)', maxHeight: '160px', overflowY: 'auto',
          }}>
            {mostrarOpcionTodos && (
              <div
                onClick={seleccionarTodos}
                style={{ padding: '0.3rem 0.5rem', fontSize: grande ? '0.88rem' : '0.72rem', cursor: 'pointer', textTransform: 'uppercase' }}
                onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--color-bg-light)' }}
                onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent' }}
              >
                Todos
              </div>
            )}
            {visibles.map((p) => (
              <div
                key={p[campoValor]}
                onClick={() => agregar(p[campoValor])}
                style={{ padding: '0.3rem 0.5rem', fontSize: grande ? '0.88rem' : '0.72rem', cursor: 'pointer', textTransform: mayusculas ? 'uppercase' : 'none' }}
                onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--color-bg-light)' }}
                onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent' }}
              >
                {p[campoLabel]}
              </div>
            ))}
            {sugerencias.length > MAX_VISIBLES && (
              <div style={{ padding: '0.3rem 0.5rem', fontSize: grande ? '0.8rem' : '0.68rem', color: 'var(--color-text-secondary)', fontStyle: 'italic' }}>
                y {sugerencias.length - MAX_VISIBLES} más — escribe para acotar la búsqueda
              </div>
            )}
          </div>
        )
      )}

      {/* Con Todos seleccionado (pedido explícito, 2026-10-29/30: primero
          "no quiero que se muestre las [opciones] escogidas, simplemente
          debe mostrar la palabra todos", luego "no me gusta como queda [el
          chip], me gusta más la visualización de Tipo Producto... solo
          cambias formato de visualización no el criterio de selección") —
          el campo de arriba YA muestra "Todos" con el look de un <select>
          (ver mostrarValorTodos), así que acá no se repite como chip; la ×
          de ESE campo es la única forma de volver a elegir empresas sueltas.
          opcionTodos hoy solo lo usa el filtro Empresas en todo el módulo,
          así que este cambio en el componente compartido ya cubre "todas
          las hojas" sin tocar cada pantalla. */}
      {/* Chips sueltos de toda la vida — SOLO cuando ninguno de los otros 3
          modos de "valor resumido" aplica (Todos/comoTexto/comoConteo, ver
          `mostrarValorResumen` más arriba). Con `comoConteo` activo ya NO
          se llega acá nunca con 1+ elegidos (pedido explícito, 2026-11-11:
          "no se muestra lo de rosado dentro de la casilla para no
          desperdiciar espacio" — ahora el valor vive DENTRO del mismo
          campo de búsqueda, no en una fila aparte debajo). */}
      {!mostrarValorResumen && seleccionados.length > 0 && (() => {
        const escala = escalaChip(seleccionados.length)
        const fontSizeChip = `${(compacto ? 0.6 : grande ? 0.85 : 0.7) * escala}rem`
        return (
          // maxHeight + overflowY (pedido explícito, 2026-11-06): respaldo
          // para cuando ni siquiera la letra más chica evita que los chips
          // sigan creciendo en altura (ej. elegir casi todas las semanas del
          // año) — a partir de ~4 líneas se recorre con scroll PROPIO de
          // este recuadro, nunca empuja lo que viene después.
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.25rem', maxHeight: compacto ? '2.8rem' : '4.4rem', overflowY: 'auto' }}>
            {seleccionados.map((codigo) => (
              <span key={codigo} className="tag" style={{ textTransform: mayusculas ? 'uppercase' : 'none', fontSize: fontSizeChip, ...(compacto ? { padding: '2px 6px' } : {}) }}>
                {textoChip(codigo)}
                <button type="button" className="tag-remove" style={{ fontSize: fontSizeChip }} onClick={() => quitar(codigo)}>×</button>
              </span>
            ))}
          </div>
        )
      })()}
    </div>
  )
}
