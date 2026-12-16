"""BPAs (Buenas Practicas Agricolas): reporte de irregularidades del personal
de Nintanga en campo. La persona se elige del maestro Personas (solo se guarda
su id_persona y cedula); la fecha la pone el sistema. La foto llega en el mismo
envio (base64) para que el registro funcione igual sin internet (cola del
celular)."""
import base64
import binascii
import io
import logging
import uuid
from datetime import date, datetime, timedelta
from typing import List, Optional

import boto3
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..auth import Usuario, requiere
from ..clients import personas
from ..config import settings
from ..database import get_db
from .tractores import _fecha_evento

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/bpas")
_s3 = boto3.client("s3", **settings.aws_kwargs())
S3_CARPETA = "bpas"

# 16-dic-2026: pestanas propias (Configuraciones): registrar_bpas llena el checklist, reportes_bpas lo revisa
ESCRIBIR = requiere("registrar_bpas")
LEER = requiere("registrar_bpas", "reportes_bpas")

# Los 8 puntos del checklist (mismo orden que el formulario). En bpa_inspeccion
# cada punto es cumple_<clave>; en bpa_reporte (incumplimiento por persona) falta_<clave>.
PUNTOS = {
    "alimentos_lote": "Alimentos dentro del lote",
    "cofia": "Uso de cofia",
    "accesorios": "Uso de accesorios personales",
    "guantes_herramientas": "Estado de guantes y herramientas",
    "higiene": "Higiene personal",
    "gavetas": "Limpieza y desinfección de gavetas",
    "herramientas_limpieza": "Limpieza y desinfección de herramientas",
    "chimbuzos": "Limpieza y desinfección de chimbuzos",
}
FALTAS = {f"falta_{k}": t for k, t in PUNTOS.items()}


def _personal() -> list[dict]:
    try:
        gente = personas.catalogo_empresa()
    except personas.PersonasError as e:
        raise HTTPException(502, e.detalle)
    return [e for e in gente if e.get("activo") and e.get("cedula")]


@router.get("/personal")
def personal(_: Usuario = Depends(LEER)):
    """Personal ACTIVO de Nintanga (maestro Personas) para elegir a quien se reporta."""
    out = [{"id_persona": e.get("id_persona"), "cedula": e["cedula"], "nombre": e.get("nombre_completo") or "",
            "cargo": e.get("cargo_nombre") or ""} for e in _personal()]
    return sorted(out, key=lambda e: e["nombre"])


@router.get("/faltas")
def faltas(_: Usuario = Depends(LEER)):
    return [{"clave": k, "texto": v} for k, v in FALTAS.items()]


class BpaIn(BaseModel):
    cedula: str = Field(min_length=5, max_length=20)
    falta_alimentos_lote: bool = False
    falta_cofia: bool = False
    falta_accesorios: bool = False
    falta_guantes_herramientas: bool = False
    falta_higiene: bool = False
    falta_gavetas: bool = False
    falta_herramientas_limpieza: bool = False
    falta_chimbuzos: bool = False
    observaciones: Optional[str] = Field(None, max_length=2000)
    imagenes: List[str] = Field(default_factory=list, max_length=10)   # data URLs (jpeg comprimido en el celular)
    cliente_id: Optional[str] = Field(None, max_length=40)            # reintentos de la cola offline
    fecha: Optional[datetime] = None                                  # hora real si se hizo sin internet


def _subir(imagen: str, carpeta: str = S3_CARPETA) -> str:
    if len(imagen) > 6_000_000:
        raise HTTPException(413, "Foto demasiado grande")
    cab, _, datos = imagen.partition(",")
    tipo = "image/png" if "png" in cab else "image/webp" if "webp" in cab else "image/jpeg"
    try:
        binario = base64.b64decode(datos or cab, validate=True)
    except (binascii.Error, ValueError) as e:
        raise HTTPException(400, "Imagen invalida") from e
    key = f"{carpeta}/{uuid.uuid4().hex}.{tipo.split('/')[1].replace('jpeg', 'jpg')}"
    try:
        _s3.upload_fileobj(io.BytesIO(binario), settings.S3_BUCKET, key, ExtraArgs={"ContentType": tipo})
    except Exception as e:  # noqa: BLE001
        logger.exception("S3 upload (bpa)")
        raise HTTPException(502, "Error subiendo la foto") from e
    return key


