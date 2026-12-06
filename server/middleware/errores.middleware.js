// Envuelve un controlador async para que cualquier error termine en
// manejadorErrores en lugar de repetir try/catch en cada función.
function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

// Error "esperado" con su código HTTP y mensaje para el usuario.
class ErrorHttp extends Error {
  constructor(status, mensaje) {
    super(mensaje);
    this.status = status;
  }
}

// eslint-disable-next-line no-unused-vars
function manejadorErrores(err, req, res, next) {
  if (err instanceof ErrorHttp) {
    return res.status(err.status).json({ ok: false, mensaje: err.message });
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ ok: false, mensaje: 'JSON inválido' });
  }
  if (err.code === 'ER_DUP_ENTRY') {
    return res.status(409).json({ ok: false, mensaje: 'Ya existe un registro con esos datos' });
  }
  console.error(`Error en ${req.method} ${req.originalUrl}:`, err);
  return res.status(500).json({ ok: false, mensaje: 'Error interno del servidor' });
}

module.exports = { asyncHandler, ErrorHttp, manejadorErrores };
