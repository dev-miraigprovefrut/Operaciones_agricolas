"""Sync de fichas de cosecha con Informix (pesaje en planta).

PASO 1: asigna num_ficha, peso, hora_ingreso y recibido_por a los productos de
        fichas Enviado/Corregida (y Activo abandonadas) que aun no los tienen.
PASO 2: marca Recibido la ficha cuando TODOS sus productos tienen num_ficha y
        ajusta fecha_creacion / hora_ingreso / fecha_salida (llegada - 4h).
Misma logica que el sync anterior, sobre las tablas nuevas.
"""
import logging
import re
import unicodedata
from datetime import datetime, timedelta

import psycopg

from ..config import settings
from .informix import ejecutar_query

log = logging.getLogger(__name__)
EMPRESA_MAP = {"182": "PROVEFRUT", "192": "PROCONGELADOS", "322": "322", "332": "332"}
# Dias (respecto a la creacion) donde se busca la llegada, en orden de preferencia:
# el mismo dia, el siguiente (sale en la tarde, llega en la manana), uno antes
# (fichas sin senal fechadas tarde) y hasta 2 dias despues.
OFFSETS = [0, 1, -1, 2]


def conectar():
    return psycopg.connect(host=settings.DB_HOST, port=settings.DB_PORT, dbname=settings.DB_NAME,
                           user=settings.DB_USER, password=settings.DB_PASSWORD, sslmode=settings.DB_SSLMODE,
                           connect_timeout=10, options=f"-c search_path={settings.DB_SCHEMA},public")


def parse_hora(raw) -> str:
    """HH:MM de Informix -> 'hh:mm a.m./p.m.'."""
    m = re.search(r"(\d{1,2}):(\d{2})", str(raw or "").strip())
    if not m:
        return ""
    h, mn = int(m.group(1)), m.group(2)
    return f"{(h % 12 or 12):02d}:{mn} {'a.m.' if h < 12 else 'p.m.'}"


def hora_ampm_a_datetime(fecha_iso, hora_str):
    if not fecha_iso or not hora_str:
        return None
    m = re.search(r"(\d{1,2}):(\d{2})\s*(a\.m\.|p\.m\.)", hora_str, re.IGNORECASE)
    if not m:
        return None
    h, mn, periodo = int(m.group(1)), int(m.group(2)), m.group(3).lower()
    if periodo == "p.m." and h != 12:
        h += 12
    if periodo == "a.m." and h == 12:
        h = 0
    try:
        return datetime.strptime(fecha_iso, "%Y-%m-%d").replace(hour=h, minute=mn)
    except ValueError:
        return None


def _consultar_informix(fechas: list[str]):
    infx_data, infx_grupos = {}, {}
    for fecha_iso in fechas:
        fecha_infx = f"{fecha_iso[8:10]}/{fecha_iso[5:7]}/{fecha_iso[0:4]}"
        q = f"""
        SELECT saeminv.minv_num_sec, saeminv.minv_cod_empr, saeminv.minv_cod_ocult, saeminv.minv_fmov,
               saedmov.dmov_can_dmov, saeminv.minv_hor_minv,
               (SELECT saeempl.empl_ape_nomb FROM saeempl
                 WHERE saeempl.empl_cod_empl = saeminv.minv_cod_empl
                   AND saeempl.empl_cod_empr = saeminv.minv_cod_empr) registrador,
               (SELECT saetrans.trans_nom_trans FROM saetrans
                 WHERE saetrans.trans_cod_trans = saeminv.minv_cod_trans
                   AND saetrans.trans_cod_empr = saeminv.minv_cod_empr) transportista,
               saeminv.minv_num_bins, saeminv.minv_or1_minv
          FROM saedmov, saeminv
         WHERE saeminv.minv_num_comp = saedmov.dmov_num_comp
           AND saeminv.minv_cod_empr = saedmov.dmov_cod_empr
           AND saeminv.minv_cod_sucu = saedmov.dmov_cod_sucu
           AND saeminv.minv_num_prdo = saedmov.dmov_num_prdo
           AND saeminv.minv_cod_ejer = saedmov.dmov_cod_ejer
           AND saeminv.minv_cod_empr IN (182,192,322,332)
           AND saeminv.minv_fmov = TO_DATE('{fecha_infx}', '%d/%m/%Y')
           AND saeminv.minv_cod_tran = 'I05'
           AND saeminv.minv_cod_ocult IS NOT NULL"""
        try:
            rows = ejecutar_query(q)
        except Exception as e:  # noqa: BLE001
            log.error("Error Informix %s: %s", fecha_infx, e)
            continue
        for row in sorted(rows, key=lambda r: r[0]):
            num_sec, cod_empr, ocult, fmov_raw = row[0].strip(), row[1].strip(), row[2].strip(), row[3].strip()
            peso = float(row[4]) if row[4] else 0.0
            hora_ing = parse_hora(row[5]) if len(row) > 5 else ""
            registrador = (row[6] or "").strip() if len(row) > 6 else ""
            transportista = (row[7] or "").strip() if len(row) > 7 else ""
            try:
                bins = float(row[8]) if len(row) > 8 and row[8] else 0.0
            except ValueError:
                bins = 0.0
            guia = limpiar_guia(row[9]) if len(row) > 9 else ""
            fmov_iso = fecha_iso
            for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d"):
                try:
                    fmov_iso = datetime.strptime(fmov_raw[:19], fmt).strftime("%Y-%m-%d")
                    break
                except ValueError:
                    pass
            infx_data[num_sec] = (fmov_iso, hora_ing, registrador)
            infx_grupos.setdefault((ocult, EMPRESA_MAP.get(cod_empr, cod_empr), fecha_iso), []).append(
                (num_sec, peso, hora_ing, registrador, transportista, bins, guia))
    return infx_data, infx_grupos