def _ya(db: Session, cliente_id: Optional[str]):
    if not cliente_id:
        return None
    return db.execute(text("SELECT id_bpa_reporte FROM bpa_reporte WHERE cliente_id = :c"), {"c": cliente_id}).scalar()


@router.post("")
def crear(data: BpaIn, db: Session = Depends(get_db), user: Usuario = Depends(ESCRIBIR)):
    ya = _ya(db, data.cliente_id)
    if ya:
        return {"id": ya, "message": "Reporte BPA registrado"}
    marcadas = [k for k in FALTAS if getattr(data, k)]
    if not marcadas:
        raise HTTPException(400, "Seleccione al menos una falta")
    cedula = data.cedula.strip()
    persona = next((e for e in _personal() if e["cedula"] == cedula), None)
    if persona is None:
        raise HTTPException(404, "La persona no está en el personal activo de Nintanga")
    id_persona = persona.get("id_persona")
    if not id_persona:
        p = personas.por_cedula(cedula)
        id_persona = p and p.get("id_persona")
    keys = [_subir(i) for i in data.imagenes if i]
    try:
        row = db.execute(text(f"""
            INSERT INTO bpa_reporte (id_persona, cedula, fecha, {', '.join(FALTAS)}, observaciones,
                                     cliente_id, creado_por)
            VALUES (:id_persona, :cedula, :fecha, {', '.join(':' + k for k in FALTAS)}, :obs,
                    :cliente_id, :creado_por)
            RETURNING id_bpa_reporte"""), {
            "id_persona": id_persona, "cedula": cedula, "fecha": _fecha_evento(data.fecha),
            **{k: getattr(data, k) for k in FALTAS}, "obs": (data.observaciones or "").strip() or None,
            "cliente_id": data.cliente_id, "creado_por": user.username}).scalar()
        for k in keys:
            db.execute(text("INSERT INTO bpa_reporte_foto (id_bpa_reporte, s3_key) VALUES (:id, :k)"),
                       {"id": row, "k": k})
        db.commit()
    except IntegrityError:       # el mismo envio llego dos veces a la vez
        db.rollback()
        ya = _ya(db, data.cliente_id)
        if not ya:
            raise
        return {"id": ya, "message": "Reporte BPA registrado"}
    return {"id": row, "message": "Reporte BPA registrado"}


# ------------------------------------------------------------------ checklist
class IncumplimientoIn(BaseModel):
    cedula: str = Field(min_length=5, max_length=20)
    faltas: List[str] = Field(min_length=1)       # claves de PUNTOS que esta persona incumplio
    observaciones: Optional[str] = Field(None, max_length=2000)
    imagenes: List[str] = Field(default_factory=list, max_length=10)


class InspeccionIn(BaseModel):
    id_proyecto: int                               # proyecto del catalogo (Catalogos > Proyectos)
    cumple: dict[str, bool]                        # clave de PUNTOS -> True si cumple (los 8)
    observaciones: Optional[str] = Field(None, max_length=2000)
    incumplimientos: List[IncumplimientoIn] = Field(default_factory=list, max_length=60)
    cliente_id: Optional[str] = Field(None, max_length=40)
    fecha: Optional[datetime] = None


def _ya_inspeccion(db: Session, cliente_id: Optional[str]):
    if not cliente_id:
        return None
    return db.execute(text("SELECT id_bpa_inspeccion FROM bpa_inspeccion WHERE cliente_id = :c"),
                      {"c": cliente_id}).scalar()


