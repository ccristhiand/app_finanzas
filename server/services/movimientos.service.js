// server/services/movimientos.service.js
const pool = require('../config/db');

/**
 * Recalcula el monto y el estado del movimiento cabecera a partir de sus
 * detalles. Cada detalle tiene su propio tipo_movimiento (ingreso/gasto),
 * por lo que el monto resultante es el NETO:
 *
 *   montoNeto = SUM(detalle.monto WHERE tipo = 'ingreso')
 *             - SUM(detalle.monto WHERE tipo = 'gasto')
 *
 * El tipo_movimiento de la cabecera se ajusta automáticamente según el signo:
 *   - montoNeto >= 0 → 'ingreso', monto = montoNeto
 *   - montoNeto <  0 → 'gasto',   monto = abs(montoNeto)
 *
 * La suma se hace en SQL (DECIMAL) para evitar errores de redondeo de
 * los números de punto flotante de JavaScript.
 *
 * Estado: 'pagado' solo si TODOS los detalles están pagados.
 * Si se eliminó el último detalle, tiene_detalle vuelve a 0 y el movimiento
 * queda editable manualmente (monto/tipo/estado propios).
 *
 * @param db  pool o conexión (para usarlo dentro de una transacción)
 * @returns   el movimiento actualizado (sin emitir eventos; el llamador
 *            emite después del commit con emitirMovimientoActualizado)
 */
async function recalcularMovimiento(movimiento_id, db = pool) {
  const [[agg]] = await db.query(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(CASE WHEN tipo_movimiento = 'ingreso' THEN monto ELSE -monto END), 0) AS neto,
            SUM(estado <> 'pagado') AS no_pagados
     FROM movimiento_detalles
     WHERE movimiento_id = ?`,
    [movimiento_id]
  );

  if (Number(agg.total) === 0) {
    // Sin detalles → vuelve a modo manual
    await db.query('UPDATE movimientos SET tiene_detalle = 0 WHERE id = ?', [movimiento_id]);
  } else {
    const neto = String(agg.neto); // DECIMAL llega como string exacto
    const esNegativo = neto.startsWith('-');
    const montoAbsoluto = esNegativo ? neto.slice(1) : neto;
    const nuevoEstado = Number(agg.no_pagados) === 0 ? 'pagado' : 'pendiente';
    const nuevoTipo = esNegativo ? 'gasto' : 'ingreso';

    await db.query(
      `UPDATE movimientos
       SET monto = ?, estado = ?, tipo_movimiento = ?, tiene_detalle = 1
       WHERE id = ?`,
      [montoAbsoluto, nuevoEstado, nuevoTipo, movimiento_id]
    );
  }

  const [rows] = await db.query(
    `SELECT m.*,
       c.nombre AS categoria_nombre, c.tipo AS categoria_tipo, c.color AS categoria_color,
       cu.nombre AS cuenta_nombre, cu.color AS cuenta_color,
       (SELECT COUNT(*) FROM movimiento_detalles d WHERE d.movimiento_id = m.id) AS detalles_count
     FROM movimientos m
     LEFT JOIN categorias c ON c.id = m.categoria_id
     LEFT JOIN cuentas cu ON cu.id = m.cuenta_id
     WHERE m.id = ?`,
    [movimiento_id]
  );

  return rows[0] || null;
}

function emitirMovimientoActualizado(io, usuario_id, movimiento) {
  if (io && movimiento) {
    io.to(`usuario_${usuario_id}`).emit('movimiento:actualizado', movimiento);
  }
}

module.exports = { recalcularMovimiento, emitirMovimientoActualizado };
