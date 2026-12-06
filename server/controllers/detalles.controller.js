// server/controllers/detalles.controller.js
const pool = require('../config/db');
const { conTransaccion } = require('../config/transaccion');
const { recalcularMovimiento, emitirMovimientoActualizado } = require('../services/movimientos.service');
const { asyncHandler, ErrorHttp } = require('../middleware/errores.middleware');
const {
  esIdValido, esMontoValido, esFechaValida, esHoraValida, esTextoValido
} = require('../utils/validacion');

function getIO(req) {
  return req.app.get('io');
}

// Devuelve el movimiento si pertenece al usuario, null si no
async function verificarPropiedadMovimiento(movimiento_id, usuario_id, db = pool) {
  if (!esIdValido(movimiento_id)) return null;
  const [rows] = await db.query(
    'SELECT id, tipo_movimiento FROM movimientos WHERE id = ? AND usuario_id = ?',
    [movimiento_id, usuario_id]
  );
  return rows.length > 0 ? rows[0] : null;
}

async function obtenerDetalleDelUsuario(detalle_id, usuario_id, db = pool) {
  if (!esIdValido(detalle_id)) return null;
  const [rows] = await db.query(
    `SELECT d.*
     FROM movimiento_detalles d
     JOIN movimientos m ON m.id = d.movimiento_id
     WHERE d.id = ? AND m.usuario_id = ?`,
    [detalle_id, usuario_id]
  );
  return rows[0] || null;
}

// Valida el cuerpo de crear/actualizar detalle. Lanza ErrorHttp si algo falla.
async function validarCuerpoDetalle(body, usuario_id) {
  const { concepto, monto, fecha, hora, estado, categoria_detalle_id, cuenta_id } = body;

  if (!esTextoValido(concepto, 150)) throw new ErrorHttp(400, 'El concepto es obligatorio (máx. 150 caracteres)');
  if (!esMontoValido(monto)) throw new ErrorHttp(400, 'El monto debe ser un número mayor que 0 con hasta 2 decimales');
  if (!esFechaValida(fecha)) throw new ErrorHttp(400, 'La fecha no es válida (formato YYYY-MM-DD)');
  if (!esHoraValida(hora)) throw new ErrorHttp(400, 'La hora no es válida (formato HH:MM)');
  if (estado && !['pendiente', 'pagado'].includes(estado)) throw new ErrorHttp(400, 'Estado inválido');

  if (cuenta_id) {
    const [rows] = await pool.query('SELECT id FROM cuentas WHERE id = ? AND usuario_id = ?', [cuenta_id, usuario_id]);
    if (rows.length === 0) throw new ErrorHttp(400, 'Cuenta no encontrada');
  }
  if (categoria_detalle_id) {
    const [rows] = await pool.query('SELECT id FROM categorias_detalle WHERE id = ?', [categoria_detalle_id]);
    if (rows.length === 0) throw new ErrorHttp(400, 'Categoría de detalle no encontrada');
  }
}

// Query reutilizable para obtener un detalle con todos sus JOINs
const SELECT_DETALLE_COMPLETO = `
  SELECT d.*,
    cd.nombre AS categoria_detalle_nombre, cd.color AS categoria_detalle_color,
    cu.nombre AS cuenta_nombre, cu.color AS cuenta_color, cu.tipo AS cuenta_tipo
  FROM movimiento_detalles d
  LEFT JOIN categorias_detalle cd ON cd.id = d.categoria_detalle_id
  LEFT JOIN cuentas cu ON cu.id = d.cuenta_id
`;

// GET /api/detalles/movimiento/:movimientoId
const listarPorMovimiento = asyncHandler(async (req, res) => {
  const { movimientoId } = req.params;

  const movimiento = await verificarPropiedadMovimiento(movimientoId, req.usuario.id);
  if (!movimiento) throw new ErrorHttp(404, 'Movimiento no encontrado');

  const [rows] = await pool.query(
    `${SELECT_DETALLE_COMPLETO}
     WHERE d.movimiento_id = ?
     ORDER BY d.fecha ASC, d.hora ASC, d.id ASC`,
    [movimientoId]
  );
  return res.json({ ok: true, data: rows });
});