def _validar_inspeccion(data: InspeccionIn) -> list[str]:
    """Devuelve los puntos que NO se cumplen; 400 si el checklist es inconsistente."""
    if set(data.cumple) != set(PUNTOS):
        raise HTTPException(400, "Responda los 8 puntos del checklist")
    no_cumple = [k for k in PUNTOS if not data.cumple[k]]
    vistas, cubiertos = set(), set()
    for inc in data.incumplimientos:
        ced = inc.cedula.strip()
        if ced in vistas:
            raise HTTPException(400, f"La persona {ced} está repetida")
        vistas.add(ced)
        for k in inc.faltas:
            if k not in PUNTOS:
                raise HTTPException(400, f"Punto desconocido: {k}")
            if data.cumple[k]:
                raise HTTPException(400, f"«{PUNTOS[k]}» está marcado como cumple; no puede tener personas")
        cubiertos.update(inc.faltas)
    # 16-dic-2026: un punto que no se cumple NO exige persona (puede ser algo general del lote)
    return no_cumple


@router.post("/inspeccion")
def crear_inspeccion(data: InspeccionIn, db: Session = Depends(get_db), user: Usuario = Depends(ESCRIBIR)):
    """Checklist BPA con sus incumplimientos por persona (y fotos), todo en UNA transaccion.
    Idempotente por cliente_id (reintentos de la cola del celular)."""
    ya = _ya_inspeccion(db, data.cliente_id)
    if ya:
        return {"id": ya, "message": "Checklist BPA registrado"}
    _validar_inspeccion(data)
    if not db.execute(text("SELECT 1 FROM proyecto WHERE id_proyecto = :p AND estado = 'ACTIVO'"), {"p": data.id_proyecto}).first():
        raise HTTPException(400, "Seleccione un proyecto activo")
    personal = {e["cedula"]: e for e in _personal()} if data.incumplimientos else {}
    resueltas = []
    for inc in data.incumplimientos:
        ced = inc.cedula.strip()
        persona = personal.get(ced)
        if persona is None:
            raise HTTPException(404, f"La persona {ced} no está en el personal activo de Nintanga")
        id_persona = persona.get("id_persona")
        if not id_persona:
            p = personas.por_cedula(ced)
            id_persona = p and p.get("id_persona")
        resueltas.append((inc, ced, id_persona))
    fotos = [[_subir(i) for i in inc.imagenes if i] for inc, _, _ in resueltas]
    fecha = _fecha_evento(data.fecha)
    try:
        id_insp = db.execute(text(f"""
            INSERT INTO bpa_inspeccion (id_proyecto, fecha, {', '.join('cumple_' + k for k in PUNTOS)}, observaciones, cliente_id, creado_por)
            VALUES (:proyecto, :fecha, {', '.join(':c_' + k for k in PUNTOS)}, :obs, :cliente_id, :creado_por)
            RETURNING id_bpa_inspeccion"""), {
            "proyecto": data.id_proyecto, "fecha": fecha, **{"c_" + k: bool(data.cumple[k]) for k in PUNTOS},
            "obs": (data.observaciones or "").strip() or None, "cliente_id": data.cliente_id,
            "creado_por": user.username}).scalar()
        for (inc, ced, id_persona), keys in zip(resueltas, fotos):
            id_rep = db.execute(text(f"""
                INSERT INTO bpa_reporte (id_bpa_inspeccion, id_persona, cedula, fecha, {', '.join(FALTAS)},
                                         observaciones, creado_por)
                VALUES (:insp, :id_persona, :cedula, :fecha, {', '.join(':' + k for k in FALTAS)}, :obs, :creado_por)
                RETURNING id_bpa_reporte"""), {
                "insp": id_insp, "id_persona": id_persona, "cedula": ced, "fecha": fecha,
                **{k: (k[len("falta_"):] in inc.faltas) for k in FALTAS},
                "obs": (inc.observaciones or "").strip() or None, "creado_por": user.username}).scalar()
            for k in keys:
                db.execute(text("INSERT INTO bpa_reporte_foto (id_bpa_reporte, s3_key) VALUES (:id, :k)"),
                           {"id": id_rep, "k": k})
        db.commit()
    except IntegrityError:       # el mismo envio llego dos veces a la vez
        db.rollback()
        ya = _ya_inspeccion(db, data.cliente_id)
        if not ya:
            raise
        return {"id": ya, "message": "Checklist BPA registrado"}
    return {"id": id_insp, "message": "Checklist BPA registrado"}


