-- =========================================================
-- MIGRACIÓN v6: índices para consultas por usuario/periodo y por cuenta
-- Ejecutar UNA vez sobre una base existente:
--   mysql -u root -p gestor_financiero < database/migracion_v6_indices.sql
-- =========================================================

-- Casi todas las consultas filtran por usuario_id + anio + mes.
ALTER TABLE movimientos ADD INDEX idx_usuario_anio_mes (usuario_id, anio, mes);

-- El cálculo de saldos de cuentas filtra por estas columnas
-- (las FK ya crean un índice simple; estos compuestos cubren también estado).
ALTER TABLE movimientos ADD INDEX idx_cuenta_estado (cuenta_id, estado);
ALTER TABLE movimientos ADD INDEX idx_cuenta_origen_estado (cuenta_origen_id, estado);
ALTER TABLE movimientos ADD INDEX idx_cuenta_destino_estado (cuenta_destino_id, estado);
ALTER TABLE movimiento_detalles ADD INDEX idx_detalle_cuenta_estado (cuenta_id, estado);

-- El índice antiguo (anio, mes) queda cubierto por el nuevo y puede eliminarse:
-- ALTER TABLE movimientos DROP INDEX idx_anio_mes;
