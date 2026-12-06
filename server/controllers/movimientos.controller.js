const pool = require('../config/db');
const { conTransaccion } = require('../config/transaccion');
const { recalcularMovimiento, emitirMovimientoActualizado } = require('../services/movimientos.service');
const { asyncHandler, ErrorHttp } = require('../middleware/errores.middleware');
const { esIdValido, esMontoValido, esFechaValida, esTextoValido, esSaldoValido } = require('../utils/validacion');
const { saldoCuentaAFecha } = require('../services/saldos.service');

function getIO(req) {
  return req.app.get('io');
}

const TIPOS_MOVIMIENTO = ['ingreso', 'gasto', 'transferencia', 'regularizacion'];

// Tipos que no admiten desglose en detalles, ni arrastrarse como detalle,
// ni marcarse pendiente/pagado a mano.
const TIPOS_SIN_DETALLE = ['transferencia', 'regularizacion'];
const TIPOS_REGISTRO = ['plan', 'generico'];
const ESTADOS = ['pendiente', 'pagado'];

const SELECT_MOVIMIENTO = `
  SELECT m.*,
    c.nombre AS categoria_nombre, c.tipo AS categoria_tipo, c.color AS categoria_color,
    cu.nombre AS cuenta_nombre, cu.color AS cuenta_color,
    cuo.nombre AS cuenta_origen_nombre, cuo.color AS cuenta_origen_color,
    cud.nombre AS cuenta_destino_nombre, cud.color AS cuenta_destino_color,
    (SELECT COUNT(*) FROM movimiento_detalles d WHERE d.movimiento_id = m.id) AS detalles_count
  FROM movimientos m
  LEFT JOIN categorias c ON c.id = m.categoria_id
  LEFT JOIN cuentas cu ON cu.id = m.cuenta_id
  LEFT JOIN cuentas cuo ON cuo.id = m.cuenta_origen_id
  LEFT JOIN cuentas cud ON cud.id = m.cuenta_destino_id
`;

// Convierte un DECIMAL (string) a céntimos enteros para sumar sin errores
// de punto flotante, y de vuelta a soles con 2 decimales.
const aCentimos = (valor) => Math.round(parseFloat(valor || 0) * 100);
const aSoles = (centimos) => Number((centimos / 100).toFixed(2));

async function cuentasSonDelUsuario(ids, usuario_id) {
  const idsFiltrados = ids.filter(Boolean);
  if (idsFiltrados.length === 0) return true;
  const [rows] = await pool.query(
    `SELECT COUNT(*) AS total FROM cuentas WHERE usuario_id = ? AND id IN (${idsFiltrados.map(() => '?').join(',')})`,
    [usuario_id, ...idsFiltrados]
  );
  return rows[0].total === idsFiltrados.length;
}

// Valida los campos comunes. `validarMonto` es false cuando el monto lo
// calculan los detalles (no se usa el que manda el cliente).
function validarCamposBasicos(body, { validarMonto = true } = {}) {
  const { concepto, tipo_movimiento, monto, fecha, tipo_registro, estado, descripcion } = body;

  if (!esTextoValido(concepto, 150)) throw new ErrorHttp(400, 'El concepto es obligatorio (máx. 150 caracteres)');
  if (!TIPOS_MOVIMIENTO.includes(tipo_movimiento)) throw new ErrorHttp(400, 'Tipo de movimiento inválido');
  if (validarMonto && !esMontoValido(monto)) {
    throw new ErrorHttp(400, 'El monto debe ser un número mayor que 0 con hasta 2 decimales');
  }
  if (!esFechaValida(fecha)) throw new ErrorHttp(400, 'La fecha no es válida (formato YYYY-MM-DD)');
  if (tipo_registro && !TIPOS_REGISTRO.includes(tipo_registro)) throw new ErrorHttp(400, 'Tipo de registro inválido');
  if (estado && !ESTADOS.includes(estado)) throw new ErrorHttp(400, 'Estado inválido');
  if (descripcion && String(descripcion).length > 255) throw new ErrorHttp(400, 'La descripción admite máx. 255 caracteres');
}

