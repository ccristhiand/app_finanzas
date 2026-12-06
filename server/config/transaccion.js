const pool = require('./db');

// Ejecuta fn(conn) dentro de una transacción: si algo falla, se deshacen
// todos los cambios (no quedan movimientos a medio mover ni duplicados).
async function conTransaccion(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const resultado = await fn(conn);
    await conn.commit();
    return resultado;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = { conTransaccion };
