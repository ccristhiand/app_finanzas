# Gestor Financiero Personal

Aplicación web (Express + MySQL + Socket.io) para controlar ingresos, gastos, cuentas y tarjetas de crédito, con checklist de pagos, desglose de movimientos en detalles y actualización en tiempo real.

## Funcionalidades

- **Movimientos**: ingresos, gastos y transferencias entre cuentas, y regularizaciones de cuenta, de tipo *plan* o *genérico*, con estado pendiente/pagado.
- **Detalles (desglose)**: un movimiento puede dividirse en detalles (p. ej. "Pasajes" → "Moto", "Bus"), cada uno con su tipo, cuenta, categoría de detalle y estado. El monto y el estado de la cabecera se calculan solos.
- **Arrastrar y soltar**: convertir un movimiento en detalle de otro, o mover detalles entre movimientos.
- **Cuentas**: efectivo, ahorros, corriente, billeteras digitales y tarjetas de crédito (límite, día de corte y de pago). El saldo se calcula a partir de los movimientos pagados.
- **Regularización de cuentas**: indicas el saldo real de una cuenta (banco, billetera, efectivo contado) y el sistema registra un ingreso o una salida por la diferencia. Queda guardada como un movimiento más y cuenta en los reportes: un ingreso suma a ingresos y una salida suma a gastos (dashboard, tasa de ahorro y totales del rango de fechas).
- **Búsqueda por fechas**: el Checklist puede listar los movimientos entre una fecha de inicio y una de fin, con totales del rango.
- **Tasa de ahorro**: reporte anual por mes (real o con lo planificado).
- **Dashboard**: KPIs del mes, % de cumplimiento, pendiente vs. pagado por tipo y efectivo acumulado.
- **Tiempo real**: cada cambio se emite por Socket.io a las pestañas abiertas del mismo usuario.
- **App instalable (PWA)**: en Chrome/Edge aparece el botón "Instalar" en la barra de direcciones y la app se abre en su propia ventana, con su icono. Los datos siempre se piden al servidor (no se guardan saldos en caché). La instalación requiere `localhost` o HTTPS.

## Estructura

```
├── database/
│   ├── schemav2.sql               # Esquema completo para una base NUEVA (recomendado)
│   ├── schema.sql                 # Esquema antiguo + migraciones v1/v2 (histórico)
│   ├── migracion_v6_indices.sql   # Índices nuevos para bases ya existentes
│   ├── migracion_v7_regularizacion.sql # Tipo de movimiento "regularizacion"
│   └── inserts_movimientos.sql    # Movimientos migrados desde plan.xlsx
├── server/
│   ├── index.js                   # Express + Socket.io + seguridad (helmet, CORS, rate limit)
│   ├── config/                    # db.js (pool MySQL), transaccion.js
│   ├── middleware/                # auth (JWT), errores (asyncHandler + manejador central)
│   ├── controllers/               # auth, movimientos, detalles, cuentas, categorías
│   ├── services/                  # recálculo de movimientos con detalle
│   ├── utils/validacion.js        # validación de montos, fechas, colores, etc.
│   ├── scripts/crear-usuario.js   # alta de usuarios / cambio de contraseña
│   └── routes/
├── public/                        # Frontend estático (HTML + CSS + JS sin framework)
├── .env.example
└── package.json
```

## Instalación

### 1. Base de datos (MySQL 8+)

```bash
mysql -u root -p < database/schemav2.sql
# opcional: datos migrados del plan
mysql -u root -p gestor_financiero < database/inserts_movimientos.sql
```

Si ya tienes una base creada con una versión anterior, aplica (en orden) las que te falten:

```bash
mysql -u root -p gestor_financiero < database/migracion_v6_indices.sql
mysql -u root -p gestor_financiero < database/migracion_v7_regularizacion.sql
```

### 2. Configuración

```bash
cp .env.example .env
```

Completa los datos de MySQL y genera un `JWT_SECRET` propio (mínimo 32 caracteres; el servidor no arranca sin él):

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

`CORS_ORIGINS` solo hace falta si el frontend se sirve desde otro dominio (lista separada por comas). Vacío = solo el mismo origen.

> ⚠️ Nunca subas `.env` al repositorio (ya está en `.gitignore`).

### 3. Usuarios

Los scripts SQL no crean usuarios. Créalos (o cambia su contraseña) con:

```bash
npm install
npm run crear-usuario -- miusuario "Mi Nombre" admin
```

La contraseña se pide por consola (mínimo 8 caracteres) y se guarda con bcrypt. Al crear un usuario nuevo se le crea también su cuenta "Efectivo".

### 4. Ejecutar

```bash
npm start        # o: npm run dev (con nodemon)
```

Abre `http://localhost:3000/login.html`.

## API

Todas las rutas (salvo login y health) requieren `Authorization: Bearer <token>`.

| Método | Ruta | Descripción |
|---|---|---|
| POST | `/api/auth/login` | Inicio de sesión (máx. 10 intentos / 15 min por IP) |
| GET | `/api/auth/perfil` | Usuario autenticado |
| GET | `/api/movimientos?anio=&mes=&tipo_registro=&estado=` | Listado con filtros |
| GET | `/api/movimientos?desde=YYYY-MM-DD&hasta=YYYY-MM-DD` | Listado por rango de fechas (ignora anio/mes) |
| POST | `/api/movimientos` con `tipo_movimiento: "regularizacion"`, `cuenta_id`, `saldo_real`, `fecha` | Regulariza una cuenta |
| GET | `/api/movimientos/reporte/ahorro?anio=&modo=real|plan` | Tasa de ahorro mensual |
| GET | `/api/movimientos/resumen/dashboard?anio=&mes=` | KPIs del dashboard |
| GET / POST / PUT / DELETE | `/api/movimientos[/:id]` | CRUD de movimientos |
| PATCH | `/api/movimientos/:id/estado` | Marcar pagado/pendiente |
| PATCH | `/api/movimientos/:id/mover-a/:destinoId` | Convertir en detalle de otro movimiento |
| GET / POST | `/api/detalles/movimiento/:movimientoId` | Detalles de un movimiento |
| PUT / DELETE | `/api/detalles/:id` | Editar / eliminar detalle |
| PATCH | `/api/detalles/:id/estado` | Marcar detalle pagado/pendiente |
| PATCH | `/api/detalles/:id/mover` | Mover detalle a otro movimiento |
| GET / POST / PUT / DELETE | `/api/cuentas[/:id]` | CRUD de cuentas |
| GET | `/api/cuentas/saldos?anio=&mes=` | Cuentas con saldo calculado |
| GET | `/api/cuentas/:id/saldo?fecha=YYYY-MM-DD` | Saldo de una cuenta al cierre de esa fecha |
| PATCH | `/api/cuentas/:id/activa` | Activar / desactivar cuenta |
| GET | `/api/categorias` | Categorías de cabecera |
| GET / POST | `/api/categorias-detalle` | Categorías de detalle |

Eventos de Socket.io (sala privada por usuario): `movimiento:creado`, `movimiento:actualizado`, `movimiento:estado-cambiado`, `movimiento:eliminado`, `detalle:creado`, `detalle:actualizado`, `detalle:movido`, `detalle:eliminado`.

## Notas de diseño

- **Montos**: positivos, hasta 2 decimales. Los totales del dashboard se suman en céntimos enteros y el recálculo de detalles se hace en SQL (`DECIMAL`) para evitar errores de redondeo.
- **Transferencias**: son neutras en el dashboard (no cuentan como ingreso, gasto, pendiente ni pagado).
- **Regularizaciones**: guardan la diferencia (siempre positiva) y su `sentido` (`ingreso` o `salida`); se aplican al instante y no se editan (se eliminan y se registra otra). Afectan el saldo de la cuenta y cuentan como ingreso o gasto pagado del mes. En el efectivo acumulado, una regularización de tarjeta de crédito se trata como cualquier gasto con tarjeta (no resta efectivo hasta que pagas la tarjeta).
- **Efectivo acumulado**: un gasto con tarjeta de crédito no resta efectivo hasta que se registra la transferencia de pago a la tarjeta.
- **Operaciones de varios pasos** (mover movimientos/detalles, recálculos) se ejecutan en transacciones.

## Migración desde plan.xlsx

Cada fila (Año, Mes) del Excel se migró concepto por concepto a `movimientos`, con `tipo_registro = 'plan'` y `estado = 'pendiente'`. Los valores nulos o en cero no generan movimiento, y las columnas calculadas del Excel (`Ingresos Totales`, `TOTALES`, `Efectivo Acumulado`) no se migran porque se recalculan en el dashboard.