// Valida y normaliza los campos según el tipo de movimiento.
// Lanza ErrorHttp si algo no cuadra, o devuelve los valores ya listos para
// insertar/actualizar si todo está bien.
async function validarYNormalizar(body, usuario_id) {
  const { categoria_id, tipo_movimiento, cuenta_id, cuenta_origen_id, cuenta_destino_id } = body;

  if (tipo_movimiento === 'transferencia') {
    if (!cuenta_origen_id || !cuenta_destino_id) {
      throw new ErrorHttp(400, 'Selecciona cuenta de origen y cuenta de destino');
    }
    if (String(cuenta_origen_id) === String(cuenta_destino_id)) {
      throw new ErrorHttp(400, 'La cuenta de origen y destino no pueden ser la misma');
    }
    const cuentasValidas = await cuentasSonDelUsuario([cuenta_origen_id, cuenta_destino_id], usuario_id);
    if (!cuentasValidas) throw new ErrorHttp(400, 'Cuenta no encontrada');

    return { categoria_id: null, cuenta_id: null, cuenta_origen_id, cuenta_destino_id };
  }

  // ingreso / gasto
  if (!esIdValido(categoria_id)) throw new ErrorHttp(400, 'Selecciona una categoría');
  const [cat] = await pool.query('SELECT id FROM categorias WHERE id = ?', [categoria_id]);
  if (cat.length === 0) throw new ErrorHttp(400, 'Categoría no encontrada');

  if (cuenta_id) {
    const cuentaValida = await cuentasSonDelUsuario([cuenta_id], usuario_id);
    if (!cuentaValida) throw new ErrorHttp(400, 'Cuenta no encontrada');
  }

  return { categoria_id, cuenta_id: cuenta_id || null, cuenta_origen_id: null, cuenta_destino_id: null };
}

async function obtenerMovimientoCompleto(id, usuario_id, db = pool) {
  const [rows] = await db.query(`${SELECT_MOVIMIENTO} WHERE m.id = ? AND m.usuario_id = ?`, [id, usuario_id]);
  return rows[0] || null;
}

// GET /api/movimientos?anio=2026&mes=6
// GET /api/movimientos?desde=2026-06-01&hasta=2026-08-31
// Si llega desde y/o hasta (rango de fechas, ambos incluidos), se ignoran
// anio y mes.
const listar = asyncHandler(async (req, res) => {
  const { anio, mes, desde, hasta, tipo_registro, estado } = req.query;
  let sql = `${SELECT_MOVIMIENTO} WHERE m.usuario_id = ?`;
  const params = [req.usuario.id];

  if (desde || hasta) {
    if (desde && !esFechaValida(desde)) throw new ErrorHttp(400, 'La fecha de inicio no es válida');
    if (hasta && !esFechaValida(hasta)) throw new ErrorHttp(400, 'La fecha de fin no es válida');
    if (desde && hasta && desde > hasta) {
      throw new ErrorHttp(400, 'La fecha de inicio no puede ser posterior a la fecha de fin');
    }
    if (desde) { sql += ' AND m.fecha >= ?'; params.push(desde); }
    if (hasta) { sql += ' AND m.fecha <= ?'; params.push(hasta); }
  } else {
    if (anio) { sql += ' AND m.anio = ?'; params.push(anio); }
    if (mes) { sql += ' AND m.mes = ?'; params.push(mes); }
  }
  if (tipo_registro) { sql += ' AND m.tipo_registro = ?'; params.push(tipo_registro); }
  if (estado) { sql += ' AND m.estado = ?'; params.push(estado); }

  sql += ' ORDER BY m.anio DESC, m.mes DESC, m.fecha DESC, m.id DESC';

  const [rows] = await pool.query(sql, params);
  return res.json({ ok: true, data: rows });
});

// GET /api/movimientos/:id
const obtener = asyncHandler(async (req, res) => {
  const movimiento = await obtenerMovimientoCompleto(req.params.id, req.usuario.id);
  if (!movimiento) throw new ErrorHttp(404, 'Movimiento no encontrado');
  return res.json({ ok: true, data: movimiento });
});