// POST /api/detalles/movimiento/:movimientoId
const crear = asyncHandler(async (req, res) => {
  const { movimientoId } = req.params;
  const usuario_id = req.usuario.id;
  const { concepto, tipo_movimiento, monto, fecha, hora, estado, categoria_detalle_id, cuenta_id } = req.body;

  const movimiento = await verificarPropiedadMovimiento(movimientoId, usuario_id);
  if (!movimiento) throw new ErrorHttp(404, 'Movimiento no encontrado');
  if (['transferencia', 'regularizacion'].includes(movimiento.tipo_movimiento)) {
    throw new ErrorHttp(400, 'Las transferencias y regularizaciones no admiten detalles');
  }
  await validarCuerpoDetalle(req.body, usuario_id);

  // El tipo del detalle hereda del movimiento padre si no se especifica
  const tipoDetalle = ['ingreso', 'gasto'].includes(tipo_movimiento)
    ? tipo_movimiento
    : movimiento.tipo_movimiento;

  const { nuevoDetalle, movimientoActualizado } = await conTransaccion(async (conn) => {
    const [result] = await conn.query(
      `INSERT INTO movimiento_detalles
        (movimiento_id, concepto, tipo_movimiento, monto, fecha, hora, estado, categoria_detalle_id, cuenta_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        movimientoId, concepto.trim(), tipoDetalle, monto,
        fecha, hora || null, estado || 'pendiente',
        categoria_detalle_id || null, cuenta_id || null
      ]
    );
    const [rows] = await conn.query(`${SELECT_DETALLE_COMPLETO} WHERE d.id = ?`, [result.insertId]);
    return {
      nuevoDetalle: rows[0],
      movimientoActualizado: await recalcularMovimiento(movimientoId, conn)
    };
  });

  const io = getIO(req);
  emitirMovimientoActualizado(io, usuario_id, movimientoActualizado);
  io.to(`usuario_${usuario_id}`).emit('detalle:creado', {
    detalle: nuevoDetalle,
    movimiento: movimientoActualizado
  });

  return res.status(201).json({ ok: true, data: nuevoDetalle, movimiento: movimientoActualizado });
});

// PUT /api/detalles/:id
const actualizar = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const usuario_id = req.usuario.id;
  const { concepto, tipo_movimiento, monto, fecha, hora, estado, categoria_detalle_id, cuenta_id } = req.body;

  const detalleActual = await obtenerDetalleDelUsuario(id, usuario_id);
  if (!detalleActual) throw new ErrorHttp(404, 'Detalle no encontrado');
  await validarCuerpoDetalle(req.body, usuario_id);

  const tipoDetalle = ['ingreso', 'gasto'].includes(tipo_movimiento)
    ? tipo_movimiento
    : detalleActual.tipo_movimiento;

  const { detalleActualizado, movimientoActualizado } = await conTransaccion(async (conn) => {
    await conn.query(
      `UPDATE movimiento_detalles
       SET concepto = ?, tipo_movimiento = ?, monto = ?, fecha = ?, hora = ?,
           estado = ?, categoria_detalle_id = ?, cuenta_id = ?
       WHERE id = ?`,
      [
        concepto.trim(), tipoDetalle, monto, fecha, hora || null,
        estado || 'pendiente', categoria_detalle_id || null, cuenta_id || null, id
      ]
    );
    const [rows] = await conn.query(`${SELECT_DETALLE_COMPLETO} WHERE d.id = ?`, [id]);
    return {
      detalleActualizado: rows[0],
      movimientoActualizado: await recalcularMovimiento(detalleActual.movimiento_id, conn)
    };
  });

  const io = getIO(req);
  emitirMovimientoActualizado(io, usuario_id, movimientoActualizado);
  io.to(`usuario_${usuario_id}`).emit('detalle:actualizado', {
    detalle: detalleActualizado,
    movimiento: movimientoActualizado
  });

  return res.json({ ok: true, data: detalleActualizado, movimiento: movimientoActualizado });
});

// PATCH /api/detalles/:id/estado  { estado: 'pagado' | 'pendiente' }
const cambiarEstado = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { estado } = req.body;
  const usuario_id = req.usuario.id;

  if (!['pendiente', 'pagado'].includes(estado)) throw new ErrorHttp(400, 'Estado inválido');

  const detalleActual = await obtenerDetalleDelUsuario(id, usuario_id);
  if (!detalleActual) throw new ErrorHttp(404, 'Detalle no encontrado');

  const { detalleActualizado, movimientoActualizado } = await conTransaccion(async (conn) => {
    await conn.query('UPDATE movimiento_detalles SET estado = ? WHERE id = ?', [estado, id]);
    const [rows] = await conn.query(`${SELECT_DETALLE_COMPLETO} WHERE d.id = ?`, [id]);
    return {
      detalleActualizado: rows[0],
      movimientoActualizado: await recalcularMovimiento(detalleActual.movimiento_id, conn)
    };
  });

  const io = getIO(req);
  emitirMovimientoActualizado(io, usuario_id, movimientoActualizado);
  io.to(`usuario_${usuario_id}`).emit('detalle:actualizado', {
    detalle: detalleActualizado,
    movimiento: movimientoActualizado
  });

  return res.json({ ok: true, data: detalleActualizado, movimiento: movimientoActualizado });
});

// PATCH /api/detalles/:id/mover  { movimiento_id: <destinoId> }
const mover = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { movimiento_id: nuevoMovimientoId } = req.body;
  const usuario_id = req.usuario.id;

  if (!esIdValido(nuevoMovimientoId)) throw new ErrorHttp(400, 'Falta el movimiento destino');

  const detalleActual = await obtenerDetalleDelUsuario(id, usuario_id);
  if (!detalleActual) throw new ErrorHttp(404, 'Detalle no encontrado');

  const destinoInfo = await verificarPropiedadMovimiento(nuevoMovimientoId, usuario_id);
  if (!destinoInfo) throw new ErrorHttp(404, 'Movimiento destino no encontrado');
  if (['transferencia', 'regularizacion'].includes(destinoInfo.tipo_movimiento)) {
    throw new ErrorHttp(400, 'Las transferencias y regularizaciones no admiten detalles');
  }
  if (String(detalleActual.movimiento_id) === String(nuevoMovimientoId)) {
    throw new ErrorHttp(400, 'El detalle ya pertenece a ese movimiento');
  }

  const movimientoOrigenId = detalleActual.movimiento_id;

  const { detalleActualizado, movimientoOrigen, movimientoDestino } = await conTransaccion(async (conn) => {
    await conn.query('UPDATE movimiento_detalles SET movimiento_id = ? WHERE id = ?', [nuevoMovimientoId, id]);
    // Secuencial: una conexión solo ejecuta una consulta a la vez
    const origen = await recalcularMovimiento(movimientoOrigenId, conn);
    const destino = await recalcularMovimiento(nuevoMovimientoId, conn);
    const [rows] = await conn.query(`${SELECT_DETALLE_COMPLETO} WHERE d.id = ?`, [id]);
    return { detalleActualizado: rows[0], movimientoOrigen: origen, movimientoDestino: destino };
  });

  const io = getIO(req);
  emitirMovimientoActualizado(io, usuario_id, movimientoOrigen);
  emitirMovimientoActualizado(io, usuario_id, movimientoDestino);
  io.to(`usuario_${usuario_id}`).emit('detalle:movido', {
    detalle: detalleActualizado,
    movimiento_origen_id: movimientoOrigenId,
    movimiento_destino_id: Number(nuevoMovimientoId),
    movimientoOrigen,
    movimientoDestino
  });

  return res.json({ ok: true, data: detalleActualizado, movimientoOrigen, movimientoDestino });
});

// DELETE /api/detalles/:id
const eliminar = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const usuario_id = req.usuario.id;

  const detalleActual = await obtenerDetalleDelUsuario(id, usuario_id);
  if (!detalleActual) throw new ErrorHttp(404, 'Detalle no encontrado');

  const movimiento_id = detalleActual.movimiento_id;
  const movimientoActualizado = await conTransaccion(async (conn) => {
    await conn.query('DELETE FROM movimiento_detalles WHERE id = ?', [id]);
    return recalcularMovimiento(movimiento_id, conn);
  });

  const io = getIO(req);
  emitirMovimientoActualizado(io, usuario_id, movimientoActualizado);
  io.to(`usuario_${usuario_id}`).emit('detalle:eliminado', {
    id: Number(id),
    movimiento_id,
    movimiento: movimientoActualizado
  });

  return res.json({ ok: true, mensaje: 'Detalle eliminado correctamente', movimiento: movimientoActualizado });
});

module.exports = { listarPorMovimiento, crear, actualizar, cambiarEstado, mover, eliminar };
