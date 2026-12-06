require('dotenv').config();
const express = require('express');
const http = require('http');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');
const jwt = require('jsonwebtoken');
const { Server } = require('socket.io');

const authRoutes = require('./routes/auth.routes');
const movimientosRoutes = require('./routes/movimientos.routes');
const categoriasRoutes = require('./routes/categorias.routes');
const detallesRoutes = require('./routes/detalles.routes');
const categoriasDetalleRoutes = require('./routes/categorias_detalle.routes');
const cuentasRoutes = require('./routes/cuentas.routes');
const { manejadorErrores } = require('./middleware/errores.middleware');

// Sin JWT_SECRET cualquiera podría firmar tokens: mejor no arrancar.
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  console.error('JWT_SECRET no está definido o es demasiado corto (mínimo 32 caracteres). Revisa tu .env');
  process.exit(1);
}

// Orígenes permitidos (CORS_ORIGINS="https://a.com,https://b.com").
// Vacío = solo el mismo origen que sirve el frontend.
const origenesPermitidos = (process.env.CORS_ORIGINS || '')
  .split(',')
  .map(o => o.trim())
  .filter(Boolean);
const corsOptions = { origin: origenesPermitidos.length > 0 ? origenesPermitidos : false };

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: corsOptions });

// Autentica cada conexión de socket con el mismo JWT usado en la API REST,
// y asigna al socket a una sala privada por usuario.
io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) {
    return next(new Error('No autenticado'));
  }
  jwt.verify(token, process.env.JWT_SECRET, (err, usuario) => {
    if (err) return next(new Error('Token inválido'));
    socket.usuario = usuario;
    next();
  });
});

app.set('io', io);
app.set('trust proxy', 1); // para que el rate limit vea la IP real detrás de un proxy

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      // Los estilos inline (atributos style) se usan para colores de categorías/cuentas
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com'],
      connectSrc: ["'self'"],
      imgSrc: ["'self'", 'data:'],
      // No forzar https: la app suele usarse en http://localhost o en la red local
      upgradeInsecureRequests: null
    }
  }
}));
app.use(cors(corsOptions));
app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

// Máx. 10 intentos de login por IP cada 15 minutos.
const limiteLogin = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { ok: false, mensaje: 'Demasiados intentos de inicio de sesión. Intenta de nuevo en 15 minutos.' }
});

// Límite general para el resto de la API.
const limiteApi = rateLimit({
  windowMs: 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { ok: false, mensaje: 'Demasiadas solicitudes. Espera un momento.' }
});

app.use('/api/auth/login', limiteLogin);
app.use('/api', limiteApi);

app.use('/api/auth', authRoutes);
app.use('/api/movimientos', movimientosRoutes);
app.use('/api/categorias', categoriasRoutes);
app.use('/api/detalles', detallesRoutes);
app.use('/api/categorias-detalle', categoriasDetalleRoutes);
app.use('/api/cuentas', cuentasRoutes);

app.get('/api/health', (req, res) => {
  res.json({ ok: true, mensaje: 'API funcionando correctamente' });
});

app.use('/api', (req, res) => {
  res.status(404).json({ ok: false, mensaje: 'Ruta no encontrada' });
});

app.use(manejadorErrores);

io.on('connection', (socket) => {
  const sala = `usuario_${socket.usuario.id}`;
  socket.join(sala);
  console.log(`Cliente conectado: ${socket.id} (usuario ${socket.usuario.username})`);

  socket.on('disconnect', () => {
    console.log('Cliente desconectado:', socket.id);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Servidor corriendo en http://localhost:${PORT}`);
});
