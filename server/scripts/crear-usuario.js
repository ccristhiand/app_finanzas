// Crea un usuario (o cambia su contraseña si ya existe) pidiendo la contraseña
// por consola, para no dejarla escrita en scripts SQL ni en el historial.
//
// Uso:  npm run crear-usuario -- <username> ["Nombre"] [admin|usuario]
require('dotenv').config();
const readline = require('readline');
const bcrypt = require('bcrypt');
const pool = require('../config/db');

function preguntarOculto(texto) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl._writeToOutput = (s) => { if (s.includes(texto)) rl.output.write(s); else rl.output.write('*'); };
    rl.question(texto, (resp) => { rl.close(); process.stdout.write('\n'); resolve(resp); });
  });
}

async function main() {
  const [username, nombre = null, rol = 'usuario'] = process.argv.slice(2);
  if (!username) {
    console.error('Uso: npm run crear-usuario -- <username> ["Nombre"] [admin|usuario]');
    process.exit(1);
  }
  if (!['admin', 'usuario'].includes(rol)) {
    console.error('El rol debe ser "admin" o "usuario"');
    process.exit(1);
  }

  const password = await preguntarOculto('Contraseña: ');
  const confirmacion = await preguntarOculto('Repite la contraseña: ');
  if (password !== confirmacion) { console.error('Las contraseñas no coinciden'); process.exit(1); }
  if (password.length < 8) { console.error('Usa al menos 8 caracteres'); process.exit(1); }

  const hash = await bcrypt.hash(password, 12);
  const [existe] = await pool.query('SELECT id FROM usuarios WHERE username = ?', [username]);

  if (existe.length > 0) {
    await pool.query('UPDATE usuarios SET password_hash = ? WHERE id = ?', [hash, existe[0].id]);
    console.log(`Contraseña actualizada para "${username}".`);
  } else {
    const [r] = await pool.query(
      'INSERT INTO usuarios (username, password_hash, nombre, rol, activo) VALUES (?, ?, ?, ?, 1)',
      [username, hash, nombre, rol]
    );
    await pool.query(
      `INSERT INTO cuentas (usuario_id, nombre, tipo, saldo_inicial, color) VALUES (?, 'Efectivo', 'efectivo', 0, '#0F766E')`,
      [r.insertId]
    );
    console.log(`Usuario "${username}" creado (id ${r.insertId}) con su cuenta "Efectivo".`);
  }
  await pool.end();
}

main().catch((err) => { console.error(err.message); process.exit(1); });
