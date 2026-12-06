requireAuth();

const MESES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];

const state = {
  rango: null,             // { desde, hasta } cuando el Checklist busca por rango de fechas
  movimientosRango: [],
  modoAhorro: 'real',  // 'real' = solo pagado, 'plan' = incluye pendientes
  anio: new Date().getFullYear(),
  mes: new Date().getMonth() + 1,
  movimientos: [],
  categorias: [],
  categoriasDetalle: [],
  cuentas: [],
  filtroChecklist: 'todos',
  vista: 'dashboard',
  editandoId: null,
  idAEliminar: null,
  tipoAEliminar: 'movimiento', // 'movimiento' | 'detalle'
  ordenChecklist: { campo: 'fecha', direccion: 'desc' },
  // ── Detalle de movimientos ──
  detallesCache: {},      // movimientoId -> array de detalles
  detalleAbiertoId: null  // id (string) del movimiento cuyo desglose está expandido
};

// ---------------- Inicialización ----------------
function init() {
  pintarUsuario();
  poblarSelectoresPeriodo();
  cargarCategorias();
  cargarCategoriasDetalle();
  cargarMovimientos();
  bindNav();
  bindModal();
  bindModalDetalle();
  bindModalCuenta();
  bindFiltros();
  bindAhorro();
  bindRangoFechas();
  bindOrdenChecklist();
  bindLogout();
  initSocket();
}

function pintarUsuario() {
  const usuario = JSON.parse(localStorage.getItem('usuario') || '{}');
  document.getElementById('userName').textContent = usuario.nombre || usuario.username || 'Usuario';
  document.getElementById('avatarLetter').textContent = (usuario.nombre || usuario.username || 'A').charAt(0).toUpperCase();
}

function poblarSelectoresPeriodo() {
  const selMes = document.getElementById('selectMes');
  const selAnio = document.getElementById('selectAnio');

  MESES.forEach((m, i) => {
    const opt = document.createElement('option');
    opt.value = i + 1;
    opt.textContent = m;
    if (i + 1 === state.mes) opt.selected = true;
    selMes.appendChild(opt);
  });

  const anioActual = new Date().getFullYear();
  for (let y = anioActual - 2; y <= anioActual + 2; y++) {
    const opt = document.createElement('option');
    opt.value = y;
    opt.textContent = y;
    if (y === state.anio) opt.selected = true;
    selAnio.appendChild(opt);
  }

  selMes.addEventListener('change', () => {
    state.mes = Number(selMes.value);
    reiniciarEstadoDetalles();
    cargarMovimientos();
  });
  selAnio.addEventListener('change', () => {
    state.anio = Number(selAnio.value);
    reiniciarEstadoDetalles();
    cargarMovimientos();
  });
}

function reiniciarEstadoDetalles() {
  state.detalleAbiertoId = null;
  state.detallesCache = {};
}

// ---------------- Navegación ----------------
function bindNav() {
  document.querySelectorAll('.nav-item, .mnav-item:not(.mnav-fab)').forEach(btn => {
    btn.addEventListener('click', () => cambiarVista(btn.dataset.view));
  });

  document.getElementById('btnNuevoSidebar').addEventListener('click', () => abrirModal());
  document.getElementById('btnNuevoMobile').addEventListener('click', () => abrirModal());
}

function cambiarVista(vista) {
  state.vista = vista;
  document.querySelectorAll('.nav-item, .mnav-item:not(.mnav-fab)').forEach(b => {
    b.classList.toggle('active', b.dataset.view === vista);
  });
  document.getElementById('view-dashboard').style.display = vista === 'dashboard' ? '' : 'none';
  document.getElementById('view-checklist').style.display = vista === 'checklist' ? '' : 'none';
  document.getElementById('view-cuentas').style.display = vista === 'cuentas' ? '' : 'none';
  document.getElementById('view-ahorro').style.display = vista === 'ahorro' ? '' : 'none';
  // El reporte de ahorro es anual: el selector de mes no aplica
  document.getElementById('selectMes').style.display = vista === 'ahorro' ? 'none' : '';

  const titulos = { dashboard: 'Dashboard', checklist: 'Checklist de cumplimiento', cuentas: 'Cuentas', ahorro: 'Ahorro' };
  const subtitulos = {
    dashboard: 'Resumen financiero del periodo seleccionado',
    checklist: 'Marca tus movimientos como pagados en tiempo real',
    cuentas: 'Saldo de cada cuenta según tus movimientos pagados',
    ahorro: 'Qué parte de tus ingresos logras guardar cada mes'
  };
  document.getElementById('viewTitle').textContent = titulos[vista];
  document.getElementById('viewSubtitle').textContent = subtitulos[vista];

  if (vista === 'checklist') renderChecklist();
  if (vista === 'cuentas') renderCuentas();
  if (vista === 'ahorro') cargarReporteAhorro();
}

function bindLogout() {
  document.getElementById('btnLogout').addEventListener('click', logout);
  document.getElementById('btnLogoutMovil').addEventListener('click', logout);
}

// ---------------- Carga de datos ----------------
async function cargarCategorias() {
  const res = await apiFetch('/categorias');
  if (res && res.ok) {
    state.categorias = res.data;
    const select = document.getElementById('fCategoria');
    select.innerHTML = state.categorias.map(c => `<option value="${c.id}">${escapeHtml(c.nombre)}</option>`).join('');
  }
}

async function cargarCategoriasDetalle() {
  const res = await apiFetch('/categorias-detalle');
  if (res && res.ok) {
    state.categoriasDetalle = res.data;
    const select = document.getElementById('dCategoriaDetalle');
    select.innerHTML = `<option value="">Sin categoría</option>` +
      state.categoriasDetalle.map(c => `<option value="${c.id}">${escapeHtml(c.nombre)}</option>`).join('');
  }
}

async function cargarMovimientos() {
  const [resMov, resResumen] = await Promise.all([
    apiFetch(`/movimientos?anio=${state.anio}&mes=${state.mes}`),
    apiFetch(`/movimientos/resumen/dashboard?anio=${state.anio}&mes=${state.mes}`)
  ]);

  if (resMov && resMov.ok) state.movimientos = resMov.data;
  if (resResumen && resResumen.ok) renderResumen(resResumen.data);

  renderRecientes();
  if (state.vista === 'checklist') renderChecklist();
  if (state.vista === 'ahorro') cargarReporteAhorro();
  if (state.rango) await cargarMovimientosRango();

  // El saldo de las cuentas depende de los movimientos del mismo periodo
  await cargarCuentas();
}

async function cargarCuentas() {
  const res = await apiFetch(`/cuentas/saldos?anio=${state.anio}&mes=${state.mes}`);
  if (res && res.ok) {
    state.cuentas = res.data;
    poblarSelectsDeCuenta();
    if (state.vista === 'cuentas') renderCuentas();
  }
}

function poblarSelectsDeCuenta() {
  const activas = state.cuentas.filter(c => Number(c.activa) === 1);
  const opciones = activas.map(c => `<option value="${c.id}">${escapeHtml(c.nombre)}</option>`).join('');

  const fCuenta = document.getElementById('fCuenta');
  const fCuentaOrigen = document.getElementById('fCuentaOrigen');
  const fCuentaDestino = document.getElementById('fCuentaDestino');
  const dCuenta = document.getElementById('dCuenta');
  const fCuentaRegularizar = document.getElementById('fCuentaRegularizar');
  if (fCuentaRegularizar) {
    const elegida = fCuentaRegularizar.value;
    fCuentaRegularizar.innerHTML = `<option value="">Elige una cuenta</option>${opciones}`;
    fCuentaRegularizar.value = elegida;
  }

  if (fCuenta) fCuenta.innerHTML = `<option value="">Sin cuenta</option>${opciones}`;
  if (fCuentaOrigen) fCuentaOrigen.innerHTML = opciones;
  if (fCuentaDestino) fCuentaDestino.innerHTML = opciones;
  if (dCuenta) dCuenta.innerHTML = `<option value="">Sin cuenta</option>${opciones}`;
}

async function cargarDetalles(movimientoId) {
  const res = await apiFetch(`/detalles/movimiento/${movimientoId}`);
  if (res && res.ok) {
    state.detallesCache[movimientoId] = res.data;
  }
}

