-- =========================================================
-- MIGRACIÓN v7: Regularización de cuentas
-- Ejecutar UNA vez sobre una base existente:
--   mysql -u root -p gestor_financiero < database/migracion_v7_regularizacion.sql
-- =========================================================
-- Una regularización ajusta el saldo de UNA cuenta para que coincida con el
-- saldo real (banco, billetera, efectivo contado). Se guarda como un
-- movimiento con:
--   tipo_movimiento = 'regularizacion'
--   cuenta_id       = cuenta ajustada
--   monto           = diferencia (siempre positiva)
--   sentido         = 'ingreso' si el saldo real era mayor (suma a la cuenta)
--                     'salida'  si el saldo real era menor (resta a la cuenta)
--   estado          = 'pagado' (el ajuste es inmediato)
-- Cuenta como un movimiento más en los reportes: sentido 'ingreso' = ingreso,
-- 'salida' = gasto (dashboard, tasa de ahorro y totales por rango).

ALTER TABLE movimientos
  MODIFY COLUMN tipo_movimiento ENUM('ingreso','gasto','transferencia','regularizacion') NOT NULL,
  ADD COLUMN sentido ENUM('ingreso','salida') NULL AFTER tipo_movimiento;