// Crea una regularización: el cliente manda el saldo REAL de la cuenta y el
// servidor calcula la diferencia con el saldo del sistema a esa fecha.
//   saldo real > sistema → sentido 'ingreso' (suma la diferencia a la cuenta)
//   saldo real < sistema → sentido 'salida'  (resta la diferencia)
// Se guarda como pagado (el ajuste es inmediato).
async function crearRegularizacion(req, res) {
  const { cuenta_id, saldo_real, fecha, concepto, descripcion } = req.body;
  const usuario_id = req.usuario.id;

  if (!esIdValido(cuenta_id)) throw new ErrorHttp(400, 'Selecciona la cuenta a regularizar');
  if (saldo_real === undefined || saldo_real === null || saldo_real === '' || !esSaldoValido(saldo_real)) {
    throw new ErrorHttp(400, 'Ingresa el saldo real de la cuenta (número con hasta 2 decimales)');
  }
  if (!esFechaValida(fecha)) throw new ErrorHttp(400, 'La fecha no es válida (formato YYYY-MM-DD)');
  if (concepto && String(concepto).trim().length > 150) throw new ErrorHttp(400, 'El concepto admite máx. 150 caracteres');
  if (descripcion && String(descripcion).length > 150) throw new ErrorHttp(400, 'La descripción admite máx. 150 caracteres');

  const cuenta = await saldoCuentaAFecha(cuenta_id, usuario_id, fecha);
  if (!cuenta) throw new ErrorHttp(400, 'Cuenta no encontrada');

  const diferencia = aCentimos(saldo_real) - aCentimos(cuenta.saldo);
  if (diferencia === 0) {
    throw new ErrorHttp(400, 'El saldo real coincide con el del sistema: no hay nada que regularizar');
  }

  const sentido = diferencia > 0 ? 'ingreso' : 'salida';
  const monto = (Math.abs(diferencia) / 100).toFixed(2);
  if (!esMontoValido(monto)) throw new ErrorHttp(400, 'La diferencia es demasiado grande');

  const conceptoFinal = (concepto && String(concepto).trim()) || `Regularización ${cuenta.nombre}`;
  const detalleSaldos = `Saldo real S/ ${aSoles(aCentimos(saldo_real)).toFixed(2)} · en el sistema S/ ${aSoles(aCentimos(cuenta.saldo)).toFixed(2)}`;
  const descripcionFinal = descripcion ? `${String(descripcion).trim()} — ${detalleSaldos}` : detalleSaldos;

  const [result] = await pool.query(
    `INSERT INTO movimientos
      (usuario_id, categoria_id, concepto, tipo_movimiento, sentido, monto, fecha, tipo_registro, estado,
       descripcion, cuenta_id)
     VALUES (?, NULL, ?, 'regularizacion', ?, ?, ?, 'generico', 'pagado', ?, ?)`,
    [usuario_id, conceptoFinal, sentido, monto, fecha, descripcionFinal, cuenta_id]
  );

  const nuevo = await obtenerMovimientoCompleto(result.insertId, usuario_id);
  getIO(req).to(`usuario_${usuario_id}`).emit('movimiento:creado', nuevo);
  return res.status(201).json({ ok: true, data: nuevo });
}

// POST /api/movimientos
const crear = asyncHandler(async (req, res) => {
  const { concepto, tipo_movimiento, monto, fecha, tipo_registro, estado, descripcion } = req.body;
  const usuario_id = req.usuario.id;

  if (tipo_movimiento === 'regularizacion') return crearRegularizacion(req, res);

  validarCamposBasicos(req.body);
  const normalizado = await validarYNormalizar(req.body, usuario_id);

  const [result] = await pool.query(
    `INSERT INTO movimientos
      (usuario_id, categoria_id, concepto, tipo_movimiento, monto, fecha, tipo_registro, estado, descripcion,
       cuenta_id, cuenta_origen_id, cuenta_destino_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      usuario_id, normalizado.categoria_id, concepto.trim(), tipo_movimiento, monto, fecha,
      tipo_registro || 'generico', estado || 'pendiente', descripcion || null,
      normalizado.cuenta_id, normalizado.cuenta_origen_id, normalizado.cuenta_destino_id
    ]
  );

  const nuevoMovimiento = await obtenerMovimientoCompleto(result.insertId, usuario_id);
  getIO(req).to(`usuario_${usuario_id}`).emit('movimiento:creado', nuevoMovimiento);

  return res.status(201).json({ ok: true, data: nuevoMovimiento });
});

// PUT /api/movimientos/:id
const actualizar = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const usuario_id = req.usuario.id;
  const { concepto, tipo_movimiento, monto, fecha, tipo_registro, estado, descripcion } = req.body;

  const [existe] = await pool.query('SELECT * FROM movimientos WHERE id = ? AND usuario_id = ?', [id, usuario_id]);
  if (existe.length === 0) throw new ErrorHttp(404, 'Movimiento no encontrado');
  const actual = existe[0];
  const tieneDetalle = Number(actual.tiene_detalle) === 1;

  // Una regularización depende del saldo de la cuenta en el momento en que
  // se creó; editarla dejaría el ajuste descuadrado. Se elimina y se crea otra.
  if (actual.tipo_movimiento === 'regularizacion') {
    throw new ErrorHttp(400, 'Una regularización no se edita: elimínala y registra una nueva con el saldo correcto');
  }
  if (tipo_movimiento === 'regularizacion') {
    throw new ErrorHttp(400, 'Un movimiento existente no puede convertirse en regularización');
  }
  if (tieneDetalle && tipo_movimiento === 'transferencia') {
    throw new ErrorHttp(400, 'Un movimiento con detalles no puede convertirse en transferencia');
  }

  validarCamposBasicos(req.body, { validarMonto: !tieneDetalle });
  const normalizado = await validarYNormalizar(req.body, usuario_id);

  // Si el movimiento tiene detalles, el monto, el estado y el tipo se
  // calculan automáticamente y no se pueden editar manualmente desde aquí.
  const montoFinal = tieneDetalle ? actual.monto : monto;
  const estadoFinal = tieneDetalle ? actual.estado : (estado || actual.estado);
  const tipoFinal = tieneDetalle ? actual.tipo_movimiento : tipo_movimiento;

  await pool.query(
    `UPDATE movimientos SET
      categoria_id = ?, concepto = ?, tipo_movimiento = ?, monto = ?,
      fecha = ?, tipo_registro = ?, estado = ?, descripcion = ?,
      cuenta_id = ?, cuenta_origen_id = ?, cuenta_destino_id = ?
     WHERE id = ? AND usuario_id = ?`,
    [
      normalizado.categoria_id, concepto.trim(), tipoFinal, montoFinal, fecha,
      tipo_registro || actual.tipo_registro, estadoFinal,
      descripcion || null, normalizado.cuenta_id, normalizado.cuenta_origen_id, normalizado.cuenta_destino_id,
      id, usuario_id
    ]
  );

  const actualizado = await obtenerMovimientoCompleto(id, usuario_id);
  getIO(req).to(`usuario_${usuario_id}`).emit('movimiento:actualizado', actualizado);

  return res.json({ ok: true, data: actualizado });
});

// PATCH /api/movimientos/:id/estado  { estado: 'pagado' | 'pendiente' }
const cambiarEstado = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { estado } = req.body;
  const usuario_id = req.usuario.id;

  if (!ESTADOS.includes(estado)) throw new ErrorHttp(400, 'Estado inválido');

  const [existe] = await pool.query(
    'SELECT id, tiene_detalle, tipo_movimiento FROM movimientos WHERE id = ? AND usuario_id = ?',
    [id, usuario_id]
  );
  if (existe.length === 0) throw new ErrorHttp(404, 'Movimiento no encontrado');
  if (existe[0].tipo_movimiento === 'regularizacion') {
    throw new ErrorHttp(400, 'Una regularización siempre está aplicada; si no corresponde, elimínala.');
  }
  if (existe[0].tiene_detalle) {
    throw new ErrorHttp(400, 'Este movimiento tiene detalles; marca cada detalle como pagado desde el desglose.');
  }

  await pool.query('UPDATE movimientos SET estado = ? WHERE id = ? AND usuario_id = ?', [estado, id, usuario_id]);

  const actualizado = await obtenerMovimientoCompleto(id, usuario_id);
  getIO(req).to(`usuario_${usuario_id}`).emit('movimiento:estado-cambiado', actualizado);

  return res.json({ ok: true, data: actualizado });
});

// PATCH /api/movimientos/:id/mover-a/:destinoId
// Convierte un movimiento completo en detalle de otro (drag & drop).
// Las transferencias no se pueden convertir en detalle: un detalle
// pertenece al desglose de un ingreso/gasto, no tiene sentido para
// un movimiento entre cuentas.
//
// Todo ocurre en una transacción: si falla cualquier paso no se pierde el
// movimiento de origen ni queda un detalle duplicado.
const moverComoDetalle = asyncHandler(async (req, res) => {
  const { id, destinoId } = req.params;
  const usuario_id = req.usuario.id;

  if (!esIdValido(id) || !esIdValido(destinoId)) throw new ErrorHttp(400, 'Identificador inválido');
  if (String(id) === String(destinoId)) {
    throw new ErrorHttp(400, 'El movimiento de origen y destino no pueden ser el mismo');
  }

  const movimientoDestino = await conTransaccion(async (conn) => {
    // FOR UPDATE bloquea ambas filas para que otra petición no las cambie a la vez
    const [origenRows] = await conn.query(
      'SELECT * FROM movimientos WHERE id = ? AND usuario_id = ? FOR UPDATE', [id, usuario_id]
    );
    const [destinoRows] = await conn.query(
      'SELECT id, tipo_movimiento FROM movimientos WHERE id = ? AND usuario_id = ? FOR UPDATE', [destinoId, usuario_id]
    );
    if (origenRows.length === 0 || destinoRows.length === 0) {
      throw new ErrorHttp(404, 'Movimiento no encontrado');
    }

    const movOrigen = origenRows[0];
    if (TIPOS_SIN_DETALLE.includes(movOrigen.tipo_movimiento) ||
        TIPOS_SIN_DETALLE.includes(destinoRows[0].tipo_movimiento)) {
      throw new ErrorHttp(400, 'Las transferencias y regularizaciones no se pueden convertir en detalle');
    }

    const [[{ total }]] = await conn.query(
      'SELECT COUNT(*) AS total FROM movimiento_detalles WHERE movimiento_id = ?', [id]
    );

    if (Number(total) > 0) {
      await conn.query('UPDATE movimiento_detalles SET movimiento_id = ? WHERE movimiento_id = ?', [destinoId, id]);
    } else {
      // Conserva el tipo (ingreso/gasto) y la cuenta del movimiento original
      // para que no cambien los totales ni los saldos al moverlo.
      await conn.query(
        `INSERT INTO movimiento_detalles (movimiento_id, concepto, tipo_movimiento, monto, fecha, hora, estado, cuenta_id)
         VALUES (?, ?, ?, ?, ?, NULL, ?, ?)`,
        [destinoId, movOrigen.concepto, movOrigen.tipo_movimiento, movOrigen.monto,
         movOrigen.fecha, movOrigen.estado, movOrigen.cuenta_id]
      );
    }

    await conn.query('DELETE FROM movimientos WHERE id = ? AND usuario_id = ?', [id, usuario_id]);
    return recalcularMovimiento(destinoId, conn);
  });

  const io = getIO(req);
  emitirMovimientoActualizado(io, usuario_id, movimientoDestino);
  io.to(`usuario_${usuario_id}`).emit('movimiento:eliminado', { id: Number(id) });

  return res.json({ ok: true, mensaje: 'Movimiento movido como detalle correctamente', movimiento: movimientoDestino });
});

// DELETE /api/movimientos/:id
const eliminar = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const usuario_id = req.usuario.id;

  const [result] = await pool.query('DELETE FROM movimientos WHERE id = ? AND usuario_id = ?', [id, usuario_id]);
  if (result.affectedRows === 0) throw new ErrorHttp(404, 'Movimiento no encontrado');

  getIO(req).to(`usuario_${usuario_id}`).emit('movimiento:eliminado', { id: Number(id) });
  return res.json({ ok: true, mensaje: 'Movimiento eliminado correctamente' });
});

// GET /api/movimientos/resumen/dashboard?anio=2026&mes=6
// Todos los acumuladores trabajan en céntimos (enteros) para evitar errores
// de redondeo; se convierten a soles solo al responder.
const resumenDashboard = asyncHandler(async (req, res) => {
  const anio = Number(req.query.anio) || new Date().getFullYear();
  const mes = Number(req.query.mes) || (new Date().getMonth() + 1);
  const usuario_id = req.usuario.id;

  const [rows] = await pool.query(
    `SELECT m.id, m.tiene_detalle, m.tipo_movimiento, m.sentido, m.tipo_registro, m.estado, m.monto, c.tipo AS categoria_tipo
     FROM movimientos m
     LEFT JOIN categorias c ON c.id = m.categoria_id
     WHERE m.usuario_id = ? AND m.anio = ? AND m.mes = ?`,
    [usuario_id, anio, mes]
  );

  const [detalleRows] = await pool.query(
    `SELECT d.movimiento_id, SUM(CASE WHEN d.estado = 'pagado' THEN d.monto ELSE 0 END) AS pagado
     FROM movimiento_detalles d
     JOIN movimientos m ON m.id = d.movimiento_id
     WHERE m.usuario_id = ? AND m.anio = ? AND m.mes = ?
     GROUP BY d.movimiento_id`,
    [usuario_id, anio, mes]
  );
  const pagadoDetalleMap = {};
  detalleRows.forEach(d => { pagadoDetalleMap[d.movimiento_id] = aCentimos(d.pagado); });

  const tipos = () => ({ Ingreso: 0, Gasto: 0, Deuda: 0, Inversion: 0 });
  let totalIngresos = 0, totalGastos = 0;
  let totalPendiente = 0, totalPagado = 0;
  let totalPlan = 0, totalGenerico = 0;
  let registrosPagados = 0;
  let montoTotalPeriodo = 0;
  let montoCumplidoPeriodo = 0;
  const totalesPorTipo = tipos();
  const pendientePorTipo = tipos();
  const pagadoPorTipo = tipos();

  for (const r of rows) {
    const monto = aCentimos(r.monto);

    // Las regularizaciones cuentan como un movimiento real del periodo:
    // sentido 'ingreso' = ingreso, 'salida' = gasto. No tienen categoría,
    // así que se agrupan en el tipo Ingreso o Gasto. Siempre están pagadas.
    if (r.tipo_movimiento === 'regularizacion') {
      r.tipo_movimiento = r.sentido === 'ingreso' ? 'ingreso' : 'gasto';
      r.categoria_tipo = r.sentido === 'ingreso' ? 'Ingreso' : 'Gasto';
    }

    if (r.tipo_movimiento === 'ingreso') totalIngresos += monto;
    if (r.tipo_movimiento === 'gasto') totalGastos += monto;
    if (r.tipo_registro === 'plan') totalPlan += monto;
    if (r.tipo_registro === 'generico') totalGenerico += monto;

    // Las transferencias son neutras: no suman ni restan al total del
    // periodo, al pendiente/pagado ni al % de cumplimiento (no representan
    // gasto/ingreso real, solo dinero que cambia de cuenta).
    if (r.tipo_movimiento === 'transferencia') continue;

    // En movimientos con detalle, lo pagado es la suma de detalles pagados
    // (puede estar parcialmente pagado); en los demás, todo o nada.
    const pagadoReal = r.tiene_detalle
      ? Math.min(pagadoDetalleMap[r.id] || 0, monto)
      : (r.estado === 'pagado' ? monto : 0);
    const pendienteReal = monto - pagadoReal;

    montoTotalPeriodo += monto;
    montoCumplidoPeriodo += pagadoReal;
    totalPagado += pagadoReal;
    totalPendiente += pendienteReal;
    if (r.estado === 'pagado') registrosPagados += 1;

    if (totalesPorTipo[r.categoria_tipo] !== undefined) {
      totalesPorTipo[r.categoria_tipo] += monto;
      pagadoPorTipo[r.categoria_tipo] += pagadoReal;
      pendientePorTipo[r.categoria_tipo] += pendienteReal;
    }
  }

  const porcentajeCumplimiento = montoTotalPeriodo > 0
    ? Number(((montoCumplidoPeriodo / montoTotalPeriodo) * 100).toFixed(2))
    : 0;

  // Efectivo acumulado con lógica de flujo real de caja:
  //   - Gasto con cuenta NO-TC     → resta inmediatamente (el cash sale al comprar)
  //   - Gasto con cuenta TC        → NO resta (el cash aún está en tu banco)
  //   - Transferencia banco → TC   → resta (es cuando el cash realmente sale)
  //   - Transferencia entre no-TC  → neutral (el dinero solo cambia de bolsillo)
  //   - Ingreso                    → suma siempre
  //   - Regularización no-TC       → como un ingreso o un gasto según su sentido;
  //                                  en TC se trata como los gastos con TC (no
  //                                  resta cash hasta que se paga la tarjeta)
  const [acumRows] = await pool.query(
    `SELECT m.tipo_movimiento, m.sentido, m.monto, c.tipo AS categoria_tipo,
            cu.tipo AS cuenta_tipo,
            co.tipo AS cuenta_origen_tipo,
            cd.tipo AS cuenta_destino_tipo
     FROM movimientos m
     LEFT JOIN categorias c   ON c.id  = m.categoria_id
     LEFT JOIN cuentas cu     ON cu.id = m.cuenta_id
     LEFT JOIN cuentas co     ON co.id = m.cuenta_origen_id
     LEFT JOIN cuentas cd     ON cd.id = m.cuenta_destino_id
     WHERE m.usuario_id = ? AND ((m.anio < ?) OR (m.anio = ? AND m.mes <= ?))`,
    [usuario_id, anio, anio, mes]
  );

  let efectivoAcumulado = 0;
  const acumPorTipo = { Gasto: 0, Deuda: 0, Inversion: 0 };

  for (const r of acumRows) {
    const monto = aCentimos(r.monto);

    if (r.tipo_movimiento === 'ingreso') {
      efectivoAcumulado += monto;
      // Los ingresos a TC (cashback, devoluciones) se ignoran en el
      // acumulado por tipo porque no llegaron a tu cuenta bancaria.
      if (r.cuenta_tipo !== 'tarjeta_credito' && acumPorTipo[r.categoria_tipo] !== undefined) {
        acumPorTipo[r.categoria_tipo] += monto;
      }
    } else if (r.tipo_movimiento === 'gasto') {
      // Gasto con TC: no se contabiliza aquí; se contabilizará cuando
      // el usuario haga la transferencia de pago (ver bloque siguiente).
      if (r.cuenta_tipo !== 'tarjeta_credito') {
        efectivoAcumulado -= monto;
        if (acumPorTipo[r.categoria_tipo] !== undefined) acumPorTipo[r.categoria_tipo] += monto;
      }
    } else if (r.tipo_movimiento === 'transferencia') {
      const origenEsTc = r.cuenta_origen_tipo === 'tarjeta_credito';
      const destinoEsTc = r.cuenta_destino_tipo === 'tarjeta_credito';
      // Pago de TC desde cuenta bancaria: AQUÍ sale el cash de verdad.
      if (destinoEsTc && !origenEsTc) efectivoAcumulado -= monto;
      // Transferencia TC→banco (devolución de saldo a favor): suma.
      if (origenEsTc && !destinoEsTc) efectivoAcumulado += monto;
      // Banco→banco: neutral.
    } else if (r.tipo_movimiento === 'regularizacion' && r.cuenta_tipo !== 'tarjeta_credito') {
      if (r.sentido === 'ingreso') {
        efectivoAcumulado += monto;
      } else {
        efectivoAcumulado -= monto;
        acumPorTipo.Gasto += monto;
      }
    }
  }

  const tiposEnSoles = (obj) => Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, aSoles(v)]));

  return res.json({
    ok: true,
    data: {
      anio,
      mes,
      totalIngresos: aSoles(totalIngresos),
      totalGastos: aSoles(totalGastos),
      balance: aSoles(totalIngresos - totalGastos),
      totalPendiente: aSoles(totalPendiente),
      totalPagado: aSoles(totalPagado),
      totalPlan: aSoles(totalPlan),
      totalGenerico: aSoles(totalGenerico),
      registrosTotales: rows.length,
      registrosPagados,
      porcentajeCumplimiento,
      totalesPorTipo: tiposEnSoles(totalesPorTipo),
      pendientePorTipo: tiposEnSoles(pendientePorTipo),
      pagadoPorTipo: tiposEnSoles(pagadoPorTipo),
      efectivoAcumulado: aSoles(efectivoAcumulado),
      acumuladoPorTipo: tiposEnSoles(acumPorTipo)
    }
  });
});

// GET /api/movimientos/reporte/ahorro?anio=2026&modo=real|plan
//
// Tasa de ahorro mensual del año:
//   ingresos  = movimientos/detalles de tipo 'ingreso'
//   consumo   = gastos con categoría Gasto o Deuda (dinero que se fue)
//   inversion = gastos con categoría Inversion (dinero que se guardó)
//   ahorro    = ingresos - consumo      (la inversión cuenta como ahorro)
//   tasa      = ahorro / ingresos * 100
//
// modo=real (por defecto) solo cuenta lo pagado/cobrado; modo=plan cuenta
// todo lo registrado (pendiente + pagado) para ver lo que se proyecta.
// Las transferencias no cuentan (pagar la tarjeta no es un gasto nuevo:
// el gasto ya se registró al comprar con ella).
// Las regularizaciones sí cuentan: sentido 'ingreso' suma a ingresos y
// 'salida' suma a consumo (dinero que no apareció en la cuenta).
// En movimientos con desglose se usan sus detalles (cada uno con su tipo
// y estado), con la categoría de la cabecera. Los CAST ... COLLATE igualan
// la collation de ambas tablas (se crearon con charsets distintos).
const reporteAhorro = asyncHandler(async (req, res) => {
  const anio = Number(req.query.anio) || new Date().getFullYear();
  const modo = req.query.modo === 'plan' ? 'plan' : 'real';
  const usuario_id = req.usuario.id;

  const [rows] = await pool.query(
    `SELECT x.mes, x.tipo, x.categoria_tipo, SUM(x.monto) AS total
     FROM (
       SELECT m.mes,
              CAST(m.tipo_movimiento AS CHAR) COLLATE utf8mb4_unicode_ci AS tipo,
              CAST(c.tipo AS CHAR) COLLATE utf8mb4_unicode_ci AS categoria_tipo,
              m.monto,
              CAST(m.estado AS CHAR) COLLATE utf8mb4_unicode_ci AS estado
       FROM movimientos m
       LEFT JOIN categorias c ON c.id = m.categoria_id
       WHERE m.usuario_id = ? AND m.anio = ? AND m.tiene_detalle = 0
         AND m.tipo_movimiento IN ('ingreso', 'gasto')
       UNION ALL
       SELECT m.mes,
              CAST(CASE WHEN m.sentido = 'ingreso' THEN 'ingreso' ELSE 'gasto' END AS CHAR) COLLATE utf8mb4_unicode_ci AS tipo,
              CAST('Gasto' AS CHAR) COLLATE utf8mb4_unicode_ci AS categoria_tipo,
              m.monto,
              CAST(m.estado AS CHAR) COLLATE utf8mb4_unicode_ci AS estado
       FROM movimientos m
       WHERE m.usuario_id = ? AND m.anio = ? AND m.tipo_movimiento = 'regularizacion'
       UNION ALL
       SELECT m.mes,
              CAST(d.tipo_movimiento AS CHAR) COLLATE utf8mb4_unicode_ci AS tipo,
              CAST(c.tipo AS CHAR) COLLATE utf8mb4_unicode_ci AS categoria_tipo,
              d.monto,
              CAST(d.estado AS CHAR) COLLATE utf8mb4_unicode_ci AS estado
       FROM movimiento_detalles d
       JOIN movimientos m ON m.id = d.movimiento_id
       LEFT JOIN categorias c ON c.id = m.categoria_id
       WHERE m.usuario_id = ? AND m.anio = ? AND m.tiene_detalle = 1
     ) x
     WHERE (? = 'plan' OR x.estado = 'pagado')
     GROUP BY x.mes, x.tipo, x.categoria_tipo`,
    [usuario_id, anio, usuario_id, anio, usuario_id, anio, modo]
  );

  const meses = Array.from({ length: 12 }, (_, i) => ({ mes: i + 1, ingresos: 0, consumo: 0, inversion: 0 }));
  for (const r of rows) {
    const fila = meses[r.mes - 1];
    const centimos = aCentimos(r.total);
    if (r.tipo === 'ingreso') fila.ingresos += centimos;
    else if (r.categoria_tipo === 'Inversion') fila.inversion += centimos;
    else fila.consumo += centimos;
  }

  const tasa = (ahorro, ingresos) => (ingresos > 0 ? Number(((ahorro / ingresos) * 100).toFixed(1)) : null);

  const totales = { ingresos: 0, consumo: 0, inversion: 0 };
  const data = meses.map(f => {
    totales.ingresos += f.ingresos;
    totales.consumo += f.consumo;
    totales.inversion += f.inversion;
    const ahorro = f.ingresos - f.consumo;
    return {
      mes: f.mes,
      ingresos: aSoles(f.ingresos),
      consumo: aSoles(f.consumo),
      inversion: aSoles(f.inversion),
      ahorro: aSoles(ahorro),
      tasa: tasa(ahorro, f.ingresos),
      sinDatos: f.ingresos === 0 && f.consumo === 0 && f.inversion === 0
    };
  });

  const ahorroAnual = totales.ingresos - totales.consumo;
  const conTasa = data.filter(m => m.tasa !== null);
  const mejorMes = conTasa.reduce((mejor, m) => (!mejor || m.tasa > mejor.tasa ? m : mejor), null);

  return res.json({
    ok: true,
    data: {
      anio,
      modo,
      meses: data,
      anual: {
        ingresos: aSoles(totales.ingresos),
        consumo: aSoles(totales.consumo),
        inversion: aSoles(totales.inversion),
        ahorro: aSoles(ahorroAnual),
        tasa: tasa(ahorroAnual, totales.ingresos)
      },
      mejorMes: mejorMes ? { mes: mejorMes.mes, tasa: mejorMes.tasa } : null,
      mesesConIngresos: conTasa.length
    }
  });
});

module.exports = {
  listar, obtener, crear, actualizar, cambiarEstado, moverComoDetalle, eliminar, resumenDashboard, reporteAhorro
};
