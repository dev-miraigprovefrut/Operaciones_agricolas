"""Checklist de limpieza y desinfeccion de gavetas, herramientas y chimbuzos.

Registro APARTE (no es de la ficha del camion ni de BPAs): lo llena el supervisor
antes de iniciar la cosecha del dia. La fecha la pone el sistema; las fotos llegan
en el mismo envio (base64) para que funcione igual sin internet (cola del celular).
"""
from datetime import date, datetime, timedelta
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..auth import Usuario, requiere
from ..comun import ahora_ecuador
from ..config import settings
from ..database import get_db
from .bpas import _s3, _subir
from .tractores import _fecha_evento

router = APIRouter(prefix="/api/limpieza-cosecha")
S3_CARPETA = "limpieza"

ESCRIBIR = requiere("registrar_cosecha")
LEER = requiere("registrar_cosecha", "reportes_cosecha", "reportes_seguridad")
PUNTOS = {
    "gavetas": "Limpieza y desinfección de gavetas",
    "herramientas": "Limpieza y desinfección de herramientas",
    "chimbuzos": "Limpieza y desinfección de chimbuzos",
}


class LimpiezaIn(BaseModel):
    gavetas: bool = False
    herramientas: bool = False
    chimbuzos: bool = False
    observaciones: Optional[str] = Field(None, max_length=2000)
    imagenes: List[str] = Field(default_factory=list, max_length=10)
    cliente_id: Optional[str] = Field(None, max_length=40)
    fecha: Optional[datetime] = None


def _ya(db: Session, cliente_id: Optional[str]):
    if not cliente_id:
        return None
    return db.execute(text("SELECT id_checklist_limpieza FROM checklist_limpieza WHERE cliente_id = :c"),
                      {"c": cliente_id}).scalar()


@router.post("")
def crear(data: LimpiezaIn, db: Session = Depends(get_db), user: Usuario = Depends(ESCRIBIR)):
    ya = _ya(db, data.cliente_id)
    if ya:
        return {"id": ya, "message": "Checklist registrado"}
    if not all(getattr(data, k) for k in PUNTOS) and not (data.observaciones or "").strip():
        raise HTTPException(400, "Lo que no se limpió debe explicarse en Observaciones")
    keys = [_subir(i, S3_CARPETA) for i in data.imagenes if i]
    try:
        nuevo = db.execute(text("""
            INSERT INTO checklist_limpieza (fecha, gavetas, herramientas, chimbuzos, observaciones, cliente_id, creado_por)
            VALUES (:fecha, :gavetas, :herramientas, :chimbuzos, :obs, :cliente_id, :creado_por)
            RETURNING id_checklist_limpieza"""), {
            "fecha": _fecha_evento(data.fecha), **{k: getattr(data, k) for k in PUNTOS},
            "obs": (data.observaciones or "").strip() or None, "cliente_id": data.cliente_id,
            "creado_por": user.username}).scalar()
        for k in keys:
            db.execute(text("INSERT INTO checklist_limpieza_foto (id_checklist_limpieza, s3_key) VALUES (:id, :k)"),
                       {"id": nuevo, "k": k})
        db.commit()
    except IntegrityError:       # el mismo envio llego dos veces a la vez
        db.rollback()
        ya = _ya(db, data.cliente_id)
        if not ya:
            raise
        return {"id": ya, "message": "Checklist registrado"}
    return {"id": nuevo, "message": "Checklist registrado"}


@router.get("/hoy")
def hecho_hoy(db: Session = Depends(get_db), user: Usuario = Depends(LEER)):
    """¿Este usuario ya hizo el checklist hoy? (se pide antes de la primera ficha de cosecha del dia)"""
    hoy = ahora_ecuador().date()
    n = db.execute(text("""SELECT count(*) FROM checklist_limpieza WHERE creado_por = :u AND estado = 'ACTIVO'
                           AND fecha >= :d AND fecha < :d1"""),
                   {"u": user.username, "d": hoy, "d1": hoy + timedelta(days=1)}).scalar()
    return {"hecho": bool(n), "fecha": hoy.isoformat()}


@router.get("")
def listar(desde: Optional[date] = None, hasta: Optional[date] = None,
           db: Session = Depends(get_db), _: Usuario = Depends(LEER)):
    hasta = hasta or ahora_ecuador().date()
    desde = desde or hasta - timedelta(days=30)
    rows = db.execute(text("""
        SELECT l.id_checklist_limpieza, l.fecha, l.gavetas, l.herramientas, l.chimbuzos, l.observaciones, l.creado_por,
               (SELECT array_agg(f.s3_key ORDER BY f.id_checklist_limpieza_foto) FROM checklist_limpieza_foto f
                 WHERE f.id_checklist_limpieza = l.id_checklist_limpieza) AS fotos
        FROM checklist_limpieza l
        WHERE l.estado = 'ACTIVO' AND l.fecha >= :desde AND l.fecha < :hasta
        ORDER BY l.fecha DESC LIMIT 2000"""), {"desde": desde, "hasta": hasta + timedelta(days=1)}).mappings().all()
    return [{"id": r["id_checklist_limpieza"], "fecha": r["fecha"], **{k: bool(r[k]) for k in PUNTOS},
             "observaciones": r["observaciones"] or "", "creado_por": r["creado_por"],
             "fotos": [f"/api/limpieza-cosecha/foto/{k}" for k in (r["fotos"] or [])]} for r in rows]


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


@router.delete("/{id_checklist}")
def anular(id_checklist: int, db: Session = Depends(get_db), user: Usuario = Depends(requiere("reportes_seguridad"))):
    r = db.execute(text("UPDATE checklist_limpieza SET estado = 'INACTIVO', anulado_por = :u, fecha_anulacion = now() "
                        "WHERE id_checklist_limpieza = :id AND estado = 'ACTIVO'"), {"id": id_checklist, "u": user.username})
    if not r.rowcount:
        raise HTTPException(404, "Checklist no encontrado")
    db.commit()
    return {"ok": True}