// ---------------- Render: Dashboard KPIs ----------------
function formatoMoneda(valor) {
  return `S/ ${Number(valor || 0).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function renderResumen(data) {
  document.getElementById('kpiIngresos').textContent = formatoMoneda(data.totalIngresos);
  document.getElementById('kpiGastos').textContent = formatoMoneda(data.totalGastos);
  document.getElementById('kpiBalance').textContent = formatoMoneda(data.balance);

  const tagBalance = document.getElementById('kpiBalanceTag');
  tagBalance.textContent = data.balance >= 0 ? 'Saldo positivo' : 'Saldo negativo';
  tagBalance.className = 'kpi-tag ' + (data.balance >= 0 ? 'success' : 'danger');

  document.getElementById('kpiCumplimiento').textContent = `${data.porcentajeCumplimiento}%`;
  document.getElementById('kpiCumplimientoBar').style.width = `${data.porcentajeCumplimiento}%`;

  document.getElementById('kpiAcumulado').textContent = formatoMoneda(data.efectivoAcumulado);
  const tagAcumulado = document.getElementById('kpiAcumuladoTag');
  tagAcumulado.textContent = data.efectivoAcumulado >= 0 ? 'Hasta el periodo seleccionado' : 'Déficit acumulado';
  tagAcumulado.className = 'kpi-tag ' + (data.efectivoAcumulado >= 0 ? 'success' : 'danger');

  // ── Versus por tipo ──
  const pend = data.pendientePorTipo || {};
  const pag  = data.pagadoPorTipo   || {};
  ['Ingreso','Gasto','Deuda','Inversion'].forEach(tipo => {
    const p = pend[tipo] || 0;
    const g = pag[tipo]  || 0;
    const total = (p + g) || 1;
    const key = tipo === 'Inversion' ? 'Inversion' : tipo;
    document.getElementById(`vp${key}Pend`).style.width = `${(p / total) * 100}%`;
    document.getElementById(`vp${key}Pag`).style.width  = `${(g / total) * 100}%`;
    document.getElementById(`vp${key}PendVal`).textContent = formatoMonedaCorta(p);
    document.getElementById(`vp${key}PagVal`).textContent  = formatoMonedaCorta(g);
  });

  // ── Distribución por tipo ──
  const tipos = data.totalesPorTipo || { Ingreso: 0, Gasto: 0, Deuda: 0, Inversion: 0 };
  const totalTipos = (tipos.Ingreso + tipos.Gasto + tipos.Deuda + tipos.Inversion) || 1;
  document.getElementById('tipoIngresoVal').textContent = formatoMoneda(tipos.Ingreso);
  document.getElementById('tipoGastoVal').textContent   = formatoMoneda(tipos.Gasto);
  document.getElementById('tipoDeudaVal').textContent   = formatoMoneda(tipos.Deuda);
  document.getElementById('tipoInversionVal').textContent = formatoMoneda(tipos.Inversion);
  document.getElementById('tipoIngresoBar').style.width   = `${(tipos.Ingreso   / totalTipos) * 100}%`;
  document.getElementById('tipoGastoBar').style.width     = `${(tipos.Gasto     / totalTipos) * 100}%`;
  document.getElementById('tipoDeudaBar').style.width     = `${(tipos.Deuda     / totalTipos) * 100}%`;
  document.getElementById('tipoInversionBar').style.width = `${(tipos.Inversion / totalTipos) * 100}%`;

  // ── Acumulados Gasto / Deuda / Inversión ──
  const acum = data.acumuladoPorTipo || { Gasto: 0, Deuda: 0, Inversion: 0 };
  document.getElementById('acumGasto').textContent     = formatoMoneda(acum.Gasto);
  document.getElementById('acumDeuda').textContent     = formatoMoneda(acum.Deuda);
  document.getElementById('acumInversion').textContent = formatoMoneda(acum.Inversion);
}

function renderRecientes() {
  const cont = document.getElementById('dashboardRecientes');
  const recientes = [...state.movimientos].slice(0, 8);

  if (recientes.length === 0) {
    cont.innerHTML = `<div class="empty-state">No hay movimientos registrados para este periodo.</div>`;
    return;
  }

  cont.innerHTML = recientes.map(m => {
    const esTransferencia = m.tipo_movimiento === 'transferencia';
    const esRegularizacion = m.tipo_movimiento === 'regularizacion';
    const etiqueta = esTransferencia
      ? `${escapeHtml(m.cuenta_origen_nombre || '—')} → ${escapeHtml(m.cuenta_destino_nombre || '—')}`
      : esRegularizacion
        ? `Regularización · ${escapeHtml(m.cuenta_nombre || '—')} · ${formatoFecha(m.fecha)}`
        : `${escapeHtml(m.categoria_nombre || 'Sin categoría')} · ${formatoFecha(m.fecha)}`;
    const claseMonto = esTransferencia ? 'transferencia'
      : esRegularizacion ? (m.sentido === 'ingreso' ? 'ingreso' : 'gasto')
      : m.tipo_movimiento;
    const signo = esTransferencia ? '' : (claseMonto === 'gasto' ? '- ' : '+ ');
    const colorPunto = esTransferencia ? '#3B4FCB' : esRegularizacion ? '#8A6D1F' : colorSeguro(m.categoria_color, '#999');

    return `
    <div class="reciente-row">
      <div class="reciente-info">
        <span class="reciente-cat-dot" style="background:${colorPunto}"></span>
        <div>
          <div class="reciente-concepto">${escapeHtml(m.concepto)}</div>
          <div class="reciente-meta">${etiqueta}</div>
        </div>
      </div>
      <div class="reciente-monto ${claseMonto}">${signo}${formatoMoneda(m.monto)}</div>
    </div>
  `;
  }).join('');
}

// ---------------- Render y CRUD: Cuentas ----------------
const ICONOS_CUENTA = {
  efectivo: '<path d="M2 8h20v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2Z"/><path d="M2 8V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v2"/><circle cx="12" cy="13" r="2.2"/>',
  ahorros: '<path d="M12 2a5 5 0 0 0-5 5v2H5a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2h-2V7a5 5 0 0 0-5-5Z"/>',
  corriente: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/>',
  tarjeta_credito: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/><path d="M6 15h4"/>',
  billetera_digital: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M16 12h3"/><path d="M3 10h18"/>',
  otro: '<circle cx="12" cy="12" r="9"/><path d="M12 8v4l3 2"/>'
};

const ETIQUETAS_TIPO_CUENTA = {
  efectivo: 'Efectivo',
  ahorros: 'Cuenta de ahorros',
  corriente: 'Cuenta corriente',
  tarjeta_credito: 'Tarjeta de crédito',
  billetera_digital: 'Billetera digital',
  otro: 'Otro'
};

function renderCuentas() {
  const cont = document.getElementById('cuentasContainer');
  if (!cont) return;

  if (state.cuentas.length === 0) {
    cont.innerHTML = `<div class="card empty-state">Aún no tienes cuentas registradas. Usa "Nueva cuenta" para crear la primera.</div>`;
    return;
  }

  cont.innerHTML = state.cuentas.map(c => {
    const esTarjeta = c.tipo === 'tarjeta_credito';
    const negativo = Number(c.saldo_actual) < 0;

    const seccionSaldo = esTarjeta
      ? tarjetaCreditoInfoHTML(c)
      : `<div class="cuenta-saldo ${negativo ? 'negativo' : ''}">${formatoMoneda(c.saldo_actual)}</div>`;

    return `
    <div class="cuenta-card card" style="--cuenta-color:${colorSeguro(c.color)}">
      <div class="cuenta-card-top">
        <div class="cuenta-icon" style="background:${colorSeguro(c.color)}1A; color:${colorSeguro(c.color)}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">${ICONOS_CUENTA[c.tipo] || ICONOS_CUENTA.otro}</svg>
        </div>
        <div class="cuenta-actions">
          <button class="btn-icon btn-icon-sm" data-regularizar-cuenta="${c.id}" title="Regularizar: ajustar al saldo real" aria-label="Regularizar ${escapeHtml(c.nombre)}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="13" height="13"><path d="M12 3v18"/><path d="M5 7h14"/><path d="M5 7l-3 7a3.5 3.5 0 0 0 6 0Z"/><path d="M19 7l-3 7a3.5 3.5 0 0 0 6 0Z"/></svg>
          </button>
          <button class="btn-icon btn-icon-sm" data-edit-cuenta="${c.id}" title="Editar">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="13" height="13"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4Z"/></svg>
          </button>
          <button class="btn-icon btn-icon-sm" data-toggle-activa-cuenta="${c.id}" data-nueva-activa="${Number(c.activa) === 1 ? 0 : 1}" title="${Number(c.activa) === 1 ? 'Desactivar' : 'Activar'}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="13" height="13">${Number(c.activa) === 1 ? '<path d="M18 6 6 18M6 6l12 12"/>' : '<path d="M20 6 9 17l-5-5"/>'}</svg>
          </button>
          <button class="btn-icon btn-icon-sm" data-delete-cuenta="${c.id}" title="Eliminar" style="color:var(--danger)">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="13" height="13"><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>
          </button>
        </div>
      </div>
      <div class="cuenta-nombre">${escapeHtml(c.nombre)} ${Number(c.activa) === 0 ? '<span class="badge badge-generico">Inactiva</span>' : ''}</div>
      <div class="cuenta-tipo">${ETIQUETAS_TIPO_CUENTA[c.tipo] || 'Otro'}</div>
      ${seccionSaldo}
    </div>`;
  }).join('');

  cont.querySelectorAll('[data-edit-cuenta]').forEach(el => {
    el.addEventListener('click', () => abrirModalCuenta(el.dataset.editCuenta));
  });
  cont.querySelectorAll('[data-regularizar-cuenta]').forEach(el => {
    el.addEventListener('click', () => abrirModal(null, { tipo: 'regularizacion', cuentaId: el.dataset.regularizarCuenta }));
  });
  cont.querySelectorAll('[data-toggle-activa-cuenta]').forEach(el => {
    el.addEventListener('click', () => cambiarActivaCuenta(el.dataset.toggleActivaCuenta, el.dataset.nuevaActiva === '1'));
  });
  cont.querySelectorAll('[data-delete-cuenta]').forEach(el => {
    el.addEventListener('click', () => eliminarCuenta(el.dataset.deleteCuenta));
  });
}

function tarjetaCreditoInfoHTML(c) {
  const deuda = Number(c.deuda_actual || 0);
  const aFavor = Number(c.a_favor || 0);

  // Caso raro: pagaste de más, la tarjeta te queda "a favor".
  if (deuda === 0 && aFavor > 0) {
    return `<div class="cuenta-saldo" style="color:var(--success)">A favor: ${formatoMoneda(aFavor)}</div>`;
  }

  const tieneLimite = c.limite_credito !== null && c.limite_credito !== undefined;
  const porcentaje = tieneLimite ? Math.min(100, Number(c.porcentaje_uso || 0)) : null;
  const colorBarra = porcentaje === null ? 'var(--ink-soft)' : (porcentaje >= 90 ? 'var(--danger)' : porcentaje >= 70 ? 'var(--accent)' : 'var(--primary)');

  const barraUso = tieneLimite ? `
    <div class="tarjeta-barra">
      <div class="tarjeta-barra-fill" style="width:${porcentaje}%; background:${colorBarra}"></div>
    </div>
    <div class="tarjeta-detalle-linea">
      <span>Disponible: ${formatoMoneda(c.disponible)}</span>
      <span>Límite: ${formatoMoneda(c.limite_credito)}</span>
    </div>` : '';

  const fechaPago = c.proxima_fecha_pago
    ? `<div class="tarjeta-fecha-pago">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="12" height="12"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>
        Próximo pago: ${formatoFecha(c.proxima_fecha_pago)}
      </div>`
    : '';

  return `
    <div class="cuenta-saldo negativo">Debes ${formatoMoneda(deuda)}</div>
    ${barraUso}
    ${fechaPago}
  `;
}

function bindModalCuenta() {
  document.getElementById('btnNuevaCuenta').addEventListener('click', () => abrirModalCuenta());
  const overlay = document.getElementById('modalCuentaOverlay');
  document.getElementById('modalCuentaClose').addEventListener('click', cerrarModalCuenta);
  document.getElementById('btnCancelarCuenta').addEventListener('click', cerrarModalCuenta);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) cerrarModalCuenta(); });
  document.getElementById('cuentaForm').addEventListener('submit', guardarCuenta);
  document.getElementById('cTipo').addEventListener('change', (e) => actualizarBloqueTarjeta(e.target.value));
}

function actualizarBloqueTarjeta(tipo) {
  const esTarjeta = tipo === 'tarjeta_credito';
  document.getElementById('bloqueTarjetaCredito').style.display = esTarjeta ? '' : 'none';
  document.getElementById('labelSaldoInicial').textContent = esTarjeta ? 'Deuda inicial (S/)' : 'Saldo inicial (S/)';
}

function abrirModalCuenta(id = null) {
  const form = document.getElementById('cuentaForm');
  form.reset();
  document.getElementById('cuentaId').value = id || '';

  if (id) {
    const c = state.cuentas.find(x => String(x.id) === String(id));
    if (!c) return;
    document.getElementById('modalCuentaTitle').textContent = 'Editar cuenta';
    document.getElementById('cNombre').value = c.nombre;
    document.getElementById('cTipo').value = c.tipo;
    document.getElementById('cSaldoInicial').value = c.saldo_inicial;
    document.getElementById('cColor').value = c.color || '#0F766E';
    document.getElementById('cLimiteCredito').value = c.limite_credito || '';
    document.getElementById('cDiaCorte').value = c.dia_corte || '';
    document.getElementById('cDiaPago').value = c.dia_pago || '';
    actualizarBloqueTarjeta(c.tipo);
  } else {
    document.getElementById('modalCuentaTitle').textContent = 'Nueva cuenta';
    document.getElementById('cSaldoInicial').value = 0;
    document.getElementById('cColor').value = '#0F766E';
    actualizarBloqueTarjeta('efectivo');
  }

  document.getElementById('modalCuentaOverlay').classList.add('show');
}

function cerrarModalCuenta() {
  document.getElementById('modalCuentaOverlay').classList.remove('show');
}

async function guardarCuenta(e) {
  e.preventDefault();
  const id = document.getElementById('cuentaId').value;
  const tipo = document.getElementById('cTipo').value;
  const esTarjeta = tipo === 'tarjeta_credito';

  const payload = {
    nombre: document.getElementById('cNombre').value.trim(),
    tipo,
    saldo_inicial: Number(document.getElementById('cSaldoInicial').value || 0),
    color: document.getElementById('cColor').value
  };

  if (esTarjeta) {
    const limite = document.getElementById('cLimiteCredito').value;
    const diaCorte = document.getElementById('cDiaCorte').value;
    const diaPago = document.getElementById('cDiaPago').value;
    payload.limite_credito = limite ? Number(limite) : null;
    payload.dia_corte = diaCorte ? Number(diaCorte) : null;
    payload.dia_pago = diaPago ? Number(diaPago) : null;
  }

  const res = id
    ? await apiFetch(`/cuentas/${id}`, { method: 'PUT', body: JSON.stringify(payload) })
    : await apiFetch('/cuentas', { method: 'POST', body: JSON.stringify(payload) });

  if (res && res.ok) {
    mostrarToast(id ? 'Cuenta actualizada' : 'Cuenta creada', 'success');
    cerrarModalCuenta();
    await cargarCuentas();
  } else {
    mostrarToast(res?.mensaje || 'No se pudo guardar la cuenta', 'error');
  }
}

async function cambiarActivaCuenta(id, nuevaActiva) {
  const res = await apiFetch(`/cuentas/${id}/activa`, {
    method: 'PATCH',
    body: JSON.stringify({ activa: nuevaActiva })
  });
  if (res && res.ok) {
    mostrarToast(nuevaActiva ? 'Cuenta activada' : 'Cuenta desactivada', 'success');
    await cargarCuentas();
  } else {
    mostrarToast(res?.mensaje || 'No se pudo actualizar la cuenta', 'error');
  }
}

async function eliminarCuenta(id) {
  const res = await apiFetch(`/cuentas/${id}`, { method: 'DELETE' });
  if (res && res.ok) {
    mostrarToast('Cuenta eliminada', 'success');
    await cargarCuentas();
  } else {
    mostrarToast(res?.mensaje || 'No se pudo eliminar la cuenta', 'error');
  }
}

// ---------------- Render: Checklist ----------------
function bindFiltros() {
  document.querySelectorAll('#view-checklist .filtro-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('#view-checklist .filtro-chip').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      state.filtroChecklist = chip.dataset.filtro;
      renderChecklist();
    });
  });
}

function bindOrdenChecklist() {
  document.querySelectorAll('#checklistHeader [data-sort]').forEach(btn => {
    btn.addEventListener('click', () => {
      const campo = btn.dataset.sort;
      if (state.ordenChecklist.campo === campo) {
        state.ordenChecklist.direccion = state.ordenChecklist.direccion === 'asc' ? 'desc' : 'asc';
      } else {
        state.ordenChecklist.campo = campo;
        state.ordenChecklist.direccion = 'asc';
      }
      renderChecklist();
    });
  });
}

function actualizarIndicadoresOrden() {
  document.querySelectorAll('#checklistHeader [data-sort]').forEach(btn => {
    const activo = btn.dataset.sort === state.ordenChecklist.campo;
    btn.classList.toggle('active-sort', activo);
    btn.querySelector('.sort-arrow').textContent = activo
      ? (state.ordenChecklist.direccion === 'asc' ? '▲' : '▼')
      : '';
  });
}

function sortMovimientos(lista) {
  const { campo, direccion } = state.ordenChecklist;
  const factor = direccion === 'asc' ? 1 : -1;

  return [...lista].sort((a, b) => {
    let valA = a[campo];
    let valB = b[campo];

    if (campo === 'monto') {
      valA = Number(valA);
      valB = Number(valB);
    } else if (campo === 'fecha') {
      valA = new Date(valA).getTime();
      valB = new Date(valB).getTime();
    } else {
      valA = String(valA || '').toLowerCase();
      valB = String(valB || '').toLowerCase();
    }

    if (valA < valB) return -1 * factor;
    if (valA > valB) return 1 * factor;
    return 0;
  });
}

function renderChecklist() {
  const cont = document.getElementById('checklistContainer');
  actualizarIndicadoresOrden();

  let lista = [...(state.rango ? state.movimientosRango : state.movimientos)];
  if (state.filtroChecklist === 'pendiente') lista = lista.filter(m => m.estado === 'pendiente');
  if (state.filtroChecklist === 'pagado') lista = lista.filter(m => m.estado === 'pagado');
  if (state.filtroChecklist === 'plan') lista = lista.filter(m => m.tipo_registro === 'plan');
  if (state.filtroChecklist === 'generico') lista = lista.filter(m => m.tipo_registro === 'generico');
  if (state.filtroChecklist === 'transferencia') lista = lista.filter(m => m.tipo_movimiento === 'transferencia');
  if (state.filtroChecklist === 'regularizacion') lista = lista.filter(m => m.tipo_movimiento === 'regularizacion');

  if (lista.length === 0) {
    cont.innerHTML = `<div class="card empty-state">${state.rango ? 'No hay movimientos en ese rango de fechas con este filtro.' : 'No hay movimientos que coincidan con este filtro.'}</div>`;
    return;
  }

  lista = sortMovimientos(lista);

  cont.innerHTML = lista.map(filaChecklistHTML).join('');

  // ── Fila / movimiento ──
  cont.querySelectorAll('[data-toggle-id]').forEach(el => {
    el.addEventListener('click', () => toggleEstado(el.dataset.toggleId, el.dataset.toggleEstado));
  });
  cont.querySelectorAll('[data-edit-id]').forEach(el => {
    el.addEventListener('click', () => abrirModal(el.dataset.editId));
  });
  cont.querySelectorAll('[data-delete-id]').forEach(el => {
    el.addEventListener('click', () => abrirConfirmacionEliminar(el.dataset.deleteId));
  });
  cont.querySelectorAll('[data-add-detalle-id]').forEach(el => {
    el.addEventListener('click', () => abrirModalDetalle(el.dataset.addDetalleId));
  });
  cont.querySelectorAll('[data-toggle-detalle-id]').forEach(el => {
    el.addEventListener('click', () => toggleDetallePanel(el.dataset.toggleDetalleId));
  });

  // ── Detalle (dentro del panel expandido) ──
  cont.querySelectorAll('[data-toggle-detalle]').forEach(el => {
    el.addEventListener('click', () => toggleEstadoDetalle(el.dataset.toggleDetalle, el.dataset.toggleDetalleEstado));
  });
  cont.querySelectorAll('[data-edit-detalle]').forEach(el => {
    el.addEventListener('click', () => abrirModalDetalle(el.dataset.editDetalleMov, el.dataset.editDetalle));
  });
  cont.querySelectorAll('[data-delete-detalle]').forEach(el => {
    el.addEventListener('click', () => abrirConfirmacionEliminarDetalle(el.dataset.deleteDetalle));
  });

  bindDragAndDrop(cont);
}

function iconoChevron(abierto) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14" style="transition:transform .2s ease; transform:rotate(${abierto ? 90 : 0}deg)"><path d="m9 18 6-6-6-6"/></svg>`;
}