def limpiar_guia(g) -> str:
    """'014299' / ' 14299 ' -> '14299'. Igual que _limpiar_guia del router."""
    return "".join(ch for ch in str(g or "") if ch.isdigit()).lstrip("0")


def emparejar_por_guia(productos: list, libres: list) -> list:
    """productos: [(prod_id, t_id, chofer, bines, guia)]. Cada producto que trae N. de guia
    (talonario del supervisor) toma SOLO la ficha de planta con ese mismo '# Guia'
    (minv_or1_minv). Asi la ficha queda validada por camion."""
    por_guia = {}
    for e in libres:
        if e[6]:
            por_guia.setdefault(e[6], []).append(e)
    out = []
    for prod_id, t_id, _chofer, _bines, guia in productos:
        if guia and por_guia.get(guia):
            out.append((prod_id, t_id, por_guia[guia].pop(0)))
    return out


def _palabras(nombre) -> set:
    s = unicodedata.normalize("NFKD", str(nombre or "").upper())
    s = "".join(ch for ch in s if not unicodedata.combining(ch)).replace(".", " ")
    return {w for w in s.split() if len(w) > 2}


def parecido(chofer, transportista) -> int:
    """Cuanto se parece el chofer de la ficha de MirAI al transportista de la ficha de planta
    (saetrans): palabras del nombre en comun. 0 = no es el mismo. Nombres completos (4
    palabras) deben compartir 3 ('CANDO JACOME JOSE NICOLAS' no es 'Tandalla Cando Jose
    Adrian'); si uno trae 2 o 3 palabras bastan 2 ('SANTO EDISON' ~ 'SANTO REMACHE EDISON')."""
    a, b = _palabras(chofer), _palabras(transportista)
    n, m = len(a & b), min(len(a), len(b))
    minimo = 1 if m <= 1 else (2 if m <= 3 else 3)
    return n if n >= minimo else 0


def emparejar(productos: list, libres: list) -> list:
    """productos: [(prod_id, t_id, chofer, bines)] de un lote/empresa/fecha; libres: fichas de
    planta sin usar. Cada producto toma la ficha de SU transportista: primero los pares con mas
    palabras del nombre en comun (asi 'Cando Jacome Jose Nicolas' no toma la de 'Tandalla
    Cando Jose Adrian'), luego los bines mas parecidos.
    4-dic-2026: antes se repartian en orden de creacion y, si los camiones llegaban en otro
    orden, las fichas quedaban cruzadas entre camiones. Si la planta no trae transportista se
    reparte como antes; si lo trae y no coincide, el producto espera (no se adivina)."""
    pares = []
    for prod_id, t_id, chofer, bines, *_ in productos:
        for e in libres:
            s = parecido(chofer, e[4]) if e[4] else 0
            if s:
                pares.append((-s, abs((e[5] or 0) - float(bines or 0)), e[0], prod_id, t_id, e))
    pares.sort(key=lambda x: x[:4])
    out, usados, asignados = [], set(), set()
    for _s, _d, sec, prod_id, t_id, e in pares:
        if sec in usados or prod_id in asignados:
            continue
        out.append((prod_id, t_id, e))
        usados.add(sec)
        asignados.add(prod_id)
    sin_trans = [e for e in libres if e[0] not in usados and not e[4]]
    for prod_id, t_id, *_ in productos:
        if prod_id not in asignados and sin_trans:
            out.append((prod_id, t_id, sin_trans.pop(0)))
    return out


