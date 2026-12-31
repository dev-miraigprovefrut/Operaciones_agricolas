"""Lecturas que Operaciones Agricolas comparte con otros modulos de MirAI.

Mantenimiento (servicio multiempresa) toma de aqui, para Nintanga, los
OPERADORES de equipo (tractoristas) y las UBICACIONES (proyectos/fincas): son
datos de esta area operativa. En otras empresas esa fuente sera Produccion.

Solo lectura y solo con sesion valida del HUB (no exige acceso a este modulo).
El nombre de cada persona sale del maestro Personas, no se guarda aqui.
"""
from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..auth import Usuario, sesion_mirai
from ..clients import personas
from ..comun import estado_api
from ..config import settings
from ..database import get_db
from ..models import Proyecto, Tractorista

router = APIRouter(prefix="/api/compartido", tags=["compartido"])


def _nombre(p: dict | None) -> str:
    """NOMBRES APELLIDOS (como se muestran en Mantenimiento)."""
    if not p:
        return ""
    partes = [p.get("primer_nombre"), p.get("segundo_nombre"), p.get("apellido_paterno"), p.get("apellido_materno")]
    return " ".join(x.strip() for x in partes if x and x.strip()).upper()


@router.get("/operadores")
def operadores(db: Session = Depends(get_db), user: Usuario = Depends(sesion_mirai)):
    """Tractoristas activos de la empresa del modulo (Nintanga)."""
    filas = list(db.scalars(select(Tractorista).where(Tractorista.estado == "ACTIVO")))
    gente = personas.lote([t.id_persona for t in filas], user.token)
    out = [{"cedula": t.cedula, "id_persona": t.id_persona, "nombre": _nombre(gente.get(t.id_persona)) or t.cedula,
            "funcion": "TRACTORISTA", "estado": "ACTIVO", "numero_empresa": settings.NUMERO_EMPRESA}
           for t in filas]
    return sorted(out, key=lambda r: r["nombre"])


_BODEGA_REPUESTOS = "15"


@router.get("/costo-repuestos")
def costo_repuestos(codigos: str, _: Usuario = Depends(sesion_mirai)):
    """Costo promedio de bodega en Jireh (saeprbo.prbo_uco_prod) de los repuestos pedidos, de la empresa
    del modulo (10-dic-2026: Mantenimiento lo usa al cerrar una OT; el precio queda editable alla).
    codigos = 'RFIL0212,SLUB0012' (max 50). Por codigo se toma la bodega con disponible (la de mas
    stock); si ninguna tiene, la de REPUESTOS; si no, cualquiera con costo."""
    from fastapi import HTTPException
    from ..sync.informix import ejecutar_query
    lista = sorted({c.strip().upper() for c in (codigos or "").split(",") if c.strip()})[:50]
    if not lista or any(len(c) > 30 for c in lista):
        return {}
    empresa = int(settings.NUMERO_EMPRESA)
    marcas = ",".join("?" * len(lista))
    try:
        filas = ejecutar_query(
            f"SELECT b.prbo_cod_prod, b.prbo_cod_bode, b.prbo_dis_prod, b.prbo_uco_prod, p.prod_nom_prod "
            f"FROM saeprbo b, OUTER saeprod p WHERE b.prbo_cod_empr = {empresa} AND p.prod_cod_empr = b.prbo_cod_empr "
            f"AND p.prod_cod_prod = b.prbo_cod_prod AND b.prbo_cod_prod IN ({marcas})", lista)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(503, f"Jireh no responde en este momento ({type(e).__name__})")
    num = lambda v: float(v) if v not in (None, "") else 0.0  # noqa: E731
    por: dict = {}
    for cod, bode, dis, uco, nom in filas:
        por.setdefault(cod.upper(), []).append({"bodega": bode, "disponible": num(dis), "costo": num(uco), "nombre": nom})
    out = {}
    for cod, rs in por.items():
        con = [r for r in rs if r["costo"] > 0]
        if not con:
            continue
        elegido = (max((r for r in con if r["disponible"] > 0), key=lambda r: r["disponible"], default=None)
                   or next((r for r in con if r["bodega"] == _BODEGA_REPUESTOS), None) or con[0])
        out[cod] = {"costo": round(elegido["costo"], 4), "bodega": elegido["bodega"],
                    "disponible": elegido["disponible"], "nombre": elegido["nombre"] or ""}
    return out