function filaChecklistHTML(m) {
  const pagado = m.estado === 'pagado';
  const esTransferencia = m.tipo_movimiento === 'transferencia';
  const esRegularizacion = m.tipo_movimiento === 'regularizacion';
  const sinDesglose = esTransferencia || esRegularizacion;
  const tieneDetalle = Number(m.tiene_detalle) === 1;
  const detalleAbierto = state.detalleAbiertoId === String(m.id);
  // Clase de color del monto: la regularización usa su sentido (ingreso/salida)
  const claseMonto = esTransferencia ? 'transferencia'
    : esRegularizacion ? (m.sentido === 'ingreso' ? 'ingreso' : 'gasto')
    : m.tipo_movimiento;
  const signo = esTransferencia ? '' : (claseMonto === 'gasto' ? '- ' : '+ ');
  const montoStr = `${signo}${formatoMoneda(m.monto)}`;
  const badgeTipo = `<span class="badge ${m.tipo_registro === 'plan' ? 'badge-plan' : 'badge-generico'}">${m.tipo_registro === 'plan' ? 'Plan' : 'Genérico'}</span>`;
  const badgeEstado = `<span class="badge ${pagado ? 'badge-pagado' : 'badge-pendiente'}">${pagado ? 'Pagado' : 'Pendiente'}</span>`;
  const badgeDetalles = tieneDetalle
    ? `<span class="badge badge-generico">${m.detalles_count} detalle${Number(m.detalles_count) === 1 ? '' : 's'}</span>`
    : '';
  const badgeTransferencia = esTransferencia
    ? `<span class="badge badge-transferencia">Transferencia</span>`
    : esRegularizacion
      ? `<span class="badge badge-regularizacion" title="Ajuste de saldo: ${m.sentido === 'ingreso' ? 'ingreso' : 'salida'}">Regularización</span>`
      : '';

  // Columna "categoría": para ingreso/gasto es la categoría normal; para
  // una transferencia "cuenta origen → cuenta destino"; para una
  // regularización, "Ajuste de saldo".
  const columnaCategoria = esTransferencia
    ? `<span class="transferencia-cuentas">${escapeHtml(m.cuenta_origen_nombre || '—')} <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" width="12" height="12"><path d="M5 12h14M13 6l6 6-6 6"/></svg> ${escapeHtml(m.cuenta_destino_nombre || '—')}</span>`
    : esRegularizacion
      ? 'Ajuste de saldo'
      : escapeHtml(m.categoria_nombre || 'Sin categoría');

  const chipCuenta = !esTransferencia && m.cuenta_nombre
    ? `<span class="chip-cuenta">${escapeHtml(m.cuenta_nombre)}</span>` : '';

  const checkbox = esRegularizacion
    ? `<div class="mov-checkbox disabled checked" title="La regularización se aplica al instante">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M20 6 9 17l-5-5"/></svg>
      </div>`
    : tieneDetalle
    ? `<div class="mov-checkbox disabled ${pagado ? 'checked' : ''}" title="Estado calculado desde los detalles">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M20 6 9 17l-5-5"/></svg>
      </div>`
    : `<div class="mov-checkbox ${pagado ? 'checked' : ''}" data-toggle-id="${m.id}" data-toggle-estado="${pagado ? 'pendiente' : 'pagado'}">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M20 6 9 17l-5-5"/></svg>
      </div>`;

  // Transferencias y regularizaciones no admiten desglose de detalles, así
  // que se ocultan esos 2 botones.
  const botonesDetalle = sinDesglose ? '' : `
    <button class="btn-icon" data-add-detalle-id="${m.id}" title="Agregar detalle">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" width="14" height="14"><path d="M12 5v14M5 12h14"/></svg>
    </button>
    <button class="btn-icon" data-toggle-detalle-id="${m.id}" title="Ver desglose">
      ${iconoChevron(detalleAbierto)}
    </button>`;

  const acciones = `
    ${botonesDetalle}
    ${esRegularizacion ? '' : `<button class="btn-icon" data-edit-id="${m.id}" title="Editar">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="15" height="15"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4Z"/></svg>
    </button>`}
    <button class="btn-icon" data-delete-id="${m.id}" title="Eliminar" style="color:var(--danger)">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="15" height="15"><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>
    </button>`;

  // Transferencias y regularizaciones no se pueden arrastrar (no admiten
  // detalles ni pueden convertirse en uno); el resto de movimientos sí.
  const draggableAttr = sinDesglose ? 'false' : 'true';
  const tituloDrag = sinDesglose ? '' : 'title="Arrastra este movimiento sobre otro para convertirlo en su detalle"';

  return `<div class="mov-row-wrap">
    <div class="mov-row ${pagado ? 'pagado' : ''}" draggable="${draggableAttr}" data-movimiento-id="${m.id}" ${tituloDrag}>

      <!-- ▸ DESKTOP: columnas horizontales -->
      <div class="mov-desktop">
        ${checkbox}
        <div class="mov-col-concepto">
          <div class="mov-concepto ${pagado ? 'pagado-text' : ''}">${escapeHtml(m.concepto)}</div>
          <div class="mov-tag-row">${badgeTipo} ${badgeTransferencia} ${badgeDetalles} ${chipCuenta}</div>
        </div>
        <div class="mov-col-categoria">${columnaCategoria}</div>
        <div class="mov-col-fecha">${formatoFecha(m.fecha)}</div>
        <div class="mov-col-estado">${badgeEstado}</div>
        <div class="mov-col-creado" title="Fecha de creación">${formatoFechaHora(m.creado_en)}</div>
        <div class="mov-monto ${claseMonto}">${montoStr}</div>
        <div class="mov-actions">${acciones}</div>
      </div>

      <!-- ▸ MOBILE: tarjeta apilada, toda la info visible -->
      <div class="mov-mobile">
        <div class="movm-top">
          ${checkbox}
          <div class="movm-concepto-wrap">
            <div class="movm-concepto ${pagado ? 'pagado-text' : ''}">${escapeHtml(m.concepto)}</div>
            <div class="movm-badges">${badgeTipo} ${badgeTransferencia} ${badgeEstado} ${badgeDetalles} ${chipCuenta}</div>
          </div>
          <div class="movm-monto ${claseMonto}">${montoStr}</div>
        </div>
        <div class="movm-meta">
          <span class="movm-meta-item">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="12" height="12"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>
            ${formatoFecha(m.fecha)}
          </span>
          <span class="movm-meta-dot">·</span>
          <span class="movm-meta-item">${columnaCategoria}</span>
        </div>
        <div class="movm-creado">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="11" height="11"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>
          Registrado: ${formatoFechaHora(m.creado_en)}
        </div>
        <div class="movm-actions">${acciones}</div>
      </div>

    </div>

    <div class="detalle-panel-container ${detalleAbierto ? 'open' : ''}">
      ${detalleAbierto ? detallePanelHTML(m.id) : ''}
    </div>
  </div>`;
}

