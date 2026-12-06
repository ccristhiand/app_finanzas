# Pase a producción — Gestor Financiero

Checklist para subir esta versión (seguridad, regularizaciones, tasa de ahorro,
búsqueda por fechas, app instalable, logout en móvil).

## Qué incluye este pase

| Área | Cambio | ¿Requiere algo en el servidor? |
|---|---|---|
| Seguridad | helmet (CSP), rate limit, `JWT_SECRET` obligatorio, CORS configurable, errores centralizados | **Sí**: `.env` y `npm ci` |
| Base de datos | Migración v6 (índices) y v7 (regularización) | **Sí**: ejecutar migraciones |
| Movimientos | Regularización de cuentas (cuenta en reportes como ingreso/gasto) | v7 |
| Reportes | Tasa de ahorro, búsqueda por rango de fechas | No |
| Frontend | JS sin scripts inline, favicon, PWA (instalable), botón "Salir" en móvil | HTTPS para instalar |
| Usuarios | Los SQL ya no crean usuarios; se usa `npm run crear-usuario` | Solo para usuarios nuevos |

---

## 1. Antes del pase

- [ ] **Backup de la base de datos**
  ```bash
  mysqldump -u <usuario> -p --single-transaction --routines gestor_financiero > backup_antes_pase_$(date +%F).sql
  ```
- [ ] **Backup del `.env` del servidor** ⚠️ IMPORTANTE
  Este pase **saca `.env` del repositorio** (`git rm --cached`). Si en el servidor
  despliegas con `git pull` y el `.env` estaba versionado, **el pull lo borrará**.
  ```bash
  cp .env ~/env_backup_gestor_financiero
  ```
- [ ] Node 18+ en el servidor (`node -v`).

## 2. Base de datos

Orden: **primero migrar, después subir el código.** Las dos migraciones son
compatibles con el código anterior (solo agregan), así que no hay corte.

- [ ] **v7 — regularización** (si aún no está aplicada en esa base):
  ```sql
  SHOW COLUMNS FROM movimientos LIKE 'sentido';   -- si devuelve una fila, YA está aplicada: saltar
  ```
  ```bash
  mysql -u <usuario> -p gestor_financiero < database/migracion_v7_regularizacion.sql
  ```
  > ⚠️ Sin v7 el dashboard y la lista de movimientos fallan (usan la columna `sentido`).

- [ ] **v6 — índices** (mejora velocidad; no cambia datos):
  ```sql
  SHOW INDEX FROM movimientos WHERE Key_name = 'idx_usuario_anio_mes';  -- si existe: saltar
  ```
  ```bash
  mysql -u <usuario> -p gestor_financiero < database/migracion_v6_indices.sql
  ```

## 3. Código

```bash
cd /ruta/app_finanzas
git pull                       # o copiar los archivos
cp ~/env_backup_gestor_financiero .env   # si el pull lo borró
npm ci --omit=dev              # instala helmet y express-rate-limit
```

- [ ] **Revisar el `.env`** (comparar con `.env.example`):
  - `JWT_SECRET` con **mínimo 32 caracteres** — si es más corto **el servidor no arranca**.
    Generar uno: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`
    (cambiarlo cierra la sesión de todos; es normal).
  - `CORS_ORIGINS` vacío si el frontend se sirve desde el mismo dominio.
  - `PORT`, `DB_*` como estaban.

- [ ] **Reiniciar** el proceso (`pm2 restart <app>` / `systemctl restart <servicio>` / lo que uses).

## 4. Proxy / HTTPS (si usas Nginx u otro)

- [ ] **HTTPS**: necesario para que aparezca "Instalar app" fuera de `localhost`.
- [ ] Pasar la IP real (el rate limit del login la usa; `trust proxy` ya está activo):
  ```nginx
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
  ```
- [ ] WebSocket para Socket.io (tiempo real):
  ```nginx
  proxy_http_version 1.1;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
  ```
- [ ] No cachear `sw.js` en el proxy/CDN (si no, los usuarios tardan en recibir versiones nuevas).

## 5. Verificación después del pase

- [ ] `GET /api/health` responde OK.
- [ ] Login funciona; 11 intentos fallidos seguidos → bloqueo temporal (esperado).
- [ ] Dashboard carga KPIs y efectivo acumulado.
- [ ] Checklist: marcar pagado/pendiente; abrir en dos pestañas y ver el cambio en tiempo real.
- [ ] Búsqueda por fechas (inicio/fin) muestra totales.
- [ ] Regularizar una cuenta de prueba → aparece en la lista y en los KPIs; luego eliminarla.
- [ ] Vista **Ahorro** carga el año.
- [ ] En el celular: botón **Salir** visible; icono de la app en la pestaña.
- [ ] Consola del navegador sin errores de CSP.

## 6. Plan de vuelta atrás

1. Volver al commit anterior: `git checkout <commit_anterior>` + `npm ci --omit=dev` + reiniciar.
2. **No** hace falta revertir las migraciones (el código anterior funciona con ellas).
   Excepción: si ya se registraron regularizaciones, el código anterior no las
   entiende (no suman a ningún lado); eliminarlas o volver a esta versión.
3. Solo si la base quedó dañada: restaurar el backup del paso 1.

## 7. Pendientes de seguridad (fuera de este pase, recomendados)

- El historial de git aún contiene el `.env` y contraseñas antiguas: **cambiar la
  contraseña de MySQL** y las de los usuarios, y dejar el repositorio privado o limpiar el historial.
- El puerto de MySQL (3306) es accesible desde internet: limitarlo por firewall
  solo a la IP del servidor de la app (y la tuya, si la necesitas).