def main(solo_transp_id=None, incluir_activo_abandonado=False) -> dict:
    """solo_transp_id: solo esa ficha (boton 'Sincronizar'), incluida una Activo
    de cualquier edad. incluir_activo_abandonado: en la corrida periodica,
    rescata fichas Activo con productos cargados y mas de 24h de creadas."""
    estados = ["Enviado", "Corregida"] + (["Activo"] if (solo_transp_id or incluir_activo_abandonado) else [])
    filtro_id = "AND t.id_cosecha_transporte = %s" if solo_transp_id else ""
    filtro_edad = "" if solo_transp_id else "AND (t.estado != 'Activo' OR t.fecha_creacion < NOW() - INTERVAL '24 hours')"
    params = (estados,) + ((solo_transp_id,) if solo_transp_id else ())

    with conectar() as conn, conn.cursor() as cur:
        cur.execute(f"""
            SELECT t.id_cosecha_transporte, t.placa, t.propietario, t.fecha_creacion::date,
                   p.id_cosecha, p.orden_cultivo, p.num_ficha, p.lote, t.nombre_chofer, p.cantidad, p.num_guia
            FROM cosecha_transporte t JOIN cosecha p ON p.id_cosecha_transporte = t.id_cosecha_transporte
            WHERE t.estado = ANY(%s) {filtro_id} {filtro_edad}
              -- camiones con pesos del sistema OT (tabla pesaje): los maneja OT, no Informix
              AND NOT EXISTS (SELECT 1 FROM pesaje pz JOIN cosecha c2 ON c2.id_cosecha = pz.id_cosecha
                              WHERE c2.id_cosecha_transporte = t.id_cosecha_transporte AND pz.estado = 'ACTIVO')
            ORDER BY t.fecha_creacion, t.id_cosecha_transporte""", params)
        modulo = cur.fetchall()
        if not modulo:
            return {"asignados": 0, "recibidos": 0}
        fechas = sorted({str(r[3]) for r in modulo})
        consulta = sorted({(datetime.strptime(f, "%Y-%m-%d") + timedelta(days=o)).strftime("%Y-%m-%d")
                           for f in fechas for o in OFFSETS})
        infx_data, infx_grupos = _consultar_informix(consulta)

        # PASO 1
        cur.execute("SELECT num_ficha FROM cosecha WHERE num_ficha IS NOT NULL AND num_ficha != ''")
        usados = {r[0] for r in cur.fetchall()}
        grupos = {}
        for r in modulo:
            if not str(r[6] or "").strip():
                grupos.setdefault(((r[5] or "").strip(), (r[2] or "").strip().upper(), str(r[3])), []).append(
                    (r[4], r[0], r[8], r[9], limpiar_guia(r[10])))
        p1, asignados_tot = 0, set()
        for (ocult, empresa, fecha), lista in grupos.items():
            # Ingresos libres y YA pesados (los de 0 kg se saltan: antes uno sin
            # pesar bloqueaba a los siguientes y la ficha nunca se cerraba).
            # Se prueba cada dia (mismo, siguiente, anterior...) hasta emparejar.
            # Productos CON N. de guia: solo por guia (si la planta aun no la registra,
            # esperan). Productos SIN guia (fichas viejas): por transportista, sin tocar
            # las fichas de planta cuya guia ya tiene dueno en MirAI.
            f = datetime.strptime(fecha, "%Y-%m-%d")
            guias_mirai = {x[4] for x in lista if x[4]}
            pares, pendientes = [], list(lista)
            for o in OFFSETS:
                if not pendientes:
                    break
                alt = (ocult, empresa, (f + timedelta(days=o)).strftime("%Y-%m-%d"))
                libres = [e for e in infx_grupos.get(alt, []) if e[0] not in usados and e[1] > 0]
                nuevos = emparejar_por_guia(pendientes, libres)
                hechos_p = {p for p, _, _ in nuevos}
                ya = {e[0] for _, _, e in nuevos}
                sin_guia = [x for x in pendientes if not x[4]]
                libres_sg = [e for e in libres if e[0] not in ya and e[6] not in guias_mirai]
                nuevos += emparejar(sin_guia, libres_sg)
                pares += nuevos
                usados.update(e[0] for _, _, e in nuevos)
                hechos_p |= {p for p, _, _ in nuevos}
                pendientes = [x for x in pendientes if x[0] not in hechos_p]
            for prod_id, t_id, (num_sec, peso, hora_ing, registrador, _trans, _bins, _guia) in pares:
                cur.execute("UPDATE cosecha SET num_ficha = %s, peso = %s WHERE id_cosecha = %s", (num_sec, peso, prod_id))
                usados.add(num_sec)
                asignados_tot.add(prod_id)
                cur.execute("""UPDATE cosecha_transporte SET hora_ingreso = COALESCE(NULLIF(%s, ''), hora_ingreso),
                               recibido_por = COALESCE(NULLIF(%s, ''), recibido_por) WHERE id_cosecha_transporte = %s""",
                            (hora_ing, registrador, t_id))
                p1 += 1

        # 30-dic-2026: la ficha con N. de guia que no encontro su recepcion con SU orden se busca por la
        # guia en la misma empresa y dias. Si la planta registro esa guia con OTRA orden, manda la planta:
        # se corrige la orden de la ficha (el buscador ofrecia ordenes cerradas de junio, p. ej. 4.1
        # 445574 en vez de 457204, y esas fichas nunca se sincronizaban).
        for r in modulo:
            prod_id, t_id, guia = r[4], r[0], limpiar_guia(r[10])
            if str(r[6] or "").strip() or prod_id in asignados_tot or not guia:
                continue
            empresa, f = (r[2] or "").strip().upper(), datetime.strptime(str(r[3]), "%Y-%m-%d")
            hallado = None
            for o in OFFSETS:
                dia = (f + timedelta(days=o)).strftime("%Y-%m-%d")
                for (oc, emp, d), lista in infx_grupos.items():
                    if emp == empresa and d == dia:
                        e = next((e for e in lista if e[6] == guia and e[0] not in usados and e[1] > 0), None)
                        if e:
                            hallado = (oc, e)
                            break
                if hallado:
                    break
            if not hallado:
                continue
            oc, (num_sec, peso, hora_ing, registrador, *_resto) = hallado
            cur.execute("""SELECT lote, variedad FROM lote_informix WHERE ocult_cod_ocult = %s
                           ORDER BY id_lote_informix DESC LIMIT 1""", (oc,))
            li = cur.fetchone() or (None, None)
            cur.execute("""UPDATE cosecha SET orden_cultivo = %s, lote = COALESCE(%s, lote), variedad = COALESCE(%s, variedad),
                           num_ficha = %s, peso = %s WHERE id_cosecha = %s""",
                        (oc, li[0], li[1], num_sec, peso, prod_id))
            log.warning("sync_cosecha: ficha %s guia %s tenia la orden %s; la planta la registro con %s",
                        t_id, guia, (r[5] or "").strip(), oc)
            usados.add(num_sec)
            asignados_tot.add(prod_id)
            cur.execute("""UPDATE cosecha_transporte SET hora_ingreso = COALESCE(NULLIF(%s, ''), hora_ingreso),
                           recibido_por = COALESCE(NULLIF(%s, ''), recibido_por) WHERE id_cosecha_transporte = %s""",
                        (hora_ing, registrador, t_id))
            p1 += 1
        conn.commit()

        # PASO 2
        cur.execute(f"""
            SELECT t.id_cosecha_transporte, t.placa, p.num_ficha, t.hora_ingreso
            FROM cosecha_transporte t JOIN cosecha p ON p.id_cosecha_transporte = t.id_cosecha_transporte
            WHERE t.estado = ANY(%s) {filtro_id} {filtro_edad}
              AND NOT EXISTS (SELECT 1 FROM pesaje pz JOIN cosecha c2 ON c2.id_cosecha = pz.id_cosecha
                              WHERE c2.id_cosecha_transporte = t.id_cosecha_transporte AND pz.estado = 'ACTIVO')
              AND p.num_ficha IS NOT NULL AND p.num_ficha != ''
              AND NOT EXISTS (SELECT 1 FROM cosecha p2 WHERE p2.id_cosecha_transporte = t.id_cosecha_transporte
                              AND (p2.num_ficha IS NULL OR p2.num_ficha = ''))
            ORDER BY t.id_cosecha_transporte""", params)
        p2, hechos = 0, set()
        for t_id, _placa, num_ficha, hora_previa in cur.fetchall():
            num_ficha = (num_ficha or "").strip()
            if t_id in hechos or num_ficha not in infx_data:
                continue
            fmov_iso, hora_ing, registrador = infx_data[num_ficha]
            llegada = hora_ampm_a_datetime(fmov_iso, hora_ing or hora_previa)
            cur.execute("""UPDATE cosecha_transporte SET estado = 'Recibido', fecha_creacion = %s,
                           hora_ingreso = COALESCE(NULLIF(%s, ''), hora_ingreso),
                           recibido_por = COALESCE(NULLIF(%s, ''), recibido_por),
                           fecha_salida = COALESCE(%s, fecha_salida)
                           WHERE id_cosecha_transporte = %s""",
                        (fmov_iso, hora_ing or None, registrador or None,
                         (llegada - timedelta(hours=4)) if llegada else None, t_id))
            hechos.add(t_id)
            p2 += 1
        conn.commit()
    log.info("sync_cosecha: %s asignados, %s recibidos", p1, p2)
    return {"asignados": p1, "recibidos": p2}