# Empresas del grupo que estan en Jireh (Nutriplus 1000 no esta)
_EMPRESAS_JIREH = {182, 192, 222}


@router.get("/buscar-repuestos")
def buscar_repuestos(texto: str, empresa: int, _: Usuario = Depends(sesion_mirai)):
    """Busca articulos de BODEGA en Jireh por codigo o nombre, de la empresa pedida (31-dic-2026:
    Mantenimiento, al agregar un repuesto al cerrar una OT, sugiere el articulo y pone su costo
    promedio). Solo lectura. Cada palabra debe estar en el codigo o en el nombre. Por articulo se
    elige la bodega igual que en costo-repuestos (la de mas disponible; si no, REPUESTOS; si no,
    cualquiera con costo). Devuelve hasta 30: [{codigo, nombre, costo, bodega, disponible}]."""
    from fastapi import HTTPException
    from ..sync.informix import ejecutar_query
    if empresa not in _EMPRESAS_JIREH:
        raise HTTPException(400, "Esa empresa no tiene bodega en Jireh")
    limpio = "".join(ch for ch in (texto or "").upper() if ch not in "%_\\'\"")
    palabras = [p for p in limpio.split() if len(p) >= 2][:4]
    if not palabras or sum(len(p) for p in palabras) < 3:
        return []
    cond = " AND ".join(["(UPPER(p.prod_nom_prod) LIKE ? OR UPPER(p.prod_cod_prod) LIKE ?)"] * len(palabras))
    params: list = []
    for p in palabras:
        params += [f"%{p}%", f"%{p}%"]
    try:
        filas = ejecutar_query(
            f"SELECT FIRST 400 b.prbo_cod_prod, p.prod_nom_prod, b.prbo_cod_bode, b.prbo_dis_prod, b.prbo_uco_prod "
            f"FROM saeprod p, saeprbo b WHERE p.prod_cod_empr = {int(empresa)} AND b.prbo_cod_empr = p.prod_cod_empr "
            f"AND b.prbo_cod_prod = p.prod_cod_prod AND {cond}", params)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(503, f"Jireh no responde en este momento ({type(e).__name__})")
    num = lambda v: float(v) if v not in (None, "") else 0.0  # noqa: E731
    por: dict = {}
    for cod, nom, bode, dis, uco in filas:
        por.setdefault(cod.upper(), []).append({"bodega": bode, "disponible": num(dis), "costo": num(uco), "nombre": nom or ""})
    out = []
    for cod, rs in por.items():
        con = [r for r in rs if r["costo"] > 0]
        elegido = ((max((r for r in con if r["disponible"] > 0), key=lambda r: r["disponible"], default=None)
                    or next((r for r in con if r["bodega"] == _BODEGA_REPUESTOS), None) or (con[0] if con else None))
                   or max(rs, key=lambda r: r["disponible"]))
        out.append({"codigo": cod, "nombre": elegido["nombre"] or rs[0]["nombre"], "costo": round(elegido["costo"], 4),
                    "bodega": elegido["bodega"], "disponible": elegido["disponible"]})
    out.sort(key=lambda r: (r["disponible"] <= 0, r["costo"] <= 0, r["nombre"]))
    return out[:30]


@router.get("/ubicaciones")
def ubicaciones(db: Session = Depends(get_db), _: Usuario = Depends(sesion_mirai)):
    """Proyectos (fincas) de la empresa del modulo."""
    return [{"id": p.id, "nombre": p.nombre, "tipo": p.tipo, "estado": estado_api(p.estado),
             "numero_empresa": settings.NUMERO_EMPRESA}
            for p in db.scalars(select(Proyecto).order_by(Proyecto.nombre))]