@router.get("/inspeccion")
def listar_inspecciones(desde: Optional[date] = None, hasta: Optional[date] = None,
                        db: Session = Depends(get_db), _: Usuario = Depends(LEER)):
    """Checklists ACTIVOS del rango, cada uno con sus 8 puntos y sus incumplimientos por persona."""
    hasta = hasta or date.today()
    desde = desde or hasta - timedelta(days=30)
    params = {"desde": desde, "hasta": hasta + timedelta(days=1)}
    cab = db.execute(text(f"""
        SELECT i.id_bpa_inspeccion, i.fecha, {', '.join('i.cumple_' + k for k in PUNTOS)}, i.observaciones, i.creado_por,
               i.id_proyecto, p.nombre AS proyecto
        FROM bpa_inspeccion i LEFT JOIN proyecto p ON p.id_proyecto = i.id_proyecto
        WHERE i.estado = 'ACTIVO' AND i.fecha >= :desde AND i.fecha < :hasta
        ORDER BY i.fecha DESC, i.id_bpa_inspeccion DESC LIMIT 1000"""), params).mappings().all()
    ids = [c["id_bpa_inspeccion"] for c in cab]
    reps = db.execute(text(f"""
        SELECT b.id_bpa_reporte, b.id_bpa_inspeccion, b.cedula, {', '.join('b.' + k for k in FALTAS)}, b.observaciones,
               (SELECT array_agg(f.s3_key ORDER BY f.id_bpa_reporte_foto) FROM bpa_reporte_foto f
                 WHERE f.id_bpa_reporte = b.id_bpa_reporte) AS fotos
        FROM bpa_reporte b WHERE b.estado = 'ACTIVO' AND b.id_bpa_inspeccion = ANY(:ids)
        ORDER BY b.id_bpa_reporte"""), {"ids": ids}).mappings().all() if ids else []
    try:
        nombres = {e["cedula"]: e.get("nombre_completo") or "" for e in _personal()} if reps else {}
    except HTTPException:
        nombres = {}
    por_insp: dict[int, list] = {}
    for r in reps:
        por_insp.setdefault(r["id_bpa_inspeccion"], []).append({
            "id": r["id_bpa_reporte"], "cedula": r["cedula"], "nombre": nombres.get(r["cedula"], ""),
            "faltas": [k[len("falta_"):] for k in FALTAS if r[k]],
            "faltas_texto": [FALTAS[k] for k in FALTAS if r[k]],
            **{k: bool(r[k]) for k in FALTAS},
            "observaciones": r["observaciones"] or "",
            "fotos": [f"/api/bpas/foto/{k}" for k in (r["fotos"] or [])]})
    return [{
        "id": c["id_bpa_inspeccion"], "fecha": c["fecha"], "creado_por": c["creado_por"],
        "id_proyecto": c["id_proyecto"], "proyecto": c["proyecto"] or "",
        "observaciones": c["observaciones"] or "",
        "puntos": [{"clave": k, "texto": t, "cumple": bool(c["cumple_" + k])} for k, t in PUNTOS.items()],
        "incumplimientos": por_insp.get(c["id_bpa_inspeccion"], [])} for c in cab]


