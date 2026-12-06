// server/services/saldos.service.js
const pool = require('../config/db');

/**
 * Construye la expresión SQL del saldo de una cuenta (alias `c`), calculado
 * al vuelo a partir de los movimientos PAGADOS:
 *
 *   saldo_inicial
 *   + 1. ingresos/gastos SIN detalle con cuenta_id = c.id (cabecera)
 *   + 2. detalles con su propio cuenta_id = c.id
 *   + 3. transferencias entrantes
 *   − 4. transferencias salientes
 *   ± 5. regularizaciones de la cuenta (según su sentido)
 *
 * `filtro` es un fragmento SQL sobre el alias `m` (movimientos) que limita
 * el periodo, p. ej. "m.fecha <= ?". Se repite en las 5 partes, así que sus
 * parámetros deben pasarse 5 veces (ver paramsSaldo).
 */
function sqlSaldo(filtro) {
  return `c.saldo_inicial + (
    COALESCE((
      SELECT SUM(CASE WHEN m.tipo_movimiento = 'ingreso' THEN m.monto ELSE -m.monto END)
      FROM movimientos m
      WHERE m.usuario_id = c.usuario_id AND m.cuenta_id = c.id AND m.tiene_detalle = 0
        AND m.tipo_movimiento IN ('ingreso','gasto') AND m.estado = 'pagado' AND ${filtro}
    ), 0)
    + COALESCE((
      SELECT SUM(CASE WHEN d.tipo_movimiento = 'ingreso' THEN d.monto ELSE -d.monto END)
      FROM movimiento_detalles d
      JOIN movimientos m ON m.id = d.movimiento_id
      WHERE m.usuario_id = c.usuario_id AND d.cuenta_id = c.id AND d.estado = 'pagado' AND ${filtro}
    ), 0)
    + COALESCE((
      SELECT SUM(m.monto) FROM movimientos m
      WHERE m.usuario_id = c.usuario_id AND m.tipo_movimiento = 'transferencia'
        AND m.cuenta_destino_id = c.id AND m.estado = 'pagado' AND ${filtro}
    ), 0)
    - COALESCE((
      SELECT SUM(m.monto) FROM movimientos m
      WHERE m.usuario_id = c.usuario_id AND m.tipo_movimiento = 'transferencia'
        AND m.cuenta_origen_id = c.id AND m.estado = 'pagado' AND ${filtro}
    ), 0)
    + COALESCE((
      SELECT SUM(CASE WHEN m.sentido = 'ingreso' THEN m.monto ELSE -m.monto END)
      FROM movimientos m
      WHERE m.usuario_id = c.usuario_id AND m.tipo_movimiento = 'regularizacion'
        AND m.cuenta_id = c.id AND m.estado = 'pagado' AND ${filtro}
    ), 0)
  )`;
}

// Repite los parámetros del filtro una vez por cada parte de sqlSaldo.
function paramsSaldo(paramsFiltro) {
  return [...paramsFiltro, ...paramsFiltro, ...paramsFiltro, ...paramsFiltro, ...paramsFiltro];
}

// Filtro "hasta el mes indicado (incluido)", usado por la vista de Cuentas.
const FILTRO_HASTA_MES = '((m.anio < ?) OR (m.anio = ? AND m.mes <= ?))';

// Filtro "hasta el día indicado (incluido)", usado por la regularización.
const FILTRO_HASTA_FECHA = 'm.fecha <= ?';

/**
 * Saldo de una cuenta del usuario al cierre de `fecha` (YYYY-MM-DD).
 * Devuelve null si la cuenta no existe o no es del usuario.
 * El saldo viene como string DECIMAL exacto.
 */
async function saldoCuentaAFecha(cuenta_id, usuario_id, fecha, db = pool) {
  const [rows] = await db.query(
    `SELECT c.id, c.nombre, c.tipo, ${sqlSaldo(FILTRO_HASTA_FECHA)} AS saldo
     FROM cuentas c
     WHERE c.id = ? AND c.usuario_id = ?`,
    [...paramsSaldo([fecha]), cuenta_id, usuario_id]
  );
  return rows[0] || null;
}

module.exports = { sqlSaldo, paramsSaldo, FILTRO_HASTA_MES, FILTRO_HASTA_FECHA, saldoCuentaAFecha };