// ---------------- Detalle de movimiento (desglose) ----------------
function detallePanelHTML(movimientoId) {
  const detalles = state.detallesCache[movimientoId];

  if (!detalles) {
    return `<div class="detalle-panel card"><div class="detalle-loading">Cargando detalle...</div></div>`;
  }

  if (detalles.length === 0) {
    return `<div class="detalle-panel card">
      <div class="detalle-empty">Aún no hay detalles registrados. Usa el botón «+» para añadir el primero.</div>
    </div>`;
  }

  const totalDetalle = detalles.reduce((acc, d) => acc + Number(d.monto), 0);
  const filas = detalles.map(d => detalleItemHTML(movimientoId, d)).join('');

  return `<div class="detalle-panel card">
    <div class="detalle-panel-head">
      <span>Desglose del movimiento</span>
      <span class="detalle-panel-total">${formatoMoneda(totalDetalle)}</span>
    </div>
    <div class="detalle-lista">${filas}</div>
  </div>`;
}

function detalleItemHTML(movimientoId, d) {
  const pagado = d.estado === 'pagado';
  const esIngreso = d.tipo_movimiento === 'ingreso';

  // Badge de tipo: verde para ingreso, rojo para gasto
  const badgeTipoDetalle = `<span class="badge-tipo-detalle ${esIngreso ? 'ingreso' : 'gasto'}">${esIngreso ? '+ Ingreso' : '− Gasto'}</span>`;

  // Monto con signo según tipo
  const montoStr = `${esIngreso ? '+' : '−'} ${formatoMoneda(d.monto)}`;
  const colorMonto = esIngreso ? 'var(--success)' : 'var(--danger)';

  // Chips de categoría y cuenta
  const chipCategoria = d.categoria_detalle_nombre
    ? `<span class="chip-categoria-detalle" style="background:${colorSeguro(d.categoria_detalle_color, '#0F766E')}1A; color:${colorSeguro(d.categoria_detalle_color, '#0F766E')}">${escapeHtml(d.categoria_detalle_nombre)}</span>`
    : '';
  const chipCuentaDetalle = d.cuenta_nombre
    ? `<span class="chip-cuenta">${escapeHtml(d.cuenta_nombre)}</span>`
    : '';

  return `<div class="detalle-item ${pagado ? 'pagado' : ''}" draggable="true" data-detalle-id="${d.id}" data-detalle-mov-id="${movimientoId}" title="Arrastra este detalle sobre otro movimiento para moverlo">
    <div class="detalle-check ${pagado ? 'checked' : ''}" data-toggle-detalle="${d.id}" data-toggle-detalle-estado="${pagado ? 'pendiente' : 'pagado'}">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M20 6 9 17l-5-5"/></svg>
    </div>
    <div class="detalle-info">
      <div class="detalle-concepto-row">
        ${badgeTipoDetalle}
        <span class="detalle-concepto ${pagado ? 'pagado-text' : ''}">${escapeHtml(d.concepto)}</span>
      </div>
      <div class="detalle-meta">${formatoFecha(d.fecha)}${d.hora ? ' · ' + formatoHora(d.hora) : ''} ${chipCategoria} ${chipCuentaDetalle}</div>
    </div>
    <div class="detalle-monto" style="color:${colorMonto}">${montoStr}</div>
    <div class="detalle-actions">
      <button class="btn-icon btn-icon-sm" data-edit-detalle="${d.id}" data-edit-detalle-mov="${movimientoId}" title="Editar detalle">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="12" height="12"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4Z"/></svg>
      </button>
      <button class="btn-icon btn-icon-sm" data-delete-detalle="${d.id}" title="Eliminar detalle" style="color:var(--danger)">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="12" height="12"><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>
      </button>
    </div>
  </div>`;
}

async function toggleDetallePanel(movimientoId) {
  movimientoId = String(movimientoId);

  if (state.detalleAbiertoId === movimientoId) {
    state.detalleAbiertoId = null;
    renderChecklist();
    return;
  }

  state.detalleAbiertoId = movimientoId;
  renderChecklist(); // muestra el estado "cargando"
  await cargarDetalles(movimientoId);
  renderChecklist();
}

async function toggleEstadoDetalle(id, nuevoEstado) {
  const res = await apiFetch(`/detalles/${id}/estado`, {
    method: 'PATCH',
    body: JSON.stringify({ estado: nuevoEstado })
  });
  if (!res || !res.ok) {
    mostrarToast(res?.mensaje || 'No se pudo actualizar el detalle', 'error');
  }
  // La actualización visual real llega vía WebSocket ('detalle:actualizado' / 'movimiento:actualizado')
}

async function toggleEstado(id, nuevoEstado) {
  const res = await apiFetch(`/movimientos/${id}/estado`, {
    method: 'PATCH',
    body: JSON.stringify({ estado: nuevoEstado })
  });
  if (res && res.ok) {
    mostrarToast(`Movimiento marcado como ${nuevoEstado}`, 'success');
    // La actualización visual real llega vía WebSocket
  } else {
    mostrarToast(res?.mensaje || 'No se pudo actualizar el estado', 'error');
  }
}

// ---------------- Drag & Drop: mover movimientos/detalles entre sí ----------------
function bindDragAndDrop(cont) {
  // ── Filas de movimiento: origen y destino a la vez ──
  cont.querySelectorAll('.mov-row[data-movimiento-id]').forEach(row => {
    row.addEventListener('dragstart', (e) => {
      const payload = { tipo: 'movimiento', id: row.dataset.movimientoId };
      e.dataTransfer.setData('text/plain', JSON.stringify(payload));
      e.dataTransfer.effectAllowed = 'move';
      row.classList.add('dragging');
    });
    row.addEventListener('dragend', () => row.classList.remove('dragging'));

    row.addEventListener('dragover', (e) => {
      e.preventDefault();
      row.classList.add('drag-over');
    });
    row.addEventListener('dragleave', () => row.classList.remove('drag-over'));

    row.addEventListener('drop', async (e) => {
      e.preventDefault();
      row.classList.remove('drag-over');
      const destinoId = row.dataset.movimientoId;
      const raw = e.dataTransfer.getData('text/plain');
      if (!raw) return;

      let payload;
      try { payload = JSON.parse(raw); } catch { return; }

      if (payload.tipo === 'movimiento') {
        if (String(payload.id) === String(destinoId)) return;
        await moverMovimientoComoDetalle(payload.id, destinoId);
      } else if (payload.tipo === 'detalle') {
        if (String(payload.origenMovimientoId) === String(destinoId)) return;
        await moverDetalleAOtroMovimiento(payload.id, destinoId);
      }
    });
  });

  // ── Ítems de detalle: solo origen (se sueltan sobre una fila de movimiento) ──
  cont.querySelectorAll('.detalle-item[data-detalle-id]').forEach(item => {
    item.addEventListener('dragstart', (e) => {
      const payload = {
        tipo: 'detalle',
        id: item.dataset.detalleId,
        origenMovimientoId: item.dataset.detalleMovId
      };
      e.dataTransfer.setData('text/plain', JSON.stringify(payload));
      e.dataTransfer.effectAllowed = 'move';
      e.stopPropagation();
      item.classList.add('dragging');
    });
    item.addEventListener('dragend', (e) => {
      e.stopPropagation();
      item.classList.remove('dragging');
    });
  });
}

async function moverMovimientoComoDetalle(movimientoOrigenId, movimientoDestinoId) {
  const res = await apiFetch(`/movimientos/${movimientoOrigenId}/mover-a/${movimientoDestinoId}`, {
    method: 'PATCH'
  });
  if (res && res.ok) {
    mostrarToast('Movimiento convertido en detalle', 'success');
  } else {
    mostrarToast(res?.mensaje || 'No se pudo mover el movimiento', 'error');
  }
}

async function moverDetalleAOtroMovimiento(detalleId, movimientoDestinoId) {
  const res = await apiFetch(`/detalles/${detalleId}/mover`, {
    method: 'PATCH',
    body: JSON.stringify({ movimiento_id: movimientoDestinoId })
  });
  if (res && res.ok) {
    mostrarToast('Detalle movido a otro movimiento', 'success');
  } else {
    mostrarToast(res?.mensaje || 'No se pudo mover el detalle', 'error');
  }
}

// ---------------- Modal CRUD: Movimiento ----------------
function bindModal() {
  const overlay = document.getElementById('modalOverlay');
  document.getElementById('modalClose').addEventListener('click', cerrarModal);
  document.getElementById('btnCancelar').addEventListener('click', cerrarModal);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) cerrarModal(); });

  document.querySelectorAll('.seg-control').forEach(seg => {
    seg.addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn || btn.disabled) return;
      seg.querySelectorAll('.seg-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      if (seg.id === 'segTipoMovimiento') actualizarBloquesPorTipo(btn.dataset.val);
    });
  });

  document.getElementById('movForm').addEventListener('submit', guardarMovimiento);

  // Vista previa de la regularización (saldo del sistema vs. saldo real)
  document.getElementById('fCuentaRegularizar').addEventListener('change', actualizarPreviewRegularizacion);
  document.getElementById('fFecha').addEventListener('change', () => {
    if (valorSeg('segTipoMovimiento') === 'regularizacion') actualizarPreviewRegularizacion();
  });
  let esperaSaldo;
  document.getElementById('fSaldoReal').addEventListener('input', () => {
    clearTimeout(esperaSaldo);
    esperaSaldo = setTimeout(actualizarPreviewRegularizacion, 300);
  });

  // Confirmación de eliminado (movimiento o detalle)
  document.getElementById('btnCancelarEliminar').addEventListener('click', () => {
    document.getElementById('confirmOverlay').classList.remove('show');
  });
  document.getElementById('btnConfirmarEliminar').addEventListener('click', confirmarEliminar);
}

// Muestra/oculta categoría+cuenta (ingreso/gasto) vs. cuenta origen/destino
// (transferencia) según el tipo de movimiento elegido en el formulario.
function actualizarBloquesPorTipo(tipo) {
  const esTransferencia = tipo === 'transferencia';
  const esRegularizacion = tipo === 'regularizacion';
  const esIngresoGasto = !esTransferencia && !esRegularizacion;

  document.getElementById('bloqueCategoriaCuenta').style.display = esIngresoGasto ? '' : 'none';
  document.getElementById('bloqueTransferencia').style.display = esTransferencia ? '' : 'none';
  document.getElementById('bloqueRegularizacion').style.display = esRegularizacion ? '' : 'none';
  // En una regularización el monto lo calcula el sistema y siempre queda
  // aplicada (pagada), así que no se piden monto, tipo de registro ni estado.
  document.getElementById('campoMonto').style.display = esRegularizacion ? 'none' : '';
  document.getElementById('filaRegistroEstado').style.display = esRegularizacion ? 'none' : '';

  document.getElementById('fCategoria').required = esIngresoGasto;
  document.getElementById('fCuentaOrigen').required = esTransferencia;
  document.getElementById('fCuentaDestino').required = esTransferencia;
  document.getElementById('fMonto').required = !esRegularizacion;
  document.getElementById('fConcepto').required = !esRegularizacion;
  document.getElementById('fCuentaRegularizar').required = esRegularizacion;
  document.getElementById('fSaldoReal').required = esRegularizacion;
  document.getElementById('fConcepto').placeholder = esRegularizacion
    ? 'Opcional (por defecto: Regularización + cuenta)'
    : 'Ej. Supermercado';

  document.getElementById('btnGuardar').textContent = esRegularizacion ? 'Regularizar cuenta' : 'Guardar movimiento';

  if (esRegularizacion) actualizarPreviewRegularizacion();
}

function valorSeg(segId) {
  return document.querySelector(`#${segId} .seg-btn.active`).dataset.val;
}
function setSeg(segId, valor) {
  document.querySelectorAll(`#${segId} .seg-btn`).forEach(b => {
    b.classList.toggle('active', b.dataset.val === valor);
  });
}

// opciones (solo al crear): { tipo: 'regularizacion', cuentaId } para abrir
// el formulario ya listo para regularizar una cuenta (botón en Cuentas).
function abrirModal(id = null, opciones = {}) {
  const form = document.getElementById('movForm');
  form.reset();
  state.editandoId = id;

  // Un movimiento existente no puede convertirse en regularización
  const btnReg = document.querySelector('#segTipoMovimiento [data-val="regularizacion"]');
  btnReg.disabled = Boolean(id);
  btnReg.title = id
    ? 'Un movimiento existente no puede convertirse en regularización'
    : 'Ajusta el saldo de una cuenta al saldo real';

  const montoInput = document.getElementById('fMonto');
  const segEstado = document.getElementById('segEstado');
  const notaMonto = document.getElementById('notaMontoCalculado');
  const notaEstado = document.getElementById('notaEstadoCalculado');

  if (id) {
    const m = buscarMovimiento(id);
    if (!m) return;
    document.getElementById('modalTitle').textContent = 'Editar movimiento';
    document.getElementById('movId').value = m.id;
    document.getElementById('fConcepto').value = m.concepto;
    document.getElementById('fCategoria').value = m.categoria_id || '';
    document.getElementById('fCuenta').value = m.cuenta_id || '';
    document.getElementById('fCuentaOrigen').value = m.cuenta_origen_id || '';
    document.getElementById('fCuentaDestino').value = m.cuenta_destino_id || '';
    document.getElementById('fMonto').value = m.monto;
    document.getElementById('fFecha').value = m.fecha;
    document.getElementById('fDescripcion').value = m.descripcion || '';
    setSeg('segTipoMovimiento', m.tipo_movimiento);
    setSeg('segTipoRegistro', m.tipo_registro);
    setSeg('segEstado', m.estado);
    actualizarBloquesPorTipo(m.tipo_movimiento);

    const tieneDetalle = Number(m.tiene_detalle) === 1;
    montoInput.readOnly = tieneDetalle;
    notaMonto.style.display = tieneDetalle ? 'block' : 'none';
    notaEstado.style.display = tieneDetalle ? 'block' : 'none';
    segEstado.classList.toggle('seg-disabled', tieneDetalle);
    segEstado.querySelectorAll('.seg-btn').forEach(b => { b.disabled = tieneDetalle; });
  } else {
    document.getElementById('modalTitle').textContent = 'Nuevo movimiento';
    document.getElementById('movId').value = '';
    document.getElementById('fFecha').value = fechaLocalHoy();
    const tipoInicial = opciones.tipo || 'gasto';
    document.getElementById('modalTitle').textContent = tipoInicial === 'regularizacion' ? 'Regularizar cuenta' : 'Nuevo movimiento';
    document.getElementById('fCuentaRegularizar').value = opciones.cuentaId || '';
    setSeg('segTipoMovimiento', tipoInicial);
    setSeg('segTipoRegistro', 'generico');
    setSeg('segEstado', 'pendiente');
    actualizarBloquesPorTipo(tipoInicial);

    montoInput.readOnly = false;
    notaMonto.style.display = 'none';
    notaEstado.style.display = 'none';
    segEstado.classList.remove('seg-disabled');
    segEstado.querySelectorAll('.seg-btn').forEach(b => { b.disabled = false; });
  }

  document.getElementById('modalOverlay').classList.add('show');
}

function cerrarModal() {
  document.getElementById('modalOverlay').classList.remove('show');
  state.editandoId = null;
}

async function guardarMovimiento(e) {
  e.preventDefault();

  const tipoMovimiento = valorSeg('segTipoMovimiento');
  const esTransferencia = tipoMovimiento === 'transferencia';

  if (tipoMovimiento === 'regularizacion') {
    await guardarRegularizacion();
    return;
  }

  const payload = {
    concepto: document.getElementById('fConcepto').value.trim(),
    monto: Number(document.getElementById('fMonto').value),
    fecha: document.getElementById('fFecha').value,
    descripcion: document.getElementById('fDescripcion').value.trim(),
    tipo_movimiento: tipoMovimiento,
    tipo_registro: valorSeg('segTipoRegistro'),
    estado: valorSeg('segEstado')
  };

  if (esTransferencia) {
    const cuentaOrigen = document.getElementById('fCuentaOrigen').value;
    const cuentaDestino = document.getElementById('fCuentaDestino').value;
    if (!cuentaOrigen || !cuentaDestino) {
      mostrarToast('Selecciona cuenta origen y cuenta destino', 'error');
      return;
    }
    if (cuentaOrigen === cuentaDestino) {
      mostrarToast('La cuenta origen y destino no pueden ser la misma', 'error');
      return;
    }
    payload.cuenta_origen_id = Number(cuentaOrigen);
    payload.cuenta_destino_id = Number(cuentaDestino);
  } else {
    const categoriaId = document.getElementById('fCategoria').value;
    if (!categoriaId) {
      mostrarToast('Selecciona una categoría', 'error');
      return;
    }
    payload.categoria_id = Number(categoriaId);
    const cuentaId = document.getElementById('fCuenta').value;
    if (cuentaId) payload.cuenta_id = Number(cuentaId);
  }

  const id = document.getElementById('movId').value;
  const res = id
    ? await apiFetch(`/movimientos/${id}`, { method: 'PUT', body: JSON.stringify(payload) })
    : await apiFetch('/movimientos', { method: 'POST', body: JSON.stringify(payload) });

  if (res && res.ok) {
    mostrarToast(id ? 'Movimiento actualizado' : 'Movimiento creado', 'success');
    cerrarModal();
  } else {
    mostrarToast(res?.mensaje || 'No se pudo guardar el movimiento', 'error');
  }
}

function abrirConfirmacionEliminar(id) {
  state.idAEliminar = id;
  state.tipoAEliminar = 'movimiento';
  document.getElementById('confirmTitle').textContent = '¿Eliminar movimiento?';
  document.getElementById('confirmOverlay').classList.add('show');
}

async function confirmarEliminar() {
  const id = state.idAEliminar;
  const tipo = state.tipoAEliminar;
  document.getElementById('confirmOverlay').classList.remove('show');
  if (!id) return;

  if (tipo === 'detalle') {
    const res = await apiFetch(`/detalles/${id}`, { method: 'DELETE' });
    if (res && res.ok) {
      mostrarToast('Detalle eliminado', 'success');
      if (state.detalleAbiertoId) {
        await cargarDetalles(state.detalleAbiertoId);
        renderChecklist();
      }
    } else {
      mostrarToast(res?.mensaje || 'No se pudo eliminar el detalle', 'error');
    }
    return;
  }

  const res = await apiFetch(`/movimientos/${id}`, { method: 'DELETE' });
  if (res && res.ok) {
    mostrarToast('Movimiento eliminado', 'success');
  } else {
    mostrarToast(res?.mensaje || 'No se pudo eliminar el movimiento', 'error');
  }
}

// ---------------- Modal: Detalle de movimiento ----------------
function bindModalDetalle() {
  const overlay = document.getElementById('modalDetalleOverlay');
  document.getElementById('modalDetalleClose').addEventListener('click', cerrarModalDetalle);
  document.getElementById('btnCancelarDetalle').addEventListener('click', cerrarModalDetalle);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) cerrarModalDetalle(); });
  document.getElementById('detalleForm').addEventListener('submit', guardarDetalle);
}

function abrirModalDetalle(movimientoId, detalleId = null) {
  const form = document.getElementById('detalleForm');
  form.reset();
  document.getElementById('detalleMovimientoId').value = movimientoId;
  document.getElementById('detalleId').value = detalleId || '';

  if (detalleId) {
    const detalles = state.detallesCache[movimientoId] || [];
    const d = detalles.find(x => String(x.id) === String(detalleId));
    if (!d) return;
    document.getElementById('modalDetalleTitle').textContent = 'Editar detalle';
    document.getElementById('dConcepto').value = d.concepto;
    document.getElementById('dMonto').value = d.monto;
    document.getElementById('dFecha').value = d.fecha;
    document.getElementById('dHora').value = d.hora ? d.hora.slice(0, 5) : '';
    document.getElementById('dCategoriaDetalle').value = d.categoria_detalle_id || '';
    document.getElementById('dCuenta').value = d.cuenta_id || '';
    setSeg('segDetalleTipo', d.tipo_movimiento || 'gasto');
    setSeg('segDetalleEstado', d.estado);
  } else {
    document.getElementById('modalDetalleTitle').textContent = 'Nuevo detalle';
    document.getElementById('dFecha').value = fechaLocalHoy();
    const ahora = new Date();
    document.getElementById('dHora').value = `${String(ahora.getHours()).padStart(2, '0')}:${String(ahora.getMinutes()).padStart(2, '0')}`;
    document.getElementById('dCategoriaDetalle').value = '';

    // Pre-seleccionar la cuenta del movimiento cabecera si tiene una
    const mov = buscarMovimiento(movimientoId);
    document.getElementById('dCuenta').value = (mov && mov.cuenta_id) ? mov.cuenta_id : '';

    setSeg('segDetalleTipo', 'gasto');
    setSeg('segDetalleEstado', 'pendiente');
  }

  document.getElementById('modalDetalleOverlay').classList.add('show');
}

function cerrarModalDetalle() {
  document.getElementById('modalDetalleOverlay').classList.remove('show');
}

async function guardarDetalle(e) {
  e.preventDefault();
  const movimientoId = document.getElementById('detalleMovimientoId').value;
  const detalleId = document.getElementById('detalleId').value;
  const categoriaDetalleValor = document.getElementById('dCategoriaDetalle').value;
  const cuentaValor = document.getElementById('dCuenta').value;

  const payload = {
    concepto: document.getElementById('dConcepto').value.trim(),
    tipo_movimiento: valorSeg('segDetalleTipo'),
    monto: Number(document.getElementById('dMonto').value),
    fecha: document.getElementById('dFecha').value,
    hora: document.getElementById('dHora').value || null,
    estado: valorSeg('segDetalleEstado'),
    categoria_detalle_id: categoriaDetalleValor ? Number(categoriaDetalleValor) : null,
    cuenta_id: cuentaValor ? Number(cuentaValor) : null
  };

  const res = detalleId
    ? await apiFetch(`/detalles/${detalleId}`, { method: 'PUT', body: JSON.stringify(payload) })
    : await apiFetch(`/detalles/movimiento/${movimientoId}`, { method: 'POST', body: JSON.stringify(payload) });

  if (res && res.ok) {
    mostrarToast(detalleId ? 'Detalle actualizado' : 'Detalle agregado', 'success');
    cerrarModalDetalle();
    state.detalleAbiertoId = movimientoId;
    await cargarDetalles(movimientoId);
    renderChecklist();
  } else {
    mostrarToast(res?.mensaje || 'No se pudo guardar el detalle', 'error');
  }
}

function abrirConfirmacionEliminarDetalle(id) {
  state.idAEliminar = id;
  state.tipoAEliminar = 'detalle';
  document.getElementById('confirmTitle').textContent = '¿Eliminar este detalle?';
  document.getElementById('confirmOverlay').classList.add('show');
}

// ---------------- WebSockets ----------------
function initSocket() {
  const socket = io({
    auth: { token: localStorage.getItem('token') }
  });

  socket.on('connect_error', (err) => {
    console.error('Error de conexión WebSocket:', err.message);
  });

  socket.on('movimiento:creado', () => cargarMovimientos());
  socket.on('movimiento:actualizado', () => cargarMovimientos());
  socket.on('movimiento:estado-cambiado', () => cargarMovimientos());
  socket.on('movimiento:eliminado', (payload) => {
    // Si el movimiento eliminado tenía su panel de detalle abierto (por
    // haber sido "absorbido" por otro al arrastrarlo), se cierra.
    if (payload && state.detalleAbiertoId === String(payload.id)) {
      state.detalleAbiertoId = null;
    }
    cargarMovimientos();
  });

  socket.on('detalle:creado', (payload) => sincronizarDesdeDetalle(payload));
  socket.on('detalle:actualizado', (payload) => sincronizarDesdeDetalle(payload));
  socket.on('detalle:eliminado', (payload) => sincronizarDesdeDetalle(payload));
  socket.on('detalle:movido', (payload) => sincronizarDesdeDetalleMovido(payload));
}

function sincronizarDesdeDetalle(payload) {
  const movimientoId = String(
    payload.movimiento_id ||
    (payload.movimiento && payload.movimiento.id) ||
    (payload.detalle && payload.detalle.movimiento_id) ||
    ''
  );
  if (!movimientoId || state.detalleAbiertoId !== movimientoId) return;

  cargarDetalles(movimientoId).then(() => {
    if (state.vista === 'checklist') renderChecklist();
  });
}

function sincronizarDesdeDetalleMovido(payload) {
  const origenId = String(payload.movimiento_origen_id || '');
  const destinoId = String(payload.movimiento_destino_id || '');

  if (state.detalleAbiertoId === origenId || state.detalleAbiertoId === destinoId) {
    cargarDetalles(state.detalleAbiertoId).then(() => {
      if (state.vista === 'checklist') renderChecklist();
    });
  }
}

// ---------------- Utilidades ----------------
function formatoFecha(fecha) {
  const [y, m, d] = fecha.split('-');
  return `${d}/${m}/${y}`;
}

function formatoFechaHora(fechaStr) {
  if (!fechaStr) return '—';
  const d = new Date(fechaStr);
  const pad = n => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth()+1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Convierte 'HH:MM:SS' (columna TIME) a formato 12h, ej: 7:00 am
function formatoHora(horaStr) {
  if (!horaStr) return '';
  const [h, m] = horaStr.split(':').map(Number);
  const periodo = h >= 12 ? 'pm' : 'am';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${periodo}`;
}

// Formato compacto para valores en las barras (ej: S/ 1.2k)
function formatoMonedaCorta(valor) {
  const n = Number(valor || 0);
  if (n >= 1000) return `S/ ${(n/1000).toFixed(1)}k`;
  return `S/ ${n.toFixed(0)}`;
}

// Escapa texto para insertarlo en HTML, incluidas comillas (seguro también
// dentro de atributos).
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Solo acepta colores hex #RRGGBB (se les concatena alfa, p. ej. "1A"); cualquier otra cosa usa el
// color por defecto. Evita inyectar CSS/HTML a través de atributos style.
function colorSeguro(color, porDefecto = '#0F766E') {
  return /^#[0-9a-f]{6}$/i.test(color || '') ? color : porDefecto;
}

function mostrarToast(mensaje, tipo = 'success') {
  const cont = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast ${tipo}`;
  toast.textContent = mensaje;
  cont.appendChild(toast);
  setTimeout(() => toast.remove(), 3000);
}

init();
// ---------------- Reporte: Tasa de ahorro ----------------
const META_AHORRO = 20; // % de referencia (regla 50/30/20)
const MESES_CORTOS = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];

function bindAhorro() {
  document.querySelectorAll('[data-modo-ahorro]').forEach(chip => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('[data-modo-ahorro]').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      state.modoAhorro = chip.dataset.modoAhorro;
      cargarReporteAhorro();
    });
  });
}

async function cargarReporteAhorro() {
  const res = await apiFetch(`/movimientos/reporte/ahorro?anio=${state.anio}&modo=${state.modoAhorro}`);
  if (res && res.ok) renderReporteAhorro(res.data);
}

function formatoTasa(tasa) {
  if (tasa === null || tasa === undefined) return '—';
  return `${tasa < 0 ? '−' : ''}${Math.abs(tasa).toFixed(1)}%`;
}

function formatoMonedaConSigno(valor) {
  return Number(valor) < 0 ? `− ${formatoMoneda(Math.abs(valor))}` : formatoMoneda(valor);
}

function renderReporteAhorro(data) {
  document.getElementById('ahorroAnioLabel').textContent = data.anio;
  document.getElementById('ahorroModoDesc').textContent = data.modo === 'plan'
    ? 'Incluye lo planificado y pendiente: es una proyección'
    : 'Solo lo cobrado y pagado';

  // KPIs
  const tasaAnual = data.anual.tasa;
  const tag = document.getElementById('ahKpiTasaTag');
  document.getElementById('ahKpiTasa').textContent = formatoTasa(tasaAnual);
  if (tasaAnual === null) {
    tag.textContent = 'Sin ingresos registrados'; tag.className = 'kpi-tag neutral';
  } else if (tasaAnual >= META_AHORRO) {
    tag.textContent = `Sobre la meta del ${META_AHORRO}%`; tag.className = 'kpi-tag success';
  } else if (tasaAnual >= 0) {
    tag.textContent = `Bajo la meta del ${META_AHORRO}%`; tag.className = 'kpi-tag warning';
  } else {
    tag.textContent = 'Gastas más de lo que ingresas'; tag.className = 'kpi-tag danger';
  }

  const kpiAhorro = document.getElementById('ahKpiAhorro');
  kpiAhorro.textContent = formatoMonedaConSigno(data.anual.ahorro);
  kpiAhorro.classList.toggle('negativo', data.anual.ahorro < 0);
  document.getElementById('ahKpiIngresos').textContent = `de ${formatoMoneda(data.anual.ingresos)} ingresados`;
  document.getElementById('ahKpiInversion').textContent = formatoMoneda(data.anual.inversion);
  document.getElementById('ahKpiMejor').textContent = data.mejorMes ? MESES[data.mejorMes.mes - 1] : '—';
  document.getElementById('ahKpiMejorTag').textContent = data.mejorMes ? `Ahorraste ${formatoTasa(data.mejorMes.tasa)}` : 'Sin datos';

  renderGraficoAhorro(data.meses);
  renderTablaAhorro(data);
}

// Barras verticales desde una línea base en 0 %: hacia arriba (verde) si
// ahorraste, hacia abajo (rojo) si gastaste más de lo que ingresaste.
// El signo y la dirección de la barra refuerzan el color (no depende solo de él).
function renderGraficoAhorro(meses) {
  const cont = document.getElementById('ahorroChart');
  const tasas = meses.map(m => m.tasa).filter(t => t !== null);

  if (tasas.length === 0) {
    cont.innerHTML = '<div class="empty-state">Aún no hay ingresos registrados en este año.</div>';
    return;
  }

  // Dominio: siempre incluye 0 % y la meta, con un margen arriba/abajo
  const maxV = Math.max(META_AHORRO, ...tasas) * 1.1;
  const minV = Math.min(0, ...tasas) * 1.1;
  const rango = maxV - minV;
  const pct = (v) => ((maxV - v) / rango) * 100;   // distancia desde arriba, en %
  const ceroTop = pct(0);
  const metaTop = pct(META_AHORRO);

  const columnas = meses.map(m => {
    const nombre = MESES[m.mes - 1];
    if (m.tasa === null) {
      const etiqueta = m.sinDatos ? 'sin movimientos' : 'sin ingresos';
      return `<div class="ah-col vacia" tabindex="0" data-mes="${m.mes}" aria-label="${nombre}: ${etiqueta}"></div>`;
    }
    const positivo = m.tasa >= 0;
    const alto = Math.max((Math.abs(m.tasa) / rango) * 100, 0.6);
    const posicion = positivo ? `bottom:${100 - ceroTop}%` : `top:${ceroTop}%`;
    return `<div class="ah-col" tabindex="0" data-mes="${m.mes}" aria-label="${nombre}: tasa de ahorro ${formatoTasa(m.tasa)}">
      <div class="ah-bar ${positivo ? 'pos' : 'neg'}" style="${posicion}; height:${alto}%"></div>
    </div>`;
  }).join('');

  cont.innerHTML = `
    <div class="ah-plot">
      <div class="ah-linea-cero" style="top:${ceroTop}%"><span>0%</span></div>
      <div class="ah-linea-meta" style="top:${metaTop}%"><span>Meta ${META_AHORRO}%</span></div>
      <div class="ah-cols">${columnas}</div>
      <div class="ah-tooltip" id="ahTooltip" role="status" hidden></div>
    </div>
    <div class="ah-meses" aria-hidden="true">${MESES_CORTOS.map(m => `<span><span class="m-largo">${m}</span><span class="m-corto">${m[0]}</span></span>`).join('')}</div>
  `;

  const tooltip = document.getElementById('ahTooltip');
  const plot = cont.querySelector('.ah-plot');

  const mostrar = (col) => {
    const m = meses[Number(col.dataset.mes) - 1];
    const titulo = `<strong>${MESES[m.mes - 1]}</strong>`;
    tooltip.innerHTML = m.tasa === null
      ? `${titulo}<div class="ah-tt-row">${m.sinDatos ? 'Sin movimientos' : 'Sin ingresos este mes'}</div>`
      : `${titulo}
        <div class="ah-tt-tasa">${formatoTasa(m.tasa)}</div>
        <div class="ah-tt-row"><span>Ingresos</span><span>${formatoMoneda(m.ingresos)}</span></div>
        <div class="ah-tt-row"><span>Gastos y deudas</span><span>${formatoMoneda(m.consumo)}</span></div>
        <div class="ah-tt-row"><span>Ahorro</span><span>${formatoMonedaConSigno(m.ahorro)}</span></div>`;
    tooltip.hidden = false;

    // Centrado sobre la columna, sin salirse del área del gráfico
    const pr = plot.getBoundingClientRect();
    const cr = col.getBoundingClientRect();
    const ancho = tooltip.offsetWidth;
    let left = cr.left - pr.left + cr.width / 2 - ancho / 2;
    left = Math.max(0, Math.min(left, pr.width - ancho));
    tooltip.style.left = `${left}px`;
    col.classList.add('activa');
  };
  const ocultar = (col) => { tooltip.hidden = true; col.classList.remove('activa'); };

  cont.querySelectorAll('.ah-col').forEach(col => {
    col.addEventListener('mouseenter', () => mostrar(col));
    col.addEventListener('mouseleave', () => ocultar(col));
    col.addEventListener('focus', () => mostrar(col));
    col.addEventListener('blur', () => ocultar(col));
  });
}