@router.delete("/inspeccion/{id_inspeccion}")
def anular_inspeccion(id_inspeccion: int, db: Session = Depends(get_db),
                      user: Usuario = Depends(requiere("reportes_bpas"))):
    """Anula el checklist y todos sus incumplimientos (quedan como INACTIVO)."""
    r = db.execute(text("UPDATE bpa_inspeccion SET estado = 'INACTIVO', anulado_por = :u, fecha_anulacion = now() "
                        "WHERE id_bpa_inspeccion = :id AND estado = 'ACTIVO'"), {"id": id_inspeccion, "u": user.username})
    if not r.rowcount:
        raise HTTPException(404, "Checklist no encontrado")
    db.execute(text("UPDATE bpa_reporte SET estado = 'INACTIVO', anulado_por = :u, fecha_anulacion = now() "
                    "WHERE id_bpa_inspeccion = :id AND estado = 'ACTIVO'"), {"id": id_inspeccion, "u": user.username})
    db.commit()
    return {"ok": True}


@router.get("")
def listar(desde: Optional[date] = None, hasta: Optional[date] = None, cedula: Optional[str] = None,
           db: Session = Depends(get_db), _: Usuario = Depends(LEER)):
    hasta = hasta or date.today()
    desde = desde or hasta - timedelta(days=30)
    filtro, params = "", {"desde": desde, "hasta": hasta + timedelta(days=1)}
    if cedula:
        filtro, params["cedula"] = "AND b.cedula = :cedula", cedula.strip()
    rows = db.execute(text(f"""
        SELECT b.id_bpa_reporte, b.id_persona, b.cedula, b.fecha, {', '.join('b.' + k for k in FALTAS)},
               b.observaciones, b.creado_por, b.id_bpa_inspeccion,
               (SELECT array_agg(f.s3_key ORDER BY f.id_bpa_reporte_foto) FROM bpa_reporte_foto f
                 WHERE f.id_bpa_reporte = b.id_bpa_reporte) AS fotos
        FROM bpa_reporte b WHERE b.estado = 'ACTIVO' AND b.fecha >= :desde AND b.fecha < :hasta {filtro}
        ORDER BY b.fecha DESC LIMIT 2000"""), params).mappings().all()
    try:
        nombres = {e["cedula"]: e.get("nombre_completo") or "" for e in _personal()}
    except HTTPException:
        nombres = {}
    out = []
    for r in rows:
        out.append({
            "id": r["id_bpa_reporte"], "cedula": r["cedula"], "nombre": nombres.get(r["cedula"], ""),
            "fecha": r["fecha"], "faltas": [FALTAS[k] for k in FALTAS if r[k]],
            **{k: bool(r[k]) for k in FALTAS}, "observaciones": r["observaciones"] or "",
            "fotos": [f"/api/bpas/foto/{k}" for k in (r["fotos"] or [])],
            "creado_por": r["creado_por"], "id_inspeccion": r["id_bpa_inspeccion"]})
    return out


@router.get("/foto/{key:path}")
def ver_foto(key: str, _: Usuario = Depends(LEER)):
    if not key.startswith(f"{S3_CARPETA}/") or ".." in key:
        raise HTTPException(400, "Ruta invalida")
    try:
        obj = _s3.get_object(Bucket=settings.S3_BUCKET, Key=key)
    except Exception:  # noqa: BLE001
        raise HTTPException(404, "Foto no encontrada")
    return StreamingResponse(obj["Body"], media_type=obj.get("ContentType") or "image/jpeg",
                             headers={"Cache-Control": "private, max-age=86400"})


@router.delete("/{id_bpa}")
def anular(id_bpa: int, db: Session = Depends(get_db), user: Usuario = Depends(requiere("reportes_bpas"))):
    """Anula un reporte cargado por error (queda en la base como INACTIVO)."""
    r = db.execute(text("UPDATE bpa_reporte SET estado = 'INACTIVO', anulado_por = :u, fecha_anulacion = now() "
                        "WHERE id_bpa_reporte = :id AND estado = 'ACTIVO'"), {"id": id_bpa, "u": user.username})
    if not r.rowcount:
        raise HTTPException(404, "Reporte no encontrado")
    db.commit()
    return {"ok": True}
