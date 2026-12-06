-- =========================================================
-- GESTOR FINANCIERO PERSONAL - ESQUEMA DE BASE DE DATOS (MySQL 8+)
-- Versión consolidada: incluye detalle de movimientos y
-- categorías de detalle ya integradas (no requiere migraciones
-- adicionales en una base de datos nueva).
-- =========================================================

CREATE DATABASE IF NOT EXISTS gestor_financiero
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

USE gestor_financiero;

-- ---------------------------------------------------------
-- TABLA: usuarios
-- ---------------------------------------------------------
CREATE TABLE usuarios (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  username      VARCHAR(50) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  nombre        VARCHAR(100) DEFAULT NULL,
  rol           ENUM('admin','usuario') NOT NULL DEFAULT 'usuario',
  activo        TINYINT(1) NOT NULL DEFAULT 1,
  creado_en     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- ---------------------------------------------------------
-- TABLA: categorias
-- Tipifica el movimiento a nivel de cabecera: Ingreso, Gasto,
-- Deuda, Inversion
-- ---------------------------------------------------------
CREATE TABLE categorias (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  nombre      VARCHAR(50) NOT NULL UNIQUE,
  tipo        ENUM('Ingreso','Gasto','Deuda','Inversion') NOT NULL,
  color       VARCHAR(7) DEFAULT '#4F46E5',
  icono       VARCHAR(50) DEFAULT 'tag'
) ENGINE=InnoDB;

-- ---------------------------------------------------------
-- TABLA: categorias_detalle
-- Sectoriza el gasto dentro del DESGLOSE de un movimiento
-- (Movilidad, Gastos Hormiga, Servicios, Ingresos, Ahorro, etc.)
-- Se crea antes de movimiento_detalles porque esta última la
-- referencia por FK.
-- ---------------------------------------------------------
CREATE TABLE categorias_detalle (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  nombre     VARCHAR(100) NOT NULL UNIQUE,
  color      VARCHAR(20) NOT NULL DEFAULT '#0F766E',
  creado_en  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- ---------------------------------------------------------
-- TABLA PRINCIPAL: movimientos
-- Centraliza ingresos y gastos, planificados y genéricos.
-- tiene_detalle indica si el monto/estado de este movimiento
-- se calcula automáticamente a partir de movimiento_detalles.
-- ---------------------------------------------------------
CREATE TABLE movimientos (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  usuario_id      INT NOT NULL,
  categoria_id    INT NOT NULL,
  concepto        VARCHAR(150) NOT NULL,
  tipo_movimiento ENUM('ingreso','gasto') NOT NULL,
  monto           DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  fecha           DATE NOT NULL,
  anio            INT GENERATED ALWAYS AS (YEAR(fecha)) STORED,
  mes             INT GENERATED ALWAYS AS (MONTH(fecha)) STORED,
  tipo_registro   ENUM('plan','generico') NOT NULL DEFAULT 'generico',
  estado          ENUM('pendiente','pagado') NOT NULL DEFAULT 'pendiente',
  tiene_detalle   TINYINT(1) NOT NULL DEFAULT 0,
  descripcion     VARCHAR(255) DEFAULT NULL,
  creado_en       TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actualizado_en  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_mov_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
  CONSTRAINT fk_mov_categoria FOREIGN KEY (categoria_id) REFERENCES categorias(id),
  INDEX idx_usuario_anio_mes (usuario_id, anio, mes),
  INDEX idx_tipo_registro (tipo_registro),
  INDEX idx_estado (estado)
) ENGINE=InnoDB;

-- ---------------------------------------------------------
-- TABLA: movimiento_detalles
-- Desglose de un movimiento (ej. "Pasajes" -> "Moto", "Bus",
-- "Bus Regreso"), cada uno con su propia hora, monto, checkbox
-- de pagado y categoría de detalle opcional.
-- ---------------------------------------------------------
CREATE TABLE movimiento_detalles (
  id                    INT AUTO_INCREMENT PRIMARY KEY,
  movimiento_id         INT NOT NULL,
  concepto              VARCHAR(150) NOT NULL,
  monto                 DECIMAL(10,2) NOT NULL,
  fecha                 DATE NOT NULL,
  hora                  TIME NULL,
  estado                ENUM('pendiente','pagado') NOT NULL DEFAULT 'pendiente',
  categoria_detalle_id  INT NULL,
  creado_en             DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actualizado_en        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_detalle_movimiento FOREIGN KEY (movimiento_id)
    REFERENCES movimientos(id) ON DELETE CASCADE,
  CONSTRAINT fk_detalle_categoria_detalle FOREIGN KEY (categoria_detalle_id)
    REFERENCES categorias_detalle(id) ON DELETE SET NULL,
  INDEX idx_detalle_movimiento (movimiento_id)
) ENGINE=InnoDB;



-- =========================================================
-- MIGRACIÓN v3: Cuentas + Transferencias entre cuentas
-- =========================================================

-- 1) Tabla de cuentas, PERSONAL por usuario (cada quien ve solo
--    las suyas, igual que sus movimientos).
CREATE TABLE IF NOT EXISTS cuentas (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  usuario_id    INT NOT NULL,
  nombre        VARCHAR(100) NOT NULL,
  tipo          ENUM('efectivo','ahorros','corriente','tarjeta_credito','billetera_digital','otro') NOT NULL DEFAULT 'otro',
  saldo_inicial DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  color         VARCHAR(7) DEFAULT '#0F766E',
  activa        TINYINT(1) NOT NULL DEFAULT 1,
  creado_en     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_cuenta_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
  UNIQUE KEY uq_cuenta_usuario_nombre (usuario_id, nombre)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 2) `movimientos`: se agrega 'transferencia' como tipo, la categoría
--    pasa a ser opcional (una transferencia no tiene categoría de
--    Ingreso/Gasto/Deuda/Inversión) y se agregan las 3 columnas de
--    cuenta. cuenta_id se usa para ingreso/gasto; cuenta_origen_id y
--    cuenta_destino_id se usan solo para transferencia.
ALTER TABLE movimientos
  MODIFY COLUMN tipo_movimiento ENUM('ingreso','gasto','transferencia') NOT NULL,
  MODIFY COLUMN categoria_id INT NULL,
  ADD COLUMN cuenta_id INT NULL AFTER categoria_id,
  ADD COLUMN cuenta_origen_id INT NULL AFTER cuenta_id,
  ADD COLUMN cuenta_destino_id INT NULL AFTER cuenta_origen_id,
  ADD CONSTRAINT fk_mov_cuenta FOREIGN KEY (cuenta_id) REFERENCES cuentas(id),
  ADD CONSTRAINT fk_mov_cuenta_origen FOREIGN KEY (cuenta_origen_id) REFERENCES cuentas(id),
  ADD CONSTRAINT fk_mov_cuenta_destino FOREIGN KEY (cuenta_destino_id) REFERENCES cuentas(id);

-- 3) Cuenta por defecto "Efectivo" para cada usuario ya existente.
INSERT INTO cuentas (usuario_id, nombre, tipo, saldo_inicial, color)
SELECT id, 'Efectivo', 'efectivo', 0.00, '#0F766E' FROM usuarios;

