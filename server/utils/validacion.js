// Validaciones comunes para los datos que llegan en req.body / req.params.

function esIdValido(valor) {
  const n = Number(valor);
  return Number.isInteger(n) && n > 0;
}

// Monto positivo con máximo 2 decimales y dentro del rango de DECIMAL(10,2).
function esMontoValido(valor, { permitirCero = false } = {}) {
  if (valor === null || valor === undefined || valor === '') return false;
  const texto = String(valor).trim();
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(texto)) return false;
  const n = Number(texto);
  return permitirCero ? n >= 0 : n > 0;
}

// Saldos pueden ser negativos (p. ej. deuda inicial de tarjeta).
function esSaldoValido(valor) {
  if (valor === null || valor === undefined || valor === '') return true;
  return /^-?\d{1,10}(\.\d{1,2})?$/.test(String(valor).trim());
}

// Fecha YYYY-MM-DD que exista realmente en el calendario.
function esFechaValida(valor) {
  if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  const [y, m, d] = valor.split('-').map(Number);
  const fecha = new Date(Date.UTC(y, m - 1, d));
  return fecha.getUTCFullYear() === y && fecha.getUTCMonth() === m - 1 && fecha.getUTCDate() === d;
}

// Hora HH:MM o HH:MM:SS (opcional).
function esHoraValida(valor) {
  if (valor === null || valor === undefined || valor === '') return true;
  return /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(String(valor));
}

function esColorValido(valor) {
  return typeof valor === 'string' && /^#[0-9a-fA-F]{6}$/.test(valor);
}

function esTextoValido(valor, max) {
  return typeof valor === 'string' && valor.trim().length > 0 && valor.trim().length <= max;
}

module.exports = {
  esIdValido, esMontoValido, esSaldoValido, esFechaValida, esHoraValida, esColorValido, esTextoValido
};