function renderTablaAhorro(data) {
  const filas = data.meses.map(m => {
    if (m.sinDatos) {
      return `<tr class="sin-datos"><th scope="row">${MESES[m.mes - 1]}</th><td colspan="5">Sin movimientos</td></tr>`;
    }
    const neg = m.ahorro < 0;
    return `<tr>
      <th scope="row">${MESES[m.mes - 1]}</th>
      <td>${formatoMoneda(m.ingresos)}</td>
      <td>${formatoMoneda(m.consumo)}</td>
      <td>${formatoMoneda(m.inversion)}</td>
      <td class="${neg ? 'negativo' : ''}">${formatoMonedaConSigno(m.ahorro)}</td>
      <td class="${m.tasa !== null && m.tasa < 0 ? 'negativo' : ''}">${formatoTasa(m.tasa)}</td>
    </tr>`;
  }).join('');
  document.getElementById('ahorroTablaBody').innerHTML = filas;

  const a = data.anual;
  document.getElementById('ahorroTablaFoot').innerHTML = `<tr>
    <th scope="row">Total ${data.anio}</th>
    <td>${formatoMoneda(a.ingresos)}</td>
    <td>${formatoMoneda(a.consumo)}</td>
    <td>${formatoMoneda(a.inversion)}</td>
    <td class="${a.ahorro < 0 ? 'negativo' : ''}">${formatoMonedaConSigno(a.ahorro)}</td>
    <td class="${a.tasa !== null && a.tasa < 0 ? 'negativo' : ''}">${formatoTasa(a.tasa)}</td>
  </tr>`;
}

// ---------------- Checklist: búsqueda por rango de fechas ----------------
// Busca un movimiento por id en la lista del mes y en la del rango.
function buscarMovimiento(id) {
  const igual = (m) => String(m.id) === String(id);
  return state.movimientos.find(igual) || state.movimientosRango.find(igual) || null;
}

function bindRangoFechas() {
  const form = document.getElementById('rangoForm');
  const desdeInput = document.getElementById('rangoDesde');
  const hastaInput = document.getElementById('rangoHasta');

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const desde = desdeInput.value;
    const hasta = hastaInput.value;
    if (!desde && !hasta) {
      mostrarToast('Elige al menos una fecha de inicio o de fin', 'error');
      return;
    }
    if (desde && hasta && desde > hasta) {
      mostrarToast('La fecha de inicio no puede ser posterior a la fecha de fin', 'error');
      return;
    }
    state.rango = { desde, hasta };
    reiniciarEstadoDetalles();
    await cargarMovimientosRango();
  });

  document.getElementById('rangoLimpiar').addEventListener('click', () => {
    state.rango = null;
    state.movimientosRango = [];
    desdeInput.value = '';
    hastaInput.value = '';
    reiniciarEstadoDetalles();
    actualizarUiRango();
    renderChecklist();
  });
}

async function cargarMovimientosRango() {
  if (!state.rango) return;
  const params = new URLSearchParams();
  if (state.rango.desde) params.set('desde', state.rango.desde);
  if (state.rango.hasta) params.set('hasta', state.rango.hasta);

  const res = await apiFetch(`/movimientos?${params}`);
  if (!res) return;
  if (!res.ok) {
    mostrarToast(res.mensaje || 'No se pudo buscar en ese rango', 'error');
    return;
  }
  state.movimientosRango = res.data;
  actualizarUiRango();
  if (state.vista === 'checklist') renderChecklist();
}

// Muestra el resumen del rango (cuántos movimientos, ingresos, gastos y
// balance) y el botón para volver al mes seleccionado.
function actualizarUiRango() {
  const resumen = document.getElementById('rangoResumen');
  document.getElementById('rangoLimpiar').hidden = !state.rango;
  if (!state.rango) {
    resumen.hidden = true;
    return;
  }

  const { desde, hasta } = state.rango;
  const texto = desde && hasta
    ? `del ${formatoFecha(desde)} al ${formatoFecha(hasta)}`
    : desde ? `desde el ${formatoFecha(desde)}` : `hasta el ${formatoFecha(hasta)}`;

  // Sumas en céntimos para evitar errores de redondeo
  let ingresos = 0, gastos = 0;
  state.movimientosRango.forEach(m => {
    const c = Math.round(Number(m.monto) * 100);
    // Las regularizaciones cuentan como ingreso o gasto según su sentido
    const tipo = m.tipo_movimiento === 'regularizacion'
      ? (m.sentido === 'ingreso' ? 'ingreso' : 'gasto')
      : m.tipo_movimiento;
    if (tipo === 'ingreso') ingresos += c;
    if (tipo === 'gasto') gastos += c;
  });
  const n = state.movimientosRango.length;
  const balance = ingresos - gastos;

  resumen.innerHTML = `
    <div class="rango-resumen-titulo">
      <strong>${n} movimiento${n === 1 ? '' : 's'}</strong> ${texto}
      <span class="rango-resumen-nota">El selector de mes no aplica mientras buscas por fechas.</span>
    </div>
    <div class="rango-resumen-totales">
      <span>Ingresos <strong class="txt-ingreso">${formatoMoneda(ingresos / 100)}</strong></span>
      <span>Gastos <strong class="txt-gasto">${formatoMoneda(gastos / 100)}</strong></span>
      <span>Balance <strong>${formatoMonedaConSigno(balance / 100)}</strong></span>
    </div>`;
  resumen.hidden = false;
}

// ---------------- Regularización de cuentas ----------------
// El usuario indica el saldo REAL de una cuenta; el servidor calcula la
// diferencia con el saldo del sistema a esa fecha y registra un ingreso
// (si falta dinero en el sistema) o una salida (si sobra).

let consultaPreviewId = 0; // descarta respuestas viejas si el usuario sigue escribiendo

async function actualizarPreviewRegularizacion() {
  const preview = document.getElementById('regPreview');
  const cuentaId = document.getElementById('fCuentaRegularizar').value;
  const saldoTexto = document.getElementById('fSaldoReal').value;
  const fecha = document.getElementById('fFecha').value;

  preview.className = 'reg-preview';
  if (!cuentaId) {
    preview.textContent = 'Elige la cuenta y escribe su saldo real: se registrará un ingreso o una salida por la diferencia.';
    return;
  }
  if (!fecha) {
    preview.textContent = 'Elige la fecha de la regularización.';
    return;
  }

  const consulta = ++consultaPreviewId;
  const res = await apiFetch(`/cuentas/${encodeURIComponent(cuentaId)}/saldo?fecha=${encodeURIComponent(fecha)}`);
  if (consulta !== consultaPreviewId) return;
  if (!res || !res.ok) {
    preview.textContent = res?.mensaje || 'No se pudo consultar el saldo de la cuenta.';
    preview.classList.add('error');
    return;
  }

  const { nombre, saldo } = res.data;
  const lineaSistema = `Saldo de <strong>${escapeHtml(nombre)}</strong> en el sistema al ${formatoFecha(fecha)}: <strong>${formatoMonedaConSigno(saldo)}</strong>`;

  if (saldoTexto === '' || Number.isNaN(Number(saldoTexto))) {
    preview.innerHTML = `${lineaSistema}<br>Escribe el saldo real para ver la diferencia.`;
    return;
  }

  const diferencia = Math.round(Number(saldoTexto) * 100) - Math.round(Number(saldo) * 100);
  if (diferencia === 0) {
    preview.innerHTML = `${lineaSistema}<br>✓ El saldo real coincide: no hay nada que regularizar.`;
    preview.classList.add('cuadra');
  } else if (diferencia > 0) {
    preview.innerHTML = `${lineaSistema}<br>▲ Se registrará un <strong>ingreso de ${formatoMoneda(diferencia / 100)}</strong> en la cuenta.`;
    preview.classList.add('ingreso');
  } else {
    preview.innerHTML = `${lineaSistema}<br>▼ Se registrará una <strong>salida de ${formatoMoneda(-diferencia / 100)}</strong> de la cuenta.`;
    preview.classList.add('salida');
  }
}

async function guardarRegularizacion() {
  const cuentaId = document.getElementById('fCuentaRegularizar').value;
  const saldoReal = document.getElementById('fSaldoReal').value;
  if (!cuentaId) { mostrarToast('Elige la cuenta a regularizar', 'error'); return; }
  if (saldoReal === '') { mostrarToast('Escribe el saldo real de la cuenta', 'error'); return; }

  const payload = {
    tipo_movimiento: 'regularizacion',
    cuenta_id: Number(cuentaId),
    saldo_real: saldoReal,
    fecha: document.getElementById('fFecha').value,
    concepto: document.getElementById('fConcepto').value.trim(),
    descripcion: document.getElementById('fDescripcion').value.trim()
  };

  const res = await apiFetch('/movimientos', { method: 'POST', body: JSON.stringify(payload) });
  if (res && res.ok) {
    const m = res.data;
    const accion = m.sentido === 'ingreso' ? 'ingreso' : 'salida';
    mostrarToast(`Cuenta regularizada: ${accion} de ${formatoMoneda(m.monto)}`, 'success');
    cerrarModal();
  } else {
    mostrarToast(res?.mensaje || 'No se pudo regularizar la cuenta', 'error');
  }
}

// Fecha de hoy (YYYY-MM-DD) según la hora local del dispositivo.
// No usar toISOString(): devuelve la fecha UTC, que en Perú (UTC−5) ya es
// "mañana" a partir de las 7 p. m.
function fechaLocalHoy() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
