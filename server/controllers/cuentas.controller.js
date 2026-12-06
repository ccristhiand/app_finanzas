// server/controllers/cuentas.controller.js
const pool = require('../config/db');
const { esTextoValido, esSaldoValido, esMontoValido, esColorValido, esFechaValida } = require('../utils/validacion');
const { sqlSaldo, paramsSaldo, FILTRO_HASTA_MES, saldoCuentaAFecha } = require('../services/saldos.service');

const TIPOS_VALIDOS = ['efectivo', 'ahorros', 'corriente', 'tarjeta_credito', 'billetera_digital', 'otro'];

// Devuelve un mensaje de error o null si los campos de la cuenta son válidos.
function validarCamposCuenta({ nombre, tipo, saldo_inicial, color, limite_credito }) {
  if (!esTextoValido(nombre, 100)) return 'El nombre de la cuenta es obligatorio (máx. 100 caracteres)';
  if (tipo && !TIPOS_VALIDOS.includes(tipo)) return 'Tipo de cuenta inválido';
  if (!esSaldoValido(saldo_inicial)) return 'El saldo inicial no es un número válido';
  if (color && !esColorValido(color)) return 'El color debe tener el formato #RRGGBB';
  if (limite_credito !== undefined && limite_credito !== null && limite_credito !== '' &&
      !esMontoValido(limite_credito, { permitirCero: true })) {
    return 'El límite de crédito debe ser un número positivo';
  }
  return null;
}

function validarDiaMes(valor, nombreCampo) {
  if (valor === undefined || valor === null || valor === '') return null;
  const n = Number(valor);
  if (!Number.isInteger(n) || n < 1 || n > 31) {
    throw new Error(`${nombreCampo} debe ser un número entre 1 y 31`);
  }
  return n;
}

function calcularProximaFechaPago(diaPago) {
  if (!diaPago) return null;
  const hoy = new Date();
  let anio = hoy.getFullYear();
  let mes = hoy.getMonth();
  const diaHoy = hoy.getDate();

  if (diaHoy > diaPago) {
    mes += 1;
    if (mes > 11) { mes = 0; anio += 1; }
  }

  const ultimoDiaDelMes = new Date(anio, mes + 1, 0).getDate();
  const dia = Math.min(diaPago, ultimoDiaDelMes);
  return new Date(anio, mes, dia).toISOString().slice(0, 10);
}

// GET /api/cuentas
async function listar(req, res) {
  try {
    const [rows] = await pool.query(
      'SELECT * FROM cuentas WHERE usuario_id = ? ORDER BY activa DESC, nombre',
      [req.usuario.id]
    );
    return res.json({ ok: true, data: rows });
  } catch (error) {
    console.error('Error al listar cuentas:', error);
    return res.status(500).json({ ok: false, mensaje: 'Error interno del servidor' });
  }
}

// GET /api/cuentas/saldos?anio=2026&mes=6
// Saldo de cada cuenta hasta el mes indicado (incluido). El cálculo
// (saldo inicial + movimientos, detalles, transferencias y regularizaciones
// pagadas) vive en services/saldos.service.js.
async function listarConSaldo(req, res) {
  try {
    const usuario_id = req.usuario.id;
    const anio = req.query.anio || new Date().getFullYear();
    const mes = req.query.mes || (new Date().getMonth() + 1);

    const [rows] = await pool.query(
      `SELECT
        c.id, c.nombre, c.tipo, c.color, c.saldo_inicial, c.activa,
        c.limite_credito, c.dia_corte, c.dia_pago,
        ${sqlSaldo(FILTRO_HASTA_MES)} AS saldo_actual
      FROM cuentas c
      WHERE c.usuario_id = ? AND c.activa = 1
      ORDER BY c.nombre`,
      [...paramsSaldo([anio, anio, mes]), usuario_id]
    );

    const data = rows.map(r => {
      const saldoActual = Number(r.saldo_actual);
      const esTarjeta = r.tipo === 'tarjeta_credito';

      const base = {
        ...r,
        saldo_inicial: Number(r.saldo_inicial),
        saldo_actual: saldoActual,
        limite_credito: r.limite_credito !== null ? Number(r.limite_credito) : null
      };

      if (!esTarjeta) return base;

      const deudaActual = saldoActual < 0 ? Number((-saldoActual).toFixed(2)) : 0;
      const aFavor = saldoActual > 0 ? Number(saldoActual.toFixed(2)) : 0;
      const disponible = base.limite_credito !== null
        ? Number((base.limite_credito - deudaActual).toFixed(2))
        : null;
      const porcentajeUso = base.limite_credito
        ? Number(((deudaActual / base.limite_credito) * 100).toFixed(1))
        : null;

      return {
        ...base,
        deuda_actual: deudaActual,
        a_favor: aFavor,
        disponible,
        porcentaje_uso: porcentajeUso,
        proxima_fecha_pago: calcularProximaFechaPago(r.dia_pago)
      };
    });

    return res.json({ ok: true, data });
  } catch (error) {
    console.error('Error al calcular saldos de cuentas:', error);
    return res.status(500).json({ ok: false, mensaje: 'Error interno del servidor' });
  }
}

