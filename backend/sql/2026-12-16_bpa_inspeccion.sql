-- Migracion 16-dic-2026: checklist de BPAs (Registrar > BPAs).
-- Idempotente: se puede correr varias veces. Solo SQL nuevo (ver tambien 01_schema.sql).
CREATE SCHEMA IF NOT EXISTS operaciones_agricolas;
SET search_path TO operaciones_agricolas;
BEGIN;

-- ------------------------------------------ BPAs: checklist (16-dic-2026)
-- Un checklist = 8 puntos "cumple" + observaciones. Si algo no se cumple, cada
-- persona que lo incumplio es una fila de bpa_reporte ligada a este checklist
-- (con sus puntos, observacion y fotos en bpa_reporte_foto).
CREATE TABLE IF NOT EXISTS bpa_inspeccion (
    id_bpa_inspeccion            BIGSERIAL    PRIMARY KEY,
    tenant_id                    BIGINT       NOT NULL DEFAULT 1,
    numero_empresa               VARCHAR(10)  NOT NULL DEFAULT '222',
    fecha                        TIMESTAMP    NOT NULL DEFAULT now(),
    cumple_alimentos_lote        BOOLEAN      NOT NULL DEFAULT true,
    cumple_cofia                 BOOLEAN      NOT NULL DEFAULT true,
    cumple_accesorios            BOOLEAN      NOT NULL DEFAULT true,
    cumple_guantes_herramientas  BOOLEAN      NOT NULL DEFAULT true,
    cumple_higiene               BOOLEAN      NOT NULL DEFAULT true,
    cumple_gavetas               BOOLEAN      NOT NULL DEFAULT true,
    cumple_herramientas_limpieza BOOLEAN      NOT NULL DEFAULT true,
    cumple_chimbuzos             BOOLEAN      NOT NULL DEFAULT true,
    observaciones                TEXT,
    cliente_id                   VARCHAR(40),            -- id del celular (reintentos sin internet)
    creado_por                   VARCHAR(150) NOT NULL,  -- login HUB de quien reporta
    fecha_creacion               TIMESTAMP    NOT NULL DEFAULT now(),
    estado                       VARCHAR(10)  NOT NULL DEFAULT 'ACTIVO',
    anulado_por                  VARCHAR(150),
    fecha_anulacion              TIMESTAMP,
    CONSTRAINT ck_bpa_inspeccion_estado CHECK (estado IN ('ACTIVO', 'INACTIVO'))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_bpa_inspeccion_cliente ON bpa_inspeccion (cliente_id) WHERE cliente_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_bpa_inspeccion_fecha ON bpa_inspeccion (fecha);

ALTER TABLE bpa_reporte ADD COLUMN IF NOT EXISTS id_bpa_inspeccion BIGINT REFERENCES bpa_inspeccion (id_bpa_inspeccion);  -- NULL = reporte suelto (anterior al checklist)
ALTER TABLE bpa_reporte ADD COLUMN IF NOT EXISTS falta_gavetas BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE bpa_reporte ADD COLUMN IF NOT EXISTS falta_herramientas_limpieza BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE bpa_reporte ADD COLUMN IF NOT EXISTS falta_chimbuzos BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS ix_bpa_reporte_inspeccion ON bpa_reporte (id_bpa_inspeccion);

COMMIT;

-- 16-dic-2026 (tarde): el checklist se hace por proyecto (Catalogos > Proyectos)
ALTER TABLE bpa_inspeccion ADD COLUMN IF NOT EXISTS id_proyecto BIGINT REFERENCES proyecto (id_proyecto);
CREATE INDEX IF NOT EXISTS ix_bpa_inspeccion_proyecto ON bpa_inspeccion (id_proyecto);