-- 4) Backfill: todos los movimientos de ingreso/gasto que ya existían
--    (sin cuenta) quedan asignados a la cuenta "Efectivo" de su usuario.
UPDATE movimientos m
JOIN cuentas c ON c.usuario_id = m.usuario_id AND c.nombre = 'Efectivo'
SET m.cuenta_id = c.id
WHERE m.tipo_movimiento IN ('ingreso', 'gasto')
  AND m.cuenta_id IS NULL;

-- Nota sobre el saldo: se calcula al vuelo (no se guarda en ninguna
-- columna), sumando saldo_inicial + movimientos PAGADOS de esa cuenta.
-- El nuevo endpoint GET /api/cuentas/saldos hace ese cálculo.


-- =========================================================
-- MIGRACIÓN v4: Tarjetas de crédito (límite + fechas de corte/pago)
-- =========================================================
 
ALTER TABLE cuentas
  ADD COLUMN limite_credito DECIMAL(12,2) NULL AFTER saldo_inicial,
  ADD COLUMN dia_corte TINYINT NULL AFTER limite_credito,
  ADD COLUMN dia_pago TINYINT NULL AFTER dia_corte,
  ADD CONSTRAINT chk_dia_corte CHECK (dia_corte IS NULL OR (dia_corte BETWEEN 1 AND 31)),
  ADD CONSTRAINT chk_dia_pago CHECK (dia_pago IS NULL OR (dia_pago BETWEEN 1 AND 31));
 
-- Notas de diseño:
-- - Estos 3 campos solo tienen sentido para cuentas tipo 'tarjeta_credito',
--   pero se dejan NULL-able porque una cuenta de efectivo/ahorros no los usa.
-- - El saldo de una tarjeta se sigue calculando IGUAL que las demás cuentas
--   (saldo_inicial + gastos/ingresos/transferencias pagadas). Un gasto con
--   cuenta_id = tarjeta hace que el saldo baje (se vuelve negativo = deuda).
--   Pagar la tarjeta es una TRANSFERENCIA normal con cuenta_destino = tarjeta
--   (no se necesita ningún tipo de movimiento nuevo).
-- - "Disponible" y "% usado" se calculan en el backend a partir de
--   limite_credito y el saldo actual, no se guardan como columna.



-- =========================================================
-- MIGRACIÓN v5: tipo_movimiento y cuenta_id en movimiento_detalles
-- =========================================================
 
-- 1) Tipo de movimiento por detalle (ingreso o gasto).
--    DEFAULT 'gasto' para que los detalles ya existentes
--    mantengan el comportamiento anterior sin cambios.
ALTER TABLE movimiento_detalles
  ADD COLUMN tipo_movimiento ENUM('ingreso','gasto') NOT NULL DEFAULT 'gasto' AFTER concepto;
 
-- 2) Cuenta asociada al detalle.
--    NULL-able: los detalles existentes no tienen cuenta asignada
--    (siguen heredando la cuenta de la cabecera del movimiento).
ALTER TABLE movimiento_detalles
  ADD COLUMN cuenta_id INT NULL AFTER categoria_detalle_id,
  ADD CONSTRAINT fk_detalle_cuenta FOREIGN KEY (cuenta_id)
    REFERENCES cuentas(id) ON DELETE SET NULL;
 
-- 3) Backfill retrocompatible: los detalles ya cargados toman
--    la cuenta del movimiento cabecera al que pertenecen,
--    solo si la cabecera tiene cuenta_id asignada.
UPDATE movimiento_detalles d
JOIN movimientos m ON m.id = d.movimiento_id
SET d.cuenta_id = m.cuenta_id
WHERE m.cuenta_id IS NOT NULL
  AND d.cuenta_id IS NULL;
 
-- Nota: el tipo_movimiento queda como 'gasto' (el DEFAULT) para
-- todos los detalles existentes, que es correcto para la mayoría
-- (pasajes, gastos hormiga, servicios). Solo los detalles de
-- movimientos de ingreso con desglose se actualizarán al editar.
 










-- =========================================================
-- DATOS INICIALES: CATEGORIAS (cabecera de movimiento)
-- =========================================================
INSERT INTO categorias (nombre, tipo, color, icono) VALUES
  ('Ingreso',   'Ingreso',   '#10B981', 'trending-up'),
  ('Gasto',     'Gasto',     '#EF4444', 'shopping-cart'),
  ('Deuda',     'Deuda',     '#F59E0B', 'credit-card'),
  ('Inversion', 'Inversion', '#3B82F6', 'piggy-bank');

-- =========================================================
-- DATOS INICIALES: CATEGORIAS_DETALLE (sectorización del desglose)
-- =========================================================
INSERT INTO categorias_detalle (nombre, color) VALUES
  ('Movilidad',       '#0F766E'),
  ('Gastos Hormiga',  '#B66B05'),
  ('Servicios',       '#3B4FCB'),
  ('Ingresos',        '#1F9D7C'),
  ('Ahorro',          '#4B4FCB'),
  ('Alimentación',    '#E0584A'),
  ('Salud',           '#0EA5A5'),
  ('Mascotas',       '#F277DA'),
  ('Otros',           '#5C6F6B');

-- =========================================================
-- USUARIOS
-- No se incluyen usuarios con contraseña en este script.
-- Crea el tuyo con:  npm run crear-usuario -- <username> "<nombre>" admin
-- (crea también su cuenta "Efectivo" por defecto)
-- =========================================================

-- =========================================================
-- A continuación, ejecutar inserts_movimientos.sql para cargar
-- la migración completa del plan financiero (plan.xlsx)
-- =========================================================
-- =========================================================
-- =========================================================
-- Una regularización ajusta el saldo de UNA cuenta para que coincida con el
-- saldo real (banco, billetera, efectivo contado). Se guarda como un
-- movimiento con:
--   tipo_movimiento = 'regularizacion'
--   cuenta_id       = cuenta ajustada
--   monto           = diferencia (siempre positiva)
--   sentido         = 'ingreso' si el saldo real era mayor (suma a la cuenta)
--                     'salida'  si el saldo real era menor (resta a la cuenta)
--   estado          = 'pagado' (el ajuste es inmediato)
-- Cuenta como un movimiento más en los reportes: sentido 'ingreso' = ingreso,
-- 'salida' = gasto (dashboard, tasa de ahorro y totales por rango).

ALTER TABLE movimientos
  MODIFY COLUMN tipo_movimiento ENUM('ingreso','gasto','transferencia','regularizacion') NOT NULL,
  ADD COLUMN sentido ENUM('ingreso','salida') NULL AFTER tipo_movimiento;