// POST /api/cuentas
async function crear(req, res) {
  try {
    const usuario_id = req.usuario.id;
    const { nombre, tipo, saldo_inicial, color, limite_credito, dia_corte, dia_pago } = req.body;

    const errorCampos = validarCamposCuenta(req.body);
    if (errorCampos) {
      return res.status(400).json({ ok: false, mensaje: errorCampos });
    }

    let diaCorteValido, diaPagoValido;
    try {
      diaCorteValido = validarDiaMes(dia_corte, 'El día de corte');
      diaPagoValido = validarDiaMes(dia_pago, 'El día de pago');
    } catch (errValidacion) {
      return res.status(400).json({ ok: false, mensaje: errValidacion.message });
    }

    const [result] = await pool.query(
      `INSERT INTO cuentas (usuario_id, nombre, tipo, saldo_inicial, color, limite_credito, dia_corte, dia_pago)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [usuario_id, nombre.trim(), tipo || 'otro', saldo_inicial || 0, color || '#0F766E',
       limite_credito || null, diaCorteValido, diaPagoValido]
    );

    const [rows] = await pool.query('SELECT * FROM cuentas WHERE id = ?', [result.insertId]);
    return res.status(201).json({ ok: true, data: rows[0] });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ ok: false, mensaje: 'Ya tienes una cuenta con ese nombre' });
    }
    console.error('Error al crear cuenta:', error);
    return res.status(500).json({ ok: false, mensaje: 'Error interno del servidor' });
  }
}

// PUT /api/cuentas/:id
async function actualizar(req, res) {
  try {
    const { id } = req.params;
    const usuario_id = req.usuario.id;
    const { nombre, tipo, saldo_inicial, color, limite_credito, dia_corte, dia_pago } = req.body;

    const [existe] = await pool.query('SELECT id FROM cuentas WHERE id = ? AND usuario_id = ?', [id, usuario_id]);
    if (existe.length === 0) {
      return res.status(404).json({ ok: false, mensaje: 'Cuenta no encontrada' });
    }
    const errorCampos = validarCamposCuenta(req.body);
    if (errorCampos) {
      return res.status(400).json({ ok: false, mensaje: errorCampos });
    }

    let diaCorteValido, diaPagoValido;
    try {
      diaCorteValido = validarDiaMes(dia_corte, 'El día de corte');
      diaPagoValido = validarDiaMes(dia_pago, 'El día de pago');
    } catch (errValidacion) {
      return res.status(400).json({ ok: false, mensaje: errValidacion.message });
    }

    await pool.query(
      `UPDATE cuentas SET nombre = ?, tipo = ?, saldo_inicial = ?, color = ?,
        limite_credito = ?, dia_corte = ?, dia_pago = ?
       WHERE id = ? AND usuario_id = ?`,
      [nombre.trim(), tipo || 'otro', saldo_inicial || 0, color || '#0F766E',
       limite_credito || null, diaCorteValido, diaPagoValido, id, usuario_id]
    );

    const [rows] = await pool.query('SELECT * FROM cuentas WHERE id = ?', [id]);
    return res.json({ ok: true, data: rows[0] });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ ok: false, mensaje: 'Ya tienes una cuenta con ese nombre' });
    }
    console.error('Error al actualizar cuenta:', error);
    return res.status(500).json({ ok: false, mensaje: 'Error interno del servidor' });
  }
}

// PATCH /api/cuentas/:id/activa
async function cambiarActiva(req, res) {
  try {
    const { id } = req.params;
    const usuario_id = req.usuario.id;
    const { activa } = req.body;

    const [existe] = await pool.query('SELECT id FROM cuentas WHERE id = ? AND usuario_id = ?', [id, usuario_id]);
    if (existe.length === 0) {
      return res.status(404).json({ ok: false, mensaje: 'Cuenta no encontrada' });
    }

    await pool.query('UPDATE cuentas SET activa = ? WHERE id = ? AND usuario_id = ?', [activa ? 1 : 0, id, usuario_id]);
    const [rows] = await pool.query('SELECT * FROM cuentas WHERE id = ?', [id]);
    return res.json({ ok: true, data: rows[0] });
  } catch (error) {
    console.error('Error al cambiar estado de cuenta:', error);
    return res.status(500).json({ ok: false, mensaje: 'Error interno del servidor' });
  }
}

// DELETE /api/cuentas/:id
async function eliminar(req, res) {
  try {
    const { id } = req.params;
    const usuario_id = req.usuario.id;

    const [existe] = await pool.query('SELECT id FROM cuentas WHERE id = ? AND usuario_id = ?', [id, usuario_id]);
    if (existe.length === 0) {
      return res.status(404).json({ ok: false, mensaje: 'Cuenta no encontrada' });
    }

    // Verifica que no haya movimientos ni detalles usando esta cuenta
    const [enUsoMov] = await pool.query(
      `SELECT id FROM movimientos
       WHERE usuario_id = ? AND (cuenta_id = ? OR cuenta_origen_id = ? OR cuenta_destino_id = ?)
       LIMIT 1`,
      [usuario_id, id, id, id]
    );
    const [enUsoDet] = await pool.query(
      `SELECT d.id FROM movimiento_detalles d
       JOIN movimientos m ON m.id = d.movimiento_id
       WHERE m.usuario_id = ? AND d.cuenta_id = ?
       LIMIT 1`,
      [usuario_id, id]
    );

    if (enUsoMov.length > 0 || enUsoDet.length > 0) {
      return res.status(400).json({
        ok: false,
        mensaje: 'No se puede eliminar: esta cuenta tiene movimientos o detalles asociados. Desactívala en su lugar.'
      });
    }

    await pool.query('DELETE FROM cuentas WHERE id = ? AND usuario_id = ?', [id, usuario_id]);
    return res.json({ ok: true, mensaje: 'Cuenta eliminada correctamente' });
  } catch (error) {
    console.error('Error al eliminar cuenta:', error);
    return res.status(500).json({ ok: false, mensaje: 'Error interno del servidor' });
  }
}

// GET /api/cuentas/:id/saldo?fecha=YYYY-MM-DD
// Saldo de una cuenta al cierre de esa fecha (incluida). Lo usa el formulario
// de regularización para mostrar la diferencia antes de guardarla.
async function saldoAFecha(req, res) {
  try {
    const fecha = req.query.fecha || new Date().toISOString().slice(0, 10);
    if (!esFechaValida(fecha)) {
      return res.status(400).json({ ok: false, mensaje: 'La fecha no es válida (formato YYYY-MM-DD)' });
    }
    const cuenta = await saldoCuentaAFecha(req.params.id, req.usuario.id, fecha);
    if (!cuenta) {
      return res.status(404).json({ ok: false, mensaje: 'Cuenta no encontrada' });
    }
    return res.json({ ok: true, data: { id: cuenta.id, nombre: cuenta.nombre, tipo: cuenta.tipo, fecha, saldo: Number(cuenta.saldo) } });
  } catch (error) {
    console.error('Error al calcular saldo a fecha:', error);
    return res.status(500).json({ ok: false, mensaje: 'Error interno del servidor' });
  }
}

module.exports = { listar, listarConSaldo, saldoAFecha, crear, actualizar, cambiarActiva, eliminar };