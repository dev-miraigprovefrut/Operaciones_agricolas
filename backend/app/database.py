"""Conexion a mirai_core (esquema operaciones_agricolas). Los horometros se piden
a la API de Mantenimiento (ver routers/tractores._horas)."""
from sqlalchemy import create_engine
from sqlalchemy.orm import declarative_base, sessionmaker

from .config import settings

engine = create_engine(
    settings.database_url,
    pool_size=5, max_overflow=5, pool_pre_ping=True, pool_recycle=300,
    connect_args={"connect_timeout": 5, "options": f"-c search_path={settings.DB_SCHEMA},public"},
)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
