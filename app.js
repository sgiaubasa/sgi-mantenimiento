// ─── Config ──────────────────────────────────────────────────────────────────
const API_URL = window.location.hostname === 'localhost'
  ? 'http://localhost:3002/api'
  : '/api'

// ─── Estado ──────────────────────────────────────────────────────────────────
let usuarioActual        = null
let currentFile          = null
let analisisActual       = null
let desviosCierrePosible = []
let desviosSeleccionados = new Set()
let desvioIdParaCerrar   = null
let usuarioEditandoId    = null

// ─── Auth helpers ─────────────────────────────────────────────────────────────
function getToken()  { return localStorage.getItem('sgi_token') }
function getHeaders() {
  const h = { 'Content-Type': 'application/json' }
  const t = getToken()
  if (t) h['Authorization'] = `Bearer ${t}`
  return h
}

async function apiFetch(path, options = {}) {
  const res = await fetch(API_URL + path, {
    ...options,
    headers: { ...getHeaders(), ...(options.headers || {}) }
  })
  if (res.status === 401) {
    cerrarSesion()
    throw new Error('Sesión expirada. Volvé a iniciar sesión.')
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    throw new Error(data.error || `Error ${res.status}`)
  }
  return res.json()
}

async function apiFormFetch(path, formData) {
  const headers = {}
  const t = getToken()
  if (t) headers['Authorization'] = `Bearer ${t}`
  const res = await fetch(API_URL + path, { method: 'POST', headers, body: formData })
  if (res.status === 401) {
    cerrarSesion()
    throw new Error('Sesión expirada. Volvé a iniciar sesión.')
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    throw new Error(data.error || `Error ${res.status}`)
  }
  return res.json()
}

// ─── Notificaciones toast ────────────────────────────────────────────────────
function showNotification(msg, type = 'success') {
  const n = document.createElement('div')
  n.className = `notification ${type}`
  n.textContent = msg
  document.body.appendChild(n)
  setTimeout(() => n.classList.add('show'), 10)
  setTimeout(() => { n.classList.remove('show'); setTimeout(() => n.remove(), 400) }, 4000)
}

// ─── LOGIN ────────────────────────────────────────────────────────────────────
function mostrarLogin()     { document.getElementById('login-screen').style.display = 'flex'; document.getElementById('dashboard').style.display = 'none' }
function mostrarDashboard() { document.getElementById('login-screen').style.display = 'none'; document.getElementById('dashboard').style.display = 'flex' }

document.getElementById('login-form')?.addEventListener('submit', async e => {
  e.preventDefault()
  const email    = document.getElementById('login-email').value
  const password = document.getElementById('login-password').value
  const errEl    = document.getElementById('login-error')
  const btn      = document.getElementById('btn-login')

  btn.disabled = true; btn.textContent = 'Ingresando...'
  errEl.style.display = 'none'

  try {
    const data = await fetch(API_URL + '/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    })
    const res = await data.json()
    if (!data.ok) throw new Error(res.error || 'Error al ingresar')

    localStorage.setItem('sgi_token',   res.token)
    localStorage.setItem('sgi_usuario', JSON.stringify(res.usuario))
    usuarioActual = res.usuario
    iniciarDashboard()
  } catch (err) {
    errEl.textContent    = err.message
    errEl.style.display  = 'block'
  } finally {
    btn.disabled = false; btn.textContent = 'Ingresar'
  }
})

function cerrarSesion() {
  localStorage.removeItem('sgi_token')
  localStorage.removeItem('sgi_usuario')
  usuarioActual = null
  mostrarLogin()
}

document.getElementById('btn-logout')?.addEventListener('click', e => { e.preventDefault(); cerrarSesion() })

// ─── Inicializar dashboard ────────────────────────────────────────────────────
function iniciarDashboard() {
  mostrarDashboard()

  const nombre    = usuarioActual.nombre || '?'
  const iniciales = nombre.split(' ').map(p => p[0]).join('').toUpperCase().slice(0, 2)
  document.getElementById('user-nombre').textContent = nombre
  document.getElementById('user-rol').textContent    = {
    admin: 'Administrador',
    supervisor: 'Supervisor',
    supervisor_vias: 'Supervisor de Vías',
    operador: 'Operador'
  }[usuarioActual.rol] || usuarioActual.rol
  document.getElementById('user-avatar').textContent = iniciales

  const soloVias = usuarioActual.rol === 'supervisor_vias'
  document.querySelectorAll('.nav-item[data-target]').forEach(el => {
    const target = el.getAttribute('data-target')
    if (soloVias) {
      el.style.display = (target === 'view-indisposiciones' || target === 'view-desvios') ? 'flex' : 'none'
    } else if (el.classList.contains('admin-only')) {
      el.style.display = usuarioActual.rol === 'admin' ? 'flex' : 'none'
    } else {
      el.style.display = 'flex'
    }
  })

  aplicarFiltroEstaciones()
  if (soloVias) {
    // Abrir directamente la solapa Indisposición de Vías y cargar badge de desvíos pendientes
    const navInd = document.querySelector('.nav-item[data-target="view-indisposiciones"]')
    if (navInd) navInd.click()
    loadBadgePendientes()
  } else {
    inicializarCharts()
    const navResumen = document.querySelector('.nav-item[data-target="view-resumen"]')
    if (navResumen) {
      navResumen.click()
    } else {
      loadResumen()
    }
    loadBadgeIndisposiciones()
  }
}

function aplicarFiltroEstaciones() {
  if (!usuarioActual) return
  const estaciones = usuarioActual.estaciones || []
  const esFull = usuarioActual.rol === 'admin' || estaciones.includes('Todas')

  const selectores = [
    '#resumen-estacion', '#plan-estacion', '#estacion-manual',
    '#hist-estacion', '#pend-estacion', '#repo-estacion',
    '#dc-estacion', '#ip-estacion', '#manual-estacion',
    '#form-filtro-estacion', '#fm-estacion',
    '#indisp-filtro-estacion', '#ind-estacion'
  ]

  selectores.forEach(selector => {
    document.querySelectorAll(selector).forEach(sel => {
      // Guardar opciones originales la primera vez para poder restaurarlas al cambiar de usuario
      if (!sel.dataset.origOptions) {
        sel.dataset.origOptions = sel.innerHTML
      } else {
        sel.innerHTML = sel.dataset.origOptions
      }

      if (esFull) return

      Array.from(sel.options).forEach(opt => {
        if (!opt.value) {
          // Si tiene más de 1 sector y es un filtro (no un campo required de carga), dejar "Mis sectores";
          // si tiene solo 1 sector (o 0), eliminar la opción "Todas las estaciones"
          if (estaciones.length > 1 && !sel.required) {
            opt.textContent = 'Mis sectores'
          } else {
            opt.remove()
          }
        } else if (!estaciones.includes(opt.value)) {
          opt.remove()
        }
      })

      if (sel.options.length === 0) {
        sel.innerHTML = '<option value="">Sin sector asignado</option>'
      } else {
        sel.value = sel.options[0].value
      }
    })
  })
}

// ─── Navegación ───────────────────────────────────────────────────────────────
const navItems     = document.querySelectorAll('.nav-item[data-target]')
const viewSections = document.querySelectorAll('.view-section')
const pageTitle    = document.getElementById('dynamic-title')
const pageSubtitle = document.getElementById('dynamic-subtitle')

const viewMeta = {
  'view-resumen': {
    title: 'Indicadores del Sistema de Gestión Integrado',
    subtitle: 'Monitoreo en tiempo real · Normas ISO 9001 e ISO 39001',
    onEnter: () => loadResumen()
  },
  'view-mantenimiento': {
    title: 'Plan de Mantenimiento Preventivo',
    subtitle: 'Análisis automático con IA · Gestión de desvíos',
    onEnter: () => { loadKpis(); loadCumplimiento() }
  },
  'view-formularios': {
    title: 'Formularios Digitales',
    subtitle: 'Generá links de verificación para supervisores vinculados al Plan de Mantenimiento',
    onEnter: () => loadFormularios()
  },
  'view-repositorio': {
    title: 'Repositorio de Verificaciones',
    subtitle: 'Historial de inspecciones con evidencia para auditoría',
    onEnter: () => loadRepositorio()
  },
  'view-detalle-cumpl': {
    title: 'Detalle de Cumplimiento',
    subtitle: 'Programado vs. realizado por tipo de equipo, mes a mes',
    onEnter: () => loadDetalleCumpl()
  },
  'view-desvios': {
    title: 'Desvíos Pendientes',
    subtitle: 'Bandeja de gestión y cierre de desvíos abiertos',
    onEnter: () => { loadDesviosPendientes(); initMesesSelect('hist-mes-desde','hist-mes-hasta'); loadHistorialDesvios() }
  },
  'view-indisposiciones': {
    title: 'Indisposición de Vías',
    subtitle: 'Apertura y cierre en tiempo real · Registro genérico digital PAU/05-A11.2 Rev 00',
    onEnter: () => { initMesesSelect('indisp-mes-desde','indisp-mes-hasta'); loadIndisposiciones() }
  },
  'view-usuarios': {
    title: 'Gestión de Usuarios',
    subtitle: 'Alta, baja y modificación de usuarios del sistema',
    onEnter: () => loadUsuarios()
  }
}

navItems.forEach(item => {
  item.addEventListener('click', e => {
    const targetId = item.getAttribute('data-target')
    e.preventDefault()
    navItems.forEach(n => n.classList.remove('active'))
    item.classList.add('active')
    viewSections.forEach(v => { v.classList.remove('active'); v.style.display = 'none' })
    const target = document.getElementById(targetId)
    if (!target) return
    target.style.display = 'block'
    setTimeout(() => target.classList.add('active'), 10)
    const meta = viewMeta[targetId]
    if (meta) { pageTitle.textContent = meta.title; pageSubtitle.textContent = meta.subtitle; meta.onEnter?.() }
    cerrarSidebar()
  })
})

// ─── KPIs ─────────────────────────────────────────────────────────────────────
// Helper: inicializa dos selects de mes (desde/hasta) para el año actual
function initMesesSelect(desdeId, hastaId) {
  const MESES_SHORT = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic']
  const anio = new Date().getFullYear()
  const mesActual = new Date().getMonth()
  const fromSel = document.getElementById(desdeId)
  const toSel   = document.getElementById(hastaId)
  if (!fromSel || !toSel) return
  // Solo inicializar si están vacíos
  if (fromSel.options.length) return
  for (let m = 0; m < 12; m++) {
    const val = `${anio}-${String(m + 1).padStart(2, '0')}`
    const lbl = `${MESES_SHORT[m]} ${anio}`
    fromSel.innerHTML += `<option value="${val}"${m === 0 ? ' selected' : ''}>${lbl}</option>`
    toSel.innerHTML   += `<option value="${val}"${m === mesActual ? ' selected' : ''}>${lbl}</option>`
  }
}

async function loadKpis(estacion = '', desde = '', hasta = '') {
  try {
    const params = new URLSearchParams()
    if (estacion) params.append('estacion', estacion)
    if (desde)    params.append('desde',    desde)
    if (hasta)    params.append('hasta',    hasta)
    const d = await apiFetch('/inspecciones/kpis?' + params)
    if (!d) return

    setText('kpi-resumen-total',        d.totalMes)
    setText('kpi-total',                d.totalMes)
    setText('kpi-pendientes',           d.pendientes)
    setText('kpi-cerrados',             d.cerradosMes)
    setText('kpi-desvios-abiertos',     d.pendientes)
    setText('kpi-desvios-cerrados-mes', d.cerradosMes)

    if (d.disponibilidad !== null && d.itemsTotal > 0) {
      setText('kpi-disponibilidad',     d.disponibilidad + '%')
      let subDisp = `${d.itemsConformes} conformes de ${d.itemsTotal} verificados`
      if (d.desviosPreviosPendientes > 0)
        subDisp += ` · ${d.desviosPreviosPendientes} desvío${d.desviosPreviosPendientes > 1 ? 's' : ''} sin cerrar (${d.semanasHeredadas} semanas acumuladas)`
      setText('kpi-disponibilidad-sub', subDisp)
      colorearTrend('kpi-disponibilidad', d.disponibilidad, 95)
    } else {
      setText('kpi-disponibilidad',     '—')
      setText('kpi-disponibilidad-sub', 'Sin verificaciones en el período')
      const el = document.getElementById('kpi-disponibilidad')
      if (el) el.style.color = 'var(--text-secondary)'
    }

    if (d.eficaciaDesvios !== null && d.desviosDetectadosMes > 0) {
      setText('kpi-eficacia',     d.eficaciaDesvios + '%')
      setText('kpi-eficacia-sub', `${d.cerradosMes} cerrados de ${d.desviosDetectadosMes} detectados`)
      colorearTrend('kpi-eficacia', d.eficaciaDesvios, 75)
    } else {
      setText('kpi-eficacia',     '—')
      setText('kpi-eficacia-sub', 'Sin desvíos en el período')
      const el = document.getElementById('kpi-eficacia')
      if (el) el.style.color = 'var(--text-secondary)'
    }

    const sub = document.getElementById('kpi-resumen-total-sub')
    if (sub) sub.textContent = d.conFallasMes > 0 ? `${d.conFallasMes} con fallas detectadas` : 'Sin fallas este mes ✓'

    // badge de desvíos pendientes en el nav
    const badge = document.getElementById('badge-pendientes')
    if (badge) { badge.textContent = d.pendientes; badge.style.display = d.pendientes > 0 ? 'inline-flex' : 'none' }
  } catch (_) {}
}

// Calcula el cumplimiento PMP para el rango seleccionado y actualiza el gauge.
// Usa el mismo endpoint que el Detalle de Cumplimiento para garantizar consistencia.
async function loadGaugePMP(estacion = '', desde = '', hasta = '') {
  const anio = desde ? Number(desde.split('-')[0]) : new Date().getFullYear()
  try {
    const params = new URLSearchParams({ anio })
    if (estacion) params.append('estacion', estacion)
    // Usamos /cumplimiento/detalle — mismo cálculo que la vista Detalle Cumplimiento
    const { resultado } = await apiFetch('/plan/cumplimiento/detalle?' + params)
    if (!resultado?.length) { updateGauge(null); return }

    const desdeIdx = desde ? Number(desde.split('-')[1]) - 1 : 0
    const hastaIdx = hasta ? Number(hasta.split('-')[1]) - 1 : new Date().getMonth()

    let totalPlan = 0, totalEjec = 0
    for (const r of resultado) {
      if (r.mesIdx >= desdeIdx && r.mesIdx <= hastaIdx) {
        totalPlan += r.planificado || 0
        totalEjec += r.ejecutado   || 0
      }
    }
    updateGauge(totalPlan > 0 ? Math.round((totalEjec / totalPlan) * 100) : null)
  } catch (_) { updateGauge(null) }
}

// Coordinador del Resumen: aplica todos los filtros en paralelo
async function loadResumen() {
  initMesesSelect('resumen-mes-desde', 'resumen-mes-hasta')
  const estacion = document.getElementById('resumen-estacion')?.value || ''
  const desde    = document.getElementById('resumen-mes-desde')?.value || ''
  const hasta    = document.getElementById('resumen-mes-hasta')?.value || ''

  // Etiqueta del período
  const MESES_SHORT = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic']
  const label = document.getElementById('resumen-rango-label')
  if (label && desde && hasta) {
    const dm = Number(desde.split('-')[1]) - 1
    const hm = Number(hasta.split('-')[1]) - 1
    label.textContent = dm === hm ? MESES_SHORT[dm] : `${MESES_SHORT[dm]} → ${MESES_SHORT[hm]}`
  }

  await Promise.all([
    loadKpis(estacion, desde, hasta),
    loadGaugePMP(estacion, desde, hasta)
  ])
  loadBarPMP()
}

function abrirModalEditarDesvio(d) {
  document.getElementById('ed-desvio-id').value              = d._id
  document.getElementById('ed-codigo').value                 = d.codigoEquipo || ''
  document.getElementById('ed-descripcion-equipo').value     = d.descripcionEquipo || ''
  document.getElementById('ed-observacion-falla').value      = d.observacionFalla || ''
  document.getElementById('ed-descripcion-desvio').value     = d.descripcionDesvio || ''
  document.getElementById('ed-accion').value                 = d.accionImplementar || ''
  document.getElementById('ed-fecha-estimada').value         = toLocalISODate(d.fechaEstimadaEjecucion)
  document.getElementById('modal-editar-desvio').style.display = 'flex'
}

function cerrarModalEditarDesvio() {
  document.getElementById('modal-editar-desvio').style.display = 'none'
}

async function guardarEdicionDesvio() {
  const id = document.getElementById('ed-desvio-id').value
  const body = {
    codigoEquipo:           document.getElementById('ed-codigo').value.trim(),
    descripcionEquipo:      document.getElementById('ed-descripcion-equipo').value.trim(),
    observacionFalla:       document.getElementById('ed-observacion-falla').value.trim(),
    descripcionDesvio:      document.getElementById('ed-descripcion-desvio').value.trim(),
    accionImplementar:      document.getElementById('ed-accion').value.trim(),
    fechaEstimadaEjecucion: document.getElementById('ed-fecha-estimada').value
  }
  if (!body.descripcionDesvio || !body.accionImplementar || !body.fechaEstimadaEjecucion) {
    return alert('Completá los campos obligatorios.')
  }
  const btn = document.querySelector('#modal-editar-desvio .btn-primary')
  try {
    if (btn) { btn.disabled = true; btn.textContent = 'Guardando...' }
    await apiFetch(`/desvios/${id}`, { method: 'PUT', body: JSON.stringify(body) })
    cerrarModalEditarDesvio()
    loadHistorialDesvios()
    loadDesviosPendientes()
  } catch (err) {
    alert('Error: ' + err.message)
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Guardar cambios' }
  }
}

async function eliminarDesvio(id) {
  if (!confirm('¿Eliminar este desvío? Se quitará de la base de datos y no se puede deshacer.')) return
  try {
    await apiFetch(`/desvios/${id}`, { method: 'DELETE' })
    loadHistorialDesvios()
    loadDesviosPendientes()
    loadKpis()
  } catch (err) {
    alert('Error al eliminar: ' + err.message)
  }
}

// Historial de desvíos con filtros
async function loadHistorialDesvios() {
  const lista = document.getElementById('historial-desvios-lista')
  if (!lista) return
  lista.innerHTML = '<p class="empty-state">Cargando...</p>'

  const estacion = document.getElementById('hist-estacion')?.value || ''
  const estado   = document.getElementById('hist-estado')?.value   || ''
  const desde    = document.getElementById('hist-mes-desde')?.value || ''
  const hasta    = document.getElementById('hist-mes-hasta')?.value || ''

  const params = new URLSearchParams()
  if (estado)   params.append('estado',   estado)
  if (estacion) params.append('estacion', estacion)
  if (desde)    params.append('desde',    desde)
  if (hasta)    params.append('hasta',    hasta)

  try {
    const desvios = await apiFetch('/desvios?' + params)
    if (!desvios?.length) {
      lista.innerHTML = '<div class="empty-state-card"><span style="font-size:2rem">✓</span><p>No hay desvíos con los filtros seleccionados.</p></div>'
      return
    }
    lista.innerHTML = `<div style="overflow-x:auto"><table class="tabla-plan" style="width:100%">
      <thead><tr>
        <th>Fecha</th><th>Estación</th><th>Equipo</th>
        <th>Desvío detectado</th><th>Acción implementar</th>
        <th style="text-align:center">Estado</th><th>Cierre / Eficacia</th>
        ${usuarioActual?.rol === 'admin' ? '<th></th>' : ''}
      </tr></thead>
      <tbody>${desvios.map(d => {
        const fecha  = formatDate(d.idInspeccionOrigen?.fecha || d.createdAt)
        const est    = d.idInspeccionOrigen?.estacion || '—'
        const equipo = [d.codigoEquipo, d.descripcionEquipo].filter(Boolean).join(' · ')
        const badge  = d.estado === 'Cerrado'
          ? `<span style="background:#DCFCE7;color:#16A34A;padding:2px 8px;border-radius:10px;font-size:11px;font-weight:600">Cerrado</span>`
          : `<span style="background:#FEF3C7;color:#D97706;padding:2px 8px;border-radius:10px;font-size:11px;font-weight:600">Pendiente</span>`
        const cierre = d.fechaRealCierre
          ? formatDate(d.fechaRealCierre) + (d.eficacia ? ` — ${d.eficacia}` : '')
          : '—'
        const adminBtns = usuarioActual?.rol === 'admin'
          ? `<button class="btn-icon-sm" style="color:var(--primary-color)" onclick='abrirModalEditarDesvio(${JSON.stringify(d)})' title="Editar desvío">✏</button>
             <button class="btn-icon-sm" style="color:var(--danger-color)" onclick="eliminarDesvio('${d._id}')" title="Eliminar desvío">✕</button>`
          : ''
        return `<tr>
          <td style="white-space:nowrap;font-size:12px">${fecha}</td>
          <td style="font-size:12px">${est}</td>
          <td style="font-size:12px;font-weight:500">${escHtml(equipo)}</td>
          <td style="font-size:12px;color:var(--danger-color)">${escHtml(d.observacionFalla || d.descripcionDesvio || '—')}</td>
          <td style="font-size:12px">${escHtml(d.accionImplementar || '—')}</td>
          <td style="text-align:center">${badge}</td>
          <td style="font-size:12px;white-space:nowrap">${cierre}</td>
          <td style="text-align:center;white-space:nowrap">${adminBtns}</td>
        </tr>`
      }).join('')}</tbody>
    </table></div>`
  } catch (err) {
    lista.innerHTML = `<p class="empty-state" style="color:var(--danger-color)">Error: ${err.message}</p>`
  }
}

function setText(id, val) {
  const el = document.getElementById(id)
  if (el) el.textContent = (val !== null && val !== undefined) ? val : '—'
}

function colorearTrend(kpiId, valor, umbral) {
  const card = document.getElementById(kpiId)?.closest('.kpi-card')
  if (!card) return
  const trend = card.querySelector('.trend')
  if (!trend) return
  trend.className = 'trend ' + (valor >= umbral ? 'positive' : valor >= umbral * 0.7 ? 'neutral' : 'negative')
}

// ─── Charts ───────────────────────────────────────────────────────────────────
let gaugeChart
let barChart

function inicializarCharts() {
  if (gaugeChart) return
  Chart.defaults.font.family = "'Inter', sans-serif"
  Chart.defaults.color = '#A3AED0'

  const gaugeCtx = document.getElementById('gaugeChart')?.getContext('2d')
  if (!gaugeCtx) return

  gaugeChart = new Chart(gaugeCtx, {
    type: 'doughnut',
    data: {
      labels: ['Conforme', 'Con fallas'],
      datasets: [{ data: [0, 100], backgroundColor: ['#4318FF', '#F4F7FE'], borderWidth: 0, borderRadius: [20, 0], cutout: '80%' }]
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      rotation: 270, circumference: 180,
      plugins: { legend: { display: false }, tooltip: { enabled: false } }
    }
  })

  const barCtx = document.getElementById('barChart')?.getContext('2d')
  if (!barCtx) return

  barChart = new Chart(barCtx, {
    type: 'bar',
    data: {
      labels: MESES_LABEL,
      datasets: [
        { label: 'Planificado', data: Array(12).fill(0), backgroundColor: 'rgba(67,24,255,0.18)', borderColor: '#4318FF', borderWidth: 2, borderRadius: 6, barPercentage: 0.55, categoryPercentage: 0.8 },
        { label: 'Ejecutado',   data: Array(12).fill(0), backgroundColor: '#4318FF', borderRadius: 6, barPercentage: 0.55, categoryPercentage: 0.8 }
      ]
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: {
        legend: { position: 'top', align: 'end' },
        tooltip: { backgroundColor: '#1B2559', cornerRadius: 8, callbacks: {
          label: ctx => ` ${ctx.dataset.label}: ${ctx.parsed.y}`
        }}
      },
      scales: {
        y: { beginAtZero: true, border: { display: false }, ticks: { precision: 0 } },
        x: { border: { display: false }, grid: { display: false } }
      }
    }
  })

  loadBarPMP()
}

async function loadBarPMP() {
  if (!barChart) return
  try {
    const anio     = new Date().getFullYear()
    const estacion = document.getElementById('resumen-estacion')?.value || ''
    const params   = new URLSearchParams({ anio })
    if (estacion) params.append('estacion', estacion)
    // Mismo endpoint que el gauge para consistencia
    const { resultado } = await apiFetch('/plan/cumplimiento/detalle?' + params)
    if (!resultado) return

    barChart.data.datasets[0].data = resultado.map(r => r.planificado || 0)
    barChart.data.datasets[1].data = resultado.map(r => r.ejecutado  || 0)
    barChart.update()

    const label = document.getElementById('bar-pmp-label')
    if (label) label.textContent = `${anio}${estacion ? ' · ' + estacion : ''}`
  } catch { /* silencioso si no hay plan */ }
}

function updateGauge(pct) {
  if (!gaugeChart || pct === null) return
  gaugeChart.data.datasets[0].data = [pct, 100 - pct]
  gaugeChart.update()
  const el = document.getElementById('gauge-pct')
  if (el) el.textContent = pct + '%'
}

// ─── Proveedor Externo show/hide ──────────────────────────────────────────────
document.getElementById('tipo-verificacion')?.addEventListener('change', function () {
  const grupo = document.getElementById('grupo-proveedor')
  if (grupo) grupo.style.display = this.value === 'Proveedor Externo' ? 'block' : 'none'
})

// ─── File input visual ────────────────────────────────────────────────────────
const fileInput      = document.getElementById('archivo')
const fileVisualText = document.getElementById('file-visual-text')
let currentFiles = []  // array de File

if (fileInput) {
  fileInput.addEventListener('change', e => {
    currentFiles = Array.from(e.target.files)
    currentFile  = currentFiles[0] || null
    if (currentFiles.length === 1) {
      fileVisualText.textContent = currentFiles[0].name
      fileVisualText.style.color = 'var(--success-color)'
    } else if (currentFiles.length > 1) {
      fileVisualText.textContent = currentFiles.length + ' imágenes seleccionadas'
      fileVisualText.style.color = 'var(--success-color)'
    } else {
      resetFileVisual()
    }
  })
}
function resetFileVisual() {
  currentFiles = []
  currentFile  = null
  if (fileVisualText) { fileVisualText.textContent = 'Subir PDF o imágenes del Registro Genérico'; fileVisualText.style.color = 'var(--primary-color)' }
}

// ─── PASO 1: Análisis con IA ──────────────────────────────────────────────────
document.getElementById('analizar-form')?.addEventListener('submit', async e => {
  e.preventDefault()
  if (!currentFiles.length) { showNotification('Seleccioná al menos un archivo PDF o imagen.', 'error'); return }
  // Estación requerida si la IA no la detecta (la pedimos antes de enviar)
  const estacionSelect = document.getElementById('estacion-manual')
  if (!estacionSelect.value) {
    showNotification('Seleccioná la estación antes de analizar para que el resultado se vincule al plan.', 'warning')
    estacionSelect.focus()
    return
  }
  setBtnLoading(true)
  const fd = new FormData()
  currentFiles.forEach(f => fd.append('archivos', f))
  try {
    const { analisis, desviosCierrePosible: desvios } = await apiFormFetch('/inspecciones/analizar', fd)
    // Si la IA no detectó estación, usamos la seleccionada manualmente
    if (!analisis.estacion) analisis.estacion = estacionSelect.value
    analisisActual       = analisis
    desviosCierrePosible = desvios || []
    desviosSeleccionados = new Set()
    mostrarResultados()
  } catch (err) {
    showNotification('Error en análisis: ' + err.message, 'error')
  } finally {
    setBtnLoading(false)
  }
})

function setBtnLoading(loading) {
  const btn  = document.getElementById('btn-analizar')
  const text = document.getElementById('btn-analizar-text')
  const icon = document.getElementById('btn-analizar-icon')
  if (!btn) return
  btn.disabled     = loading
  text.textContent = loading ? 'Analizando...' : 'Analizar con IA'
  icon.innerHTML   = loading
    ? '<div class="spinner"></div>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>'
}

// ─── PASO 2: Mostrar resultados del análisis ──────────────────────────────────
function mostrarResultados() {
  const equipos   = analisisActual?.equipos || []
  const fallas    = equipos.filter(e => e.estado === 'falla')
  const correctos = equipos.filter(e => e.estado === 'correcto')

  const meta = []
  if (analisisActual.estacion) meta.push(`📍 ${analisisActual.estacion}`)
  if (analisisActual.fecha)    meta.push(`📅 ${formatDate(analisisActual.fecha)}`)
  if (analisisActual.operador) meta.push(`👤 ${analisisActual.operador}`)
  document.getElementById('resultado-meta').innerHTML = meta.length
    ? `<span class="meta-chips">${meta.map(m => `<span class="meta-chip">${m}</span>`).join('')}</span>` : ''

  const badge = document.getElementById('resultado-badge')
  if (fallas.length === 0) {
    badge.className   = 'resultado-badge badge-ok'
    badge.textContent = `✓ ${correctos.length} ítems conformes`
  } else {
    badge.className   = 'resultado-badge badge-falla'
    badge.textContent = `⚠ ${fallas.length} falla${fallas.length > 1 ? 's' : ''} detectada${fallas.length > 1 ? 's' : ''}`
  }

  document.getElementById('equipos-resultado').innerHTML = equipos.length
    ? equipos.map(eq => renderEquipoCard(eq)).join('')
    : '<p class="empty-state">No se detectaron equipos. Verificá que la imagen sea legible.</p>'

  const panelAuto = document.getElementById('panel-autoclose')
  if (desviosCierrePosible.length > 0) {
    panelAuto.style.display = 'block'
    document.getElementById('autoclose-lista').innerHTML = desviosCierrePosible.map(d => `
      <label class="autoclose-item">
        <input type="checkbox" class="autoclose-check" data-id="${d._id}" onchange="toggleAutoclose('${d._id}', this.checked)">
        <div>
          <span class="equipo-badge badge-ok-small">${d.codigoEquipo}</span>
          <strong>${d.descripcionEquipo || ''}</strong>
          <span class="autoclose-falla">Falla previa: ${d.observacionFalla || d.descripcionDesvio || '—'}</span>
        </div>
      </label>`).join('')
  } else {
    panelAuto.style.display = 'none'
  }

  desviosExtras = 0
  const panelDesvios = document.getElementById('panel-desvios-nuevos')
  panelDesvios.style.display = 'block'
  const alertaFallas = document.getElementById('alerta-fallas-ia')
  if (alertaFallas) alertaFallas.style.display = fallas.length > 0 ? 'flex' : 'none'
  document.getElementById('desvios-nuevos-container').innerHTML = fallas.map((eq, i) => renderDesvioForm(eq, i)).join('')
  document.querySelectorAll('.desvio-field').forEach(el => el.addEventListener('input', checkConfirmarEnabled))
  const btnAgregar = document.getElementById('btn-agregar-desvio-extra')
  if (btnAgregar) btnAgregar.style.display = 'inline-flex'

  document.getElementById('panel-upload').style.display     = 'none'
  document.getElementById('panel-resultados').style.display = 'block'
  checkConfirmarEnabled()
}

function renderEquipoCard(eq) {
  const ok = eq.estado === 'correcto'
  return `<div class="equipo-card ${ok ? 'equipo-ok' : 'equipo-falla'}">
    <div class="equipo-card-header">
      <span class="equipo-codigo">${eq.codigo || '—'}</span>
      <span class="equipo-estado-badge ${ok ? 'badge-correcto' : 'badge-falla-sm'}">${ok ? '✓ Correcto' : '✗ Falla'}</span>
    </div>
    <p class="equipo-desc">${eq.descripcion || ''}</p>
    ${eq.observacion ? `<p class="equipo-obs">⚠ ${eq.observacion}</p>` : ''}
  </div>`
}

function renderDesvioForm(eq, i) {
  return `<div class="desvio-form-card">
    <div class="desvio-form-title">
      <span class="equipo-codigo">${eq.codigo}</span>
      <span>${eq.descripcion || ''}</span>
      ${eq.observacion ? `<span class="equipo-obs-small">IA: "${eq.observacion}"</span>` : ''}
    </div>
    <div class="form-row">
      <div class="form-group">
        <label>Descripción del desvío *</label>
        <textarea class="desvio-field" id="desvio-desc-${i}" rows="2" required placeholder="Describí el problema..."
          data-codigo="${eq.codigo}" data-desc="${eq.descripcion || ''}" data-obs="${eq.observacion || ''}"></textarea>
      </div>
    </div>
    <div class="form-row">
      <div class="form-group">
        <label>Acción a implementar *</label>
        <input class="desvio-field" id="desvio-accion-${i}" type="text" required placeholder="Acción correctiva">
      </div>
      <div class="form-group">
        <label>Fecha estimada de ejecución *</label>
        <input class="desvio-field" id="desvio-fecha-${i}" type="date" required>
      </div>
    </div>
  </div>`
}

let desviosExtras = 0

function agregarDesvioExtra() {
  desviosExtras++
  const i = `x${desviosExtras}`
  const container = document.getElementById('desvios-nuevos-container')
  const div = document.createElement('div')
  div.id = `desvio-extra-${i}`
  div.innerHTML = renderDesvioFormExtra(i)
  container.appendChild(div)
  div.querySelectorAll('.desvio-field').forEach(el => el.addEventListener('input', checkConfirmarEnabled))
}

function renderDesvioFormExtra(i) {
  return `<div class="desvio-form-card" style="border-left:3px solid var(--warning-color)">
    <div class="desvio-form-title" style="justify-content:space-between">
      <span>⚠ Desvío adicional</span>
      <button type="button" onclick="document.getElementById('desvio-extra-${i}').remove(); desviosExtras--; checkConfirmarEnabled()"
        style="background:none;border:none;cursor:pointer;color:var(--danger-color);font-size:18px">✕</button>
    </div>
    <div class="form-row">
      <div class="form-group">
        <label>Código del equipo</label>
        <input class="desvio-field" id="desvio-codigo-${i}" type="text" placeholder="Ej: CC 03">
      </div>
      <div class="form-group">
        <label>Descripción del equipo</label>
        <input class="desvio-field" id="desvio-equipo-${i}" type="text" placeholder="Ej: Cabina de Cobro 3">
      </div>
    </div>
    <div class="form-row">
      <div class="form-group">
        <label>Descripción del desvío *</label>
        <textarea class="desvio-field" id="desvio-desc-${i}" rows="2" required placeholder="Describí el problema..."></textarea>
      </div>
    </div>
    <div class="form-row">
      <div class="form-group">
        <label>Acción a implementar *</label>
        <input class="desvio-field" id="desvio-accion-${i}" type="text" required placeholder="Acción correctiva">
      </div>
      <div class="form-group">
        <label>Fecha estimada *</label>
        <input class="desvio-field" id="desvio-fecha-${i}" type="date" required>
      </div>
    </div>
  </div>`
}

function checkConfirmarEnabled() {
  const fallas = (analisisActual?.equipos || []).filter(e => e.estado === 'falla')
  const okFallas = fallas.every((_, i) => {
    const desc   = document.getElementById(`desvio-desc-${i}`)?.value?.trim()
    const accion = document.getElementById(`desvio-accion-${i}`)?.value?.trim()
    const fecha  = document.getElementById(`desvio-fecha-${i}`)?.value
    return desc && accion && fecha
  })
  // Validar extras (desc y accion requeridos)
  const okExtras = Array.from({ length: desviosExtras }, (_, k) => {
    const i = `x${k + 1}`
    if (!document.getElementById(`desvio-extra-${i}`)) return true // fue eliminado
    const desc   = document.getElementById(`desvio-desc-${i}`)?.value?.trim()
    const accion = document.getElementById(`desvio-accion-${i}`)?.value?.trim()
    const fecha  = document.getElementById(`desvio-fecha-${i}`)?.value
    return desc && accion && fecha
  }).every(Boolean)
  const btn = document.getElementById('btn-confirmar-guardar')
  if (btn) btn.disabled = !(okFallas && okExtras)
}

function toggleAutoclose(id, checked) {
  if (checked) desviosSeleccionados.add(id)
  else         desviosSeleccionados.delete(id)
}

// ─── PASO 3: Guardar inspección ───────────────────────────────────────────────
document.getElementById('btn-confirmar-guardar')?.addEventListener('click', async () => {
  const fallas        = (analisisActual?.equipos || []).filter(e => e.estado === 'falla')
  const desviosNuevos = fallas.map((eq, i) => ({
    codigoEquipo:           eq.codigo,
    descripcionEquipo:      eq.descripcion || '',
    observacionFalla:       eq.observacion  || '',
    descripcionDesvio:      document.getElementById(`desvio-desc-${i}`).value,
    accionImplementar:      document.getElementById(`desvio-accion-${i}`).value,
    fechaEstimadaEjecucion: document.getElementById(`desvio-fecha-${i}`).value
  }))
  // Agregar desvíos manuales extra
  for (let k = 1; k <= desviosExtras; k++) {
    const i = `x${k}`
    if (!document.getElementById(`desvio-extra-${i}`)) continue
    const desc   = document.getElementById(`desvio-desc-${i}`)?.value?.trim()
    const accion = document.getElementById(`desvio-accion-${i}`)?.value?.trim()
    const fecha  = document.getElementById(`desvio-fecha-${i}`)?.value
    if (desc && accion && fecha) {
      desviosNuevos.push({
        codigoEquipo:           document.getElementById(`desvio-codigo-${i}`)?.value?.trim() || '',
        descripcionEquipo:      document.getElementById(`desvio-equipo-${i}`)?.value?.trim() || '',
        observacionFalla:       '',
        descripcionDesvio:      desc,
        accionImplementar:      accion,
        fechaEstimadaEjecucion: fecha
      })
    }
  }

  const tipoVerif = document.getElementById('tipo-verificacion')?.value || 'Personal AUBASA'
  const nomProv   = document.getElementById('nombre-proveedor')?.value  || ''

  const fd = new FormData()
  currentFiles.forEach(f => fd.append('archivos', f))
  fd.append('datos', JSON.stringify({
    analisis:         analisisActual,
    estacion:         document.getElementById('estacion-manual').value,
    planItemId:       document.getElementById('ia-item-plan')?.value || null,
    tipoVerificacion: tipoVerif,
    proveedorExterno: tipoVerif === 'Proveedor Externo' ? nomProv : null,
    desviosNuevos,
    desviosCerrar:    [...desviosSeleccionados]
  }))

  const btn = document.getElementById('btn-confirmar-guardar')
  btn.disabled = true; btn.textContent = 'Guardando...'

  try {
    const result = await apiFormFetch('/inspecciones', fd)
    const msgs = ['Inspección guardada correctamente.']
    if (result?.desviosCreados?.length)  msgs.push(`${result.desviosCreados.length} desvío(s) registrado(s).`)
    if (result?.desviosCerrados?.length) msgs.push(`${result.desviosCerrados.length} desvío(s) cerrado(s) automáticamente.`)
    showNotification(msgs.join(' '), 'success')
    resetFlujoAnalisis()
    loadKpis()
  } catch (err) {
    showNotification('Error al guardar: ' + err.message, 'error')
    btn.disabled = false; btn.textContent = 'Confirmar y Guardar'
  }
})

document.getElementById('btn-cancelar-analisis')?.addEventListener('click', resetFlujoAnalisis)

function resetFlujoAnalisis() {
  currentFile = null; analisisActual = null; desviosCierrePosible = []; desviosSeleccionados = new Set()
  document.getElementById('analizar-form')?.reset()
  document.getElementById('tipo-verificacion').value = 'Personal AUBASA'
  document.getElementById('grupo-proveedor').style.display = 'none'
  const iaSel = document.getElementById('ia-item-plan')
  if (iaSel) iaSel.innerHTML = '<option value="">— Primero elegí la estación —</option>'
  resetFileVisual()
  document.getElementById('panel-upload').style.display     = 'block'
  document.getElementById('panel-resultados').style.display = 'none'
  const btn = document.getElementById('btn-confirmar-guardar')
  if (btn) { btn.disabled = true; btn.textContent = 'Confirmar y Guardar' }
}

// ─── Desvíos Pendientes ───────────────────────────────────────────────────────
let desviosPendientesCache = {}

async function loadDesviosPendientes() {
  const lista = document.getElementById('desvios-lista')
  if (!lista) return
  lista.innerHTML = '<p class="empty-state">Cargando...</p>'
  const estacion = document.getElementById('pend-estacion')?.value || ''
  const params   = new URLSearchParams()
  if (estacion) params.append('estacion', estacion)
  try {
    const desvios = await apiFetch('/desvios/pendientes' + (params.toString() ? '?' + params : ''))
    if (!desvios) return
    desviosPendientesCache = {}
    desvios.forEach(d => { desviosPendientesCache[d._id] = d })
    setText('kpi-desvios-abiertos', desvios.length)
    const badge = document.getElementById('badge-pendientes')
    const esVistaCompleta = !estacion || (usuarioActual?.rol !== 'admin' && (usuarioActual?.estaciones || []).length === 1)
    if (badge && esVistaCompleta) { badge.textContent = desvios.length; badge.style.display = desvios.length > 0 ? 'inline-flex' : 'none' }
    if (!desvios.length) {
      lista.innerHTML = `<div class="empty-state-card"><span style="font-size:2rem">✓</span><p>No hay desvíos pendientes.</p></div>`
      return
    }
    const sinCompletar = desvios.filter(d => d.requiereCompletar).length
    const banner = sinCompletar > 0
      ? `<div style="background:#FFFBEB;border:1px solid #F59E0B;border-radius:12px;padding:12px 16px;margin-bottom:14px;color:#92400E;font-size:13.5px;display:flex;align-items:center;gap:10px">
           <span style="font-size:18px">⚠</span>
           <div><strong>${sinCompletar} desvío${sinCompletar > 1 ? 's' : ''} proveniente${sinCompletar > 1 ? 's' : ''} de formularios digitales</strong> ${sinCompletar > 1 ? 'requieren' : 'requiere'} que el Jefe de Estación complete la descripción, acción a implementar y fecha estimada.</div>
         </div>`
      : ''

    lista.innerHTML = banner + desvios.map(d => {
      const reqComp = Boolean(d.requiereCompletar)
      return `
      <div class="desvio-card" style="${reqComp ? 'border:2px solid #F59E0B;background:#FFFDF5' : ''}">
        <div class="desvio-card-header">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            <span class="equipo-codigo">${escHtml(d.codigoEquipo)}</span>
            <strong>${escHtml(d.descripcionEquipo || '')}</strong>
            ${d.origenFormulario ? '<span style="background:#EEF2FF;color:#4318FF;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600">Formulario digital</span>' : ''}
          </div>
          ${reqComp
            ? '<span style="background:#FEF3C7;color:#B45309;padding:3px 10px;border-radius:999px;font-size:11px;font-weight:700">⚠ COMPLETAR GESTIÓN</span>'
            : '<span class="badge-pendiente">PENDIENTE</span>'}
        </div>
        <div class="desvio-card-body">
          <div class="desvio-dato"><span>Falla detectada</span><p>${escHtml(d.observacionFalla || '—')}</p></div>
          <div class="desvio-dato"><span>Desvío</span><p>${d.descripcionDesvio ? escHtml(d.descripcionDesvio) : '<em style="color:#B45309">Pendiente de completar</em>'}</p></div>
          <div class="desvio-dato"><span>Acción planificada</span><p>${d.accionImplementar ? escHtml(d.accionImplementar) : '<em style="color:#B45309">Pendiente de completar</em>'}</p></div>
          <div class="desvio-dato"><span>Fecha estimada</span><p>${d.fechaEstimadaEjecucion ? formatDate(d.fechaEstimadaEjecucion) : '<em style="color:#B45309">Sin definir</em>'}</p></div>
          <div class="desvio-dato"><span>Origen</span><p>${escHtml(d.idInspeccionOrigen?.estacion || '—')} · ${formatDate(d.idInspeccionOrigen?.fecha)}${d.reportadoPor ? ' · Reportó: ' + escHtml(d.reportadoPor) : ''}</p></div>
        </div>
        <div class="desvio-card-footer" style="display:flex;gap:8px;flex-wrap:wrap">
          ${reqComp
            ? `<button class="btn-primary btn-sm" style="background:#D97706" onclick="abrirModalCompletarDesvio('${d._id}')">✏ Completar Desvío</button>`
            : `<button class="btn-primary btn-sm" onclick="abrirModalCierre('${d._id}','${escHtml(d.codigoEquipo)}','${escHtml(d.descripcionEquipo)}','${escHtml(d.descripcionDesvio)}')">Registrar Cierre</button>`}
        </div>
      </div>`
    }).join('')
  } catch (err) {
    lista.innerHTML = `<p class="empty-state" style="color:var(--danger-color)">Error: ${err.message}</p>`
  }
}

function abrirModalCompletarDesvio(id) {
  const d = desviosPendientesCache[id]
  if (!d) return
  document.getElementById('cd-id').value = id
  document.getElementById('cd-info').innerHTML = `
    <div><strong>${escHtml(d.codigoEquipo)}</strong>${d.descripcionEquipo ? ' — ' + escHtml(d.descripcionEquipo) : ''}</div>
    <div style="margin-top:4px;color:#991B1B"><strong>Falla reportada:</strong> ${escHtml(d.observacionFalla || '—')}</div>
    <div style="margin-top:4px;color:var(--text-secondary)"><strong>Sector:</strong> ${escHtml(d.idInspeccionOrigen?.estacion || '—')} · <strong>Fecha:</strong> ${formatDate(d.idInspeccionOrigen?.fecha)}${d.reportadoPor ? ' · <strong>Reportó:</strong> ' + escHtml(d.reportadoPor) : ''}</div>`
  document.getElementById('cd-descripcion').value = d.descripcionDesvio || d.observacionFalla || ''
  document.getElementById('cd-accion').value      = d.accionImplementar || ''
  document.getElementById('cd-fecha').value       = d.fechaEstimadaEjecucion ? toLocalISODate(d.fechaEstimadaEjecucion) : ''
  document.getElementById('modal-completar-desvio').style.display = 'flex'
}

function cerrarModalCompletarDesvio() {
  document.getElementById('modal-completar-desvio').style.display = 'none'
}

document.getElementById('form-completar-desvio')?.addEventListener('submit', async e => {
  e.preventDefault()
  const id  = document.getElementById('cd-id').value
  const btn = document.getElementById('cd-btn-guardar')
  const body = {
    descripcionDesvio:      document.getElementById('cd-descripcion').value.trim(),
    accionImplementar:      document.getElementById('cd-accion').value.trim(),
    fechaEstimadaEjecucion: document.getElementById('cd-fecha').value
  }
  if (!body.descripcionDesvio || !body.accionImplementar || !body.fechaEstimadaEjecucion) {
    showNotification('Completá todos los campos obligatorios.', 'error')
    return
  }
  try {
    if (btn) { btn.disabled = true; btn.textContent = 'Guardando...' }
    await apiFetch(`/desvios/${id}/completar`, { method: 'PUT', body: JSON.stringify(body) })
    showNotification('Gestión del desvío completada.')
    cerrarModalCompletarDesvio()
    loadDesviosPendientes()
    loadHistorialDesvios()
  } catch (err) {
    showNotification('Error: ' + err.message, 'error')
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Guardar Gestión' }
  }
})

function abrirModalCierre(id, codigo, descripcionEquipo, descripcionDesvio) {
  desvioIdParaCerrar = id
  document.getElementById('modal-desvio-info').innerHTML = `
    <p><strong>${codigo}</strong>${descripcionEquipo ? ' — ' + descripcionEquipo : ''}</p>
    <p style="color:var(--text-secondary);margin-top:4px;font-size:13px">${descripcionDesvio}</p>`
  document.getElementById('fecha-cierre-real').value = new Date().toISOString().split('T')[0]
  document.getElementById('eficacia-select').value   = ''
  document.getElementById('modal-cerrar-desvio').style.display = 'flex'
}

document.getElementById('btn-cancelar-cierre')?.addEventListener('click', () => {
  document.getElementById('modal-cerrar-desvio').style.display = 'none'
})

document.getElementById('form-cerrar-desvio')?.addEventListener('submit', async e => {
  e.preventDefault()
  const eficacia = document.getElementById('eficacia-select').value
  if (!eficacia) { showNotification('Seleccioná la eficacia.', 'error'); return }
  try {
    await apiFetch(`/desvios/${desvioIdParaCerrar}/cerrar`, {
      method: 'PUT',
      body: JSON.stringify({ fechaRealCierre: document.getElementById('fecha-cierre-real').value, eficacia })
    })
    showNotification('Desvío cerrado exitosamente.')
    document.getElementById('modal-cerrar-desvio').style.display = 'none'
    loadDesviosPendientes(); loadHistorialDesvios(); loadKpis()
  } catch (err) { showNotification('Error: ' + err.message, 'error') }
})

// ─── Usuarios ─────────────────────────────────────────────────────────────────
let usuariosCache = {}

async function loadUsuarios() {
  const lista = document.getElementById('usuarios-lista')
  if (!lista) return
  lista.innerHTML = '<p class="empty-state">Cargando...</p>'
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15000)
    let usuarios
    try {
      usuarios = await apiFetch('/usuarios', { signal: controller.signal })
    } finally {
      clearTimeout(timer)
    }
    if (!usuarios) return
    if (!Array.isArray(usuarios) || !usuarios.length) {
      lista.innerHTML = '<p class="empty-state">No hay usuarios cargados.</p>'
      return
    }
    usuariosCache = {}
    usuarios.forEach(u => { usuariosCache[u._id] = u })
    const roles = { admin: 'Administrador', supervisor: 'Supervisor', supervisor_vias: 'Supervisor de Vías', operador: 'Operador' }
    lista.innerHTML = `
      <div style="overflow-x:auto">
      <table class="tabla-usuarios">
        <thead><tr><th>Nombre</th><th>Email</th><th>Rol</th><th>Sectores / Estaciones</th><th>Estado</th><th>Acciones</th></tr></thead>
        <tbody>${usuarios.map(u => {
          const estTxt = u.estaciones?.length
            ? u.estaciones.join(', ')
            : (u.rol === 'admin' ? 'Todas' : '<span style="color:var(--danger-color);font-weight:600">Sin sector asignado</span>')
          const esYo = usuarioActual && u._id === usuarioActual._id
          return `
          <tr class="${!u.activo ? 'usuario-inactivo' : ''}">
            <td><strong>${escHtml(u.nombre)}</strong></td>
            <td>${escHtml(u.email)}</td>
            <td><span class="rol-badge rol-${u.rol}">${roles[u.rol] || u.rol}</span></td>
            <td>${estTxt}</td>
            <td><span class="${u.activo ? 'badge-activo' : 'badge-inactivo'}">${u.activo ? 'Activo' : 'Inactivo'}</span></td>
            <td style="white-space:nowrap;display:flex;gap:6px">
              <button class="btn-secondary btn-sm" onclick="editarUsuarioPorId('${u._id}')">Editar</button>
              ${!esYo ? `<button class="btn-secondary btn-sm" style="color:var(--danger-color)" onclick="eliminarUsuario('${u._id}')">Eliminar</button>` : ''}
            </td>
          </tr>`
        }).join('')}
        </tbody>
      </table>
      </div>`
  } catch (err) {
    const msg = err.name === 'AbortError' ? 'El servidor tardó demasiado en responder.' : err.message
    lista.innerHTML = `<div class="empty-state" style="color:var(--danger-color)"><p>Error al cargar usuarios: ${escHtml(msg)}</p><button class="btn-secondary btn-sm" style="margin-top:8px" onclick="loadUsuarios()">↺ Reintentar</button></div>`
  }
}

function abrirModalUsuario() {
  usuarioEditandoId = null
  document.getElementById('modal-usuario-titulo').textContent = 'Nuevo Usuario'
  document.getElementById('form-usuario').reset()
  document.getElementById('usuario-id').value = ''
  document.getElementById('pass-hint').style.display = 'none'
  const actGrp = document.getElementById('u-activo-group')
  if (actGrp) actGrp.style.display = 'none'
  const actChk = document.getElementById('u-activo')
  if (actChk) actChk.checked = true
  document.querySelectorAll('#estaciones-check input').forEach(c => c.checked = false)
  document.getElementById('modal-usuario').style.display = 'flex'
}

function editarUsuarioPorId(id) {
  const u = usuariosCache[id]
  if (!u) return
  editarUsuario(u._id, u.nombre, u.email, u.rol, u.estaciones || [], u.activo)
}

function editarUsuario(id, nombre, email, rol, estaciones, activo) {
  usuarioEditandoId = id
  document.getElementById('modal-usuario-titulo').textContent = 'Editar Usuario'
  document.getElementById('usuario-id').value  = id
  document.getElementById('u-nombre').value    = nombre
  document.getElementById('u-email').value     = email
  document.getElementById('u-rol').value       = rol
  document.getElementById('u-password').value  = ''
  document.getElementById('pass-hint').style.display = 'inline'
  const actGrp = document.getElementById('u-activo-group')
  if (actGrp) actGrp.style.display = 'block'
  const actChk = document.getElementById('u-activo')
  if (actChk) actChk.checked = activo !== false
  const estArr = Array.isArray(estaciones) ? estaciones : []
  document.querySelectorAll('#estaciones-check input').forEach(c => { c.checked = estArr.includes(c.value) })
  document.getElementById('modal-usuario').style.display = 'flex'
}

async function eliminarUsuario(id) {
  const u = usuariosCache[id]
  const nombre = u?.nombre || 'este usuario'
  if (!confirm(`¿Eliminar definitivamente a "${nombre}"?`)) return
  try {
    await apiFetch(`/usuarios/${id}`, { method: 'DELETE' })
    showNotification('Usuario eliminado.')
    loadUsuarios()
  } catch (err) { showNotification('Error: ' + err.message, 'error') }
}

function cerrarModalUsuario() {
  document.getElementById('modal-usuario').style.display = 'none'
}

document.getElementById('form-usuario')?.addEventListener('submit', async e => {
  e.preventDefault()
  const rol = document.getElementById('u-rol').value
  const estaciones = Array.from(document.querySelectorAll('#estaciones-check input:checked')).map(c => c.value)
  if (rol !== 'admin' && estaciones.length === 0) {
    showNotification('Seleccioná al menos un sector / estación para este usuario.', 'error')
    return
  }
  const body = {
    nombre:     document.getElementById('u-nombre').value.trim(),
    email:      document.getElementById('u-email').value.trim(),
    rol,
    estaciones
  }
  if (usuarioEditandoId) {
    const actChk = document.getElementById('u-activo')
    if (actChk) body.activo = actChk.checked
  }
  const pass = document.getElementById('u-password').value
  if (pass) body.password = pass

  try {
    if (usuarioEditandoId) {
      await apiFetch(`/usuarios/${usuarioEditandoId}`, { method: 'PUT', body: JSON.stringify(body) })
      showNotification('Usuario actualizado.')
    } else {
      if (!pass) { showNotification('La contraseña es requerida para usuarios nuevos.', 'error'); return }
      await apiFetch('/usuarios', { method: 'POST', body: JSON.stringify(body) })
      showNotification('Usuario creado exitosamente.')
    }
    cerrarModalUsuario()
    loadUsuarios()
  } catch (err) { showNotification('Error: ' + err.message, 'error') }
})

// ─── Plan de Mantenimiento ────────────────────────────────────────────────────
const MESES_ES    = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre']
const MESES_LABEL = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic']
const RESP_LABEL  = {
  SUP:'Supervisor', MAA:'Mtto. AA', MAE:'Personal', MAN:'Personal Aubasa',
  MVI:'Personal', MED:'Personal', ELE:'Electricista', JES:'Jefe Estación', TG:'Tareas Generales', PEX:'Prov. Externo'
}
const PERIOD_LABEL = {
  diario:'Diario', semanal:'Semanal', quincenal:'Quincenal', mensual:'Mensual',
  trimestral:'Trimestral', semestral:'Semestral', anual:'Anual'
}
const PERIOD_COLOR = {
  diario:'#6366F1', semanal:'#0EA5E9', quincenal:'#10B981', mensual:'#F59E0B',
  trimestral:'#EF4444', semestral:'#8B5CF6', anual:'#64748B'
}

async function loadCumplimiento() {
  const contenedor = document.getElementById('tabla-plan-excel')
  if (!contenedor) return
  contenedor.innerHTML = '<p class="empty-state">Cargando...</p>'
  try {
    const anio     = document.getElementById('plan-anio')?.value     || new Date().getFullYear()
    const estacion = document.getElementById('plan-estacion')?.value || ''
    const params   = new URLSearchParams({ anio })
    if (estacion) params.append('estacion', estacion)

    const { resultado, items, mesActual } = await apiFetch('/plan/cumplimiento?' + params)

    if (mesActual?.porcentaje != null) updateGauge(mesActual.porcentaje)

    if (!items?.length) {
      contenedor.innerHTML = `<div class="empty-state-card">
        <span style="font-size:2rem">📋</span>
        <p>No hay equipos en el plan para ${anio}${estacion ? ' · ' + estacion : ''}.</p>
        ${usuarioActual?.rol === 'admin' ? '<p style="color:var(--primary-color);font-size:13px;margin-top:4px">Usá "+ Agregar Equipo" para cargar el plan.</p>' : ''}
      </div>`
      document.getElementById('panel-cumplimiento-mensual').style.display = 'none'
      return
    }

    // Cache de items por ID para el modal de edición
    window._planItemsCache = {}
    for (const item of items) window._planItemsCache[item._id] = item

    // Tarjetas por grupo de equipo
    let html = '<div class="plan-cards-grid">'
    for (const item of items) {
      const resp = item.responsable === 'PEX' && item.proveedorExterno
        ? item.proveedorExterno
        : (RESP_LABEL[item.responsable] || item.responsable)
      const pColor = PERIOD_COLOR[item.periodicidad] || '#64748B'
      const tareas = item.tareas || []
      const unidades = item.unidades || []

      // Ítem sin tareas = dato viejo de prueba → mostrar advertencia y no sumar al plan
      if (!tareas.length) {
        html += `<div class="plan-card" style="border:2px dashed #F79009;background:#FFFBEB">
          <div class="plan-card-header">
            <div>
              <span class="plan-equipo-nombre" style="color:#92400E">${item.equipo || 'Ítem sin nombre'} ${item.estacion ? '<span style="font-size:12px;font-weight:normal;margin-left:4px;">(' + item.estacion + ')</span>' : ''}</span>
              <span style="font-size:11px;color:#F79009;font-weight:600;margin-left:8px">⚠ Sin ítems configurados</span>
            </div>
            <div style="display:flex;gap:8px">
              ${usuarioActual?.rol === 'admin' ? `
                <button class="btn-icon-sm" style="color:var(--primary-color)" onclick="abrirModalEditarPeriod('${item._id}')" title="Configurar ítems">✏</button>
                <button class="btn-icon-sm" style="color:var(--danger-color)" onclick="eliminarItemPlan('${item._id}')" title="Eliminar">✕</button>
              ` : ''}
            </div>
          </div>
          <p style="font-size:12px;color:#92400E;margin:6px 0 0;line-height:1.4">Este ítem no tiene tareas configuradas y <strong>no afecta el cálculo de cumplimiento</strong>. Editalo para agregar tareas o eliminalo.</p>
        </div>`
        continue
      }

      // Tabla de matriz si hay unidades
      let matrizHTML = ''
      if (unidades.length && tareas.length) {
        matrizHTML = `<div style="overflow-x:auto;margin-top:10px">
          <table class="tabla-matriz-plan">
            <thead><tr>
              <th class="col-unidad">Unidad</th>
              ${tareas.map(t => `<th class="col-tarea-mat">${t}</th>`).join('')}
            </tr></thead>
            <tbody>${unidades.map(u => `
              <tr>
                <td class="col-unidad"><strong>${u}</strong></td>
                ${tareas.map(() => `<td class="col-tarea-mat" style="text-align:center;color:var(--text-secondary);font-size:12px">—</td>`).join('')}
              </tr>`).join('')}
            </tbody>
          </table>
        </div>`
      } else if (tareas.length) {
        matrizHTML = `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px">
          ${tareas.map(t => `<span class="tarea-chip">${t}</span>`).join('')}
        </div>`
      }

      html += `<div class="plan-card">
        <div class="plan-card-header">
          <div>
            <span class="plan-equipo-nombre">${item.equipo} ${item.estacion ? '<span style="font-size:12px;color:var(--text-secondary);font-weight:normal;margin-left:4px;">(' + item.estacion + ')</span>' : ''}</span>
            ${item.codigoPrefix ? `<span class="plan-codigo-badge">${item.codigoPrefix}</span>` : ''}
          </div>
          <div style="display:flex;align-items:center;gap:8px">
            <span class="period-badge" style="background:${pColor}15;color:${pColor};border:1px solid ${pColor}40">${PERIOD_LABEL[item.periodicidad]||item.periodicidad}</span>
            ${usuarioActual?.rol === 'admin' ? `
              <button class="btn-icon-sm" style="color:var(--primary-color)" onclick="abrirModalEditarPeriod('${item._id}')" title="Editar equipo">✏</button>
              <button class="btn-icon-sm" style="color:var(--danger-color)" onclick="eliminarItemPlan('${item._id}')" title="Eliminar equipo">✕</button>
            ` : ''}
          </div>
        </div>
        <div class="plan-card-meta">
          <span title="Responsable">👤 ${resp}</span>
          ${unidades.length ? `<span title="Unidades individuales">🔢 ${unidades.length} unidad${unidades.length > 1 ? 'es' : ''}</span>` : ''}
          <span title="Ítems a verificar">✅ ${tareas.length} ítem${tareas.length !== 1 ? 's' : ''}</span>
        </div>
        ${matrizHTML}
      </div>`
    }
    html += '</div>'
    contenedor.innerHTML = html

    // Cumplimiento mensual
    const panelMensual = document.getElementById('panel-cumplimiento-mensual')
    const tablaCump    = document.getElementById('tabla-cumplimiento')
    if (resultado?.some(r => r.planificado > 0)) {
      panelMensual.style.display = 'block'
      const mesActualNombre = MESES_ES[new Date().getMonth()]
      tablaCump.innerHTML = `<table class="tabla-plan">
        <thead><tr><th>Mes</th><th style="text-align:center">Ítems planificados</th><th style="text-align:center">Ítems ejecutados</th><th style="text-align:center">%</th></tr></thead>
        <tbody>${resultado.map((r, i) => {
          const esMes = r.mes === mesActualNombre
          const pct   = r.planificado > 0 ? r.porcentaje : null
          const color = pct == null ? '' : pct >= 85 ? 'var(--success-color)' : pct >= 60 ? '#F79009' : 'var(--danger-color)'
          return `<tr class="${esMes ? 'row-mes-actual' : ''}">
            <td style="font-weight:${esMes?'600':'400'};text-transform:capitalize">${MESES_LABEL[i]}${esMes?' ◀':''}</td>
            <td style="text-align:center">${r.planificado||'—'}</td>
            <td style="text-align:center">${r.ejecutado||0}</td>
            <td style="text-align:center;font-weight:600;color:${color}">${pct!=null?pct+'%':'—'}</td>
          </tr>`
        }).join('')}</tbody>
      </table>`
    } else {
      panelMensual.style.display = 'none'
    }
  } catch (err) {
    contenedor.innerHTML = `<p class="empty-state" style="color:var(--danger-color)">Error: ${err.message}</p>`
  }
}

document.getElementById('plan-anio')?.addEventListener('change', loadCumplimiento)
document.getElementById('plan-estacion')?.addEventListener('change', loadCumplimiento)

// ─── Modal ítem del plan ──────────────────────────────────────────────────────
const MESES_NOMBRES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre']

function onCambioPeriodicidadPlan(val) {
  const necesita = ['bimestral', 'trimestral', 'semestral', 'anual'].includes(val)
  document.getElementById('grupo-mes-inicio').style.display = necesita ? 'block' : 'none'
  const hint = document.getElementById('mes-inicio-hint')
  if (!hint) return
  if (val === 'bimestral')  hint.textContent = 'El ciclo arranca en este mes y se repite cada 2 meses'
  else if (val === 'trimestral') hint.textContent = 'Los otros meses serán +3 y +6 meses después'
  else if (val === 'semestral') hint.textContent = 'El segundo mes será 6 meses después'
  else if (val === 'anual') hint.textContent = 'Solo se planifica ese mes cada año'
  else hint.textContent = ''
}

function abrirModalItemPlan() {
  document.getElementById('ip-periodicidad').value = 'mensual'
  document.getElementById('grupo-pex-plan').style.display = 'none'
  document.getElementById('grupo-mes-inicio').style.display = 'none'
  document.getElementById('ip-equipo').value         = ''
  document.getElementById('ip-codigo').value         = ''
  document.getElementById('ip-unidades').value       = ''
  document.getElementById('ip-tareas').value         = ''
  document.getElementById('ip-vigencia-desde').value = ''
  document.getElementById('tareas-preview').style.display = 'none'
  const est  = document.getElementById('plan-estacion')?.value
  const anio = document.getElementById('plan-anio')?.value
  if (est)  document.getElementById('ip-estacion').value = est
  if (anio) document.getElementById('ip-anio').value     = anio
  document.getElementById('modal-item-plan').style.display = 'flex'
}

function cerrarModalItemPlan() {
  document.getElementById('modal-item-plan').style.display = 'none'
}

function toggleProveedorItemPlan(val) {
  const g = document.getElementById('grupo-pex-plan')
  const i = document.getElementById('ip-proveedor')
  if (g) g.style.display = val === 'PEX' ? 'block' : 'none'
  if (i) i.required = val === 'PEX'
}

document.getElementById('ip-tareas')?.addEventListener('input', function () {
  const tareas = this.value.split('\n').map(t => t.trim()).filter(Boolean)
  const prev   = document.getElementById('tareas-preview')
  if (!tareas.length) { prev.style.display = 'none'; return }
  prev.style.display = 'block'
  prev.innerHTML = `<strong style="color:var(--primary-color)">${tareas.length} ítem${tareas.length > 1 ? 's' : ''}:</strong> ${tareas.map(t => `<span class="tarea-chip" style="font-size:12px">${t}</span>`).join('')}`
})

async function guardarItemPlan() {
  const equipo   = document.getElementById('ip-equipo').value.trim()
  const tareasRaw = document.getElementById('ip-tareas').value
  const tareas   = tareasRaw.split('\n').map(t => t.trim()).filter(Boolean)
  const unidades = document.getElementById('ip-unidades').value.split(/[\n,]+/).map(u => u.trim()).filter(Boolean)
  const resp     = document.getElementById('ip-responsable').value

  if (!equipo)         { showNotification('Ingresá el nombre del equipo.', 'error'); return }
  if (!tareas.length)  { showNotification('Ingresá al menos un ítem a verificar.', 'error'); return }
  if (resp === 'PEX' && !document.getElementById('ip-proveedor').value.trim()) {
    showNotification('Ingresá el nombre del proveedor externo.', 'error'); return
  }

  const periodicidad = document.getElementById('ip-periodicidad').value
  const body = {
    estacion:         document.getElementById('ip-estacion').value,
    anio:             parseInt(document.getElementById('ip-anio').value, 10),
    equipo,
    codigoPrefix:     document.getElementById('ip-codigo').value.trim().toUpperCase() || undefined,
    tareas,
    unidades,
    responsable:      resp,
    proveedorExterno: resp === 'PEX' ? document.getElementById('ip-proveedor').value.trim() : null,
    periodicidad,
    mesInicio:        ['bimestral','trimestral','semestral','anual'].includes(periodicidad)
                        ? parseInt(document.getElementById('ip-mes-inicio').value, 10)
                        : 0,
    vigenciaDesde:    document.getElementById('ip-vigencia-desde').value || undefined
  }

  const btn = document.querySelector('#modal-item-plan .btn-primary')
  if (btn) { btn.disabled = true; btn.textContent = 'Guardando...' }
  try {
    await apiFetch('/plan', { method: 'POST', body: JSON.stringify(body) })
    showNotification('Equipo agregado al plan.')
    cerrarModalItemPlan()
    loadCumplimiento()
  } catch (err) { showNotification('Error: ' + err.message, 'error') }
  finally { if (btn) { btn.disabled = false; btn.textContent = 'Guardar' } }
}

async function eliminarItemPlan(id) {
  if (!confirm('¿Eliminar esta tarea del plan?')) return
  try {
    await apiFetch(`/plan/${id}`, { method: 'DELETE' })
    showNotification('Tarea eliminada.')
    loadCumplimiento()
  } catch (err) { showNotification('Error: ' + err.message, 'error') }
}

// ─── Selector de equipo en formulario IA ─────────────────────────────────────
async function cargarSelectIAPlan() {
  const sel = document.getElementById('ia-item-plan')
  if (!sel) return
  const estacion = document.getElementById('estacion-manual')?.value || ''
  const anio     = new Date().getFullYear()
  const params   = new URLSearchParams({ anio })
  if (estacion) params.append('estacion', estacion)
  sel.innerHTML = '<option value="">Detectar automáticamente</option>'
  try {
    const items = await apiFetch('/plan?' + params)
    for (const item of (items || [])) {
      const opt = document.createElement('option')
      opt.value = item._id
      opt.textContent = `${item.equipo}${item.codigoPrefix ? ' (' + item.codigoPrefix + ')' : ''} — ${PERIOD_LABEL[item.periodicidad] || item.periodicidad}`
      sel.appendChild(opt)
    }
  } catch { /* silencioso */ }
}

// ─── Modal: Verificación Manual ───────────────────────────────────────────────
let planItemsCacheManual = []

function mostrarTabManual() {
  document.getElementById('tab-manual-content').style.display = ''
  document.getElementById('tab-ia-content').style.display = 'none'
  document.getElementById('tab-manual-btn').className = 'btn-primary btn-sm'
  document.getElementById('tab-ia-btn').className = 'btn-secondary btn-sm'
}

function mostrarTabIA() {
  document.getElementById('tab-manual-content').style.display = 'none'
  document.getElementById('tab-ia-content').style.display = ''
  document.getElementById('tab-manual-btn').className = 'btn-secondary btn-sm'
  document.getElementById('tab-ia-btn').className = 'btn-primary btn-sm'
}

async function abrirModalManual() {
  // Resetear estado del modal
  document.getElementById('manual-estacion').value       = ''
  document.getElementById('manual-fecha').value          = new Date().toISOString().split('T')[0]
  document.getElementById('manual-item-plan').innerHTML  = '<option value="">Primero seleccioná una estación...</option>'
  document.getElementById('manual-item-plan').disabled   = true
  document.getElementById('manual-unidades-group').style.display = 'none'
  document.getElementById('manual-tareas-group').style.display   = 'none'
  document.getElementById('manual-obs').value            = ''
  document.getElementById('manual-desvios-lista').innerHTML = ''
  desvioManualCount  = 0
  planItemsCacheManual = []

  // Preseleccionar estación si hay una activa en el filtro del plan
  const estacionActiva = document.getElementById('plan-estacion')?.value
  if (estacionActiva) {
    document.getElementById('manual-estacion').value = estacionActiva
    await cargarEquiposManual()
  }

  document.getElementById('modal-manual-insp').style.display = 'flex'
}

async function cargarEquiposManual() {
  const estacion = document.getElementById('manual-estacion').value
  const anio     = document.getElementById('plan-anio')?.value || new Date().getFullYear()
  const sel      = document.getElementById('manual-item-plan')

  if (!estacion) {
    sel.innerHTML = '<option value="">Primero seleccioná una estación...</option>'
    sel.disabled  = true
    planItemsCacheManual = []
    document.getElementById('manual-unidades-group').style.display = 'none'
    document.getElementById('manual-tareas-group').style.display   = 'none'
    return
  }

  sel.innerHTML = '<option value="">Cargando...</option>'
  sel.disabled  = true

  try {
    const params = new URLSearchParams({ anio, estacion })
    planItemsCacheManual = await apiFetch('/plan?' + params)
  } catch {
    planItemsCacheManual = []
  }

  // Mostrar todos los ítems del plan, con o sin tareas configuradas
  sel.innerHTML = planItemsCacheManual.length
    ? '<option value="">Seleccioná un equipo...</option>'
    : '<option value="">Sin equipos configurados para esta estación</option>'

  for (const item of planItemsCacheManual) {
    const opt = document.createElement('option')
    opt.value = item._id
    opt.textContent = `${item.equipo}${item.codigoPrefix ? ' (' + item.codigoPrefix + ')' : ''} — ${PERIOD_LABEL[item.periodicidad] || item.periodicidad}`
    sel.appendChild(opt)
  }

  sel.disabled = planItemsCacheManual.length === 0
  // Resetear selección de unidades/tareas al cambiar estación
  document.getElementById('manual-unidades-group').style.display = 'none'
  document.getElementById('manual-tareas-group').style.display   = 'none'
}

function cerrarModalManual() {
  document.getElementById('modal-manual-insp').style.display = 'none'
  const evInput = document.getElementById('manual-evidencia')
  if (evInput) evInput.value = ''
}

let desvioManualCount = 0

function agregarDesvioManual() {
  const item = planItemsCacheManual.find(i => i._id === document.getElementById('manual-item-plan').value)
  const unidades = item?.unidades || []
  const idx = desvioManualCount++
  const lista = document.getElementById('manual-desvios-lista')
  const div = document.createElement('div')
  div.id = `desvio-manual-${idx}`
  div.style.cssText = 'background:#FFF7ED;border:1px solid #FED7AA;border-radius:10px;padding:12px 14px;display:flex;flex-direction:column;gap:8px'
  div.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center">
      <span style="font-size:12px;font-weight:700;color:#C2410C">⚠ Desvío ${idx + 1}</span>
      <button type="button" onclick="this.closest('[id]').remove()" style="background:none;border:none;cursor:pointer;color:#9CA3AF;font-size:16px">✕</button>
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <div style="flex:1;min-width:140px">
        <label style="font-size:11px;font-weight:600;color:var(--text-secondary);text-transform:uppercase">Unidad / Equipo</label>
        <select class="dv-codigo" style="width:100%;margin-top:4px;font-size:13px;padding:6px 10px;border-radius:8px;border:1px solid #FED7AA;background:#fff">
          ${unidades.length
            ? unidades.map(u => `<option value="${u}">${u}</option>`).join('')
            : `<option value="${item?.codigoPrefix || ''}">General</option>`}
        </select>
      </div>
      <div style="flex:2;min-width:200px">
        <label style="font-size:11px;font-weight:600;color:var(--text-secondary);text-transform:uppercase">Descripción del desvío *</label>
        <input type="text" class="dv-desc" required placeholder="Qué falla se detectó..." style="width:100%;margin-top:4px;font-size:13px;padding:6px 10px;border-radius:8px;border:1px solid #FED7AA;background:#fff;box-sizing:border-box">
      </div>
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <div style="flex:2;min-width:200px">
        <label style="font-size:11px;font-weight:600;color:var(--text-secondary);text-transform:uppercase">Acción a implementar *</label>
        <input type="text" class="dv-accion" required placeholder="Acción correctiva..." style="width:100%;margin-top:4px;font-size:13px;padding:6px 10px;border-radius:8px;border:1px solid #FED7AA;background:#fff;box-sizing:border-box">
      </div>
      <div style="flex:1;min-width:130px">
        <label style="font-size:11px;font-weight:600;color:var(--text-secondary);text-transform:uppercase">Fecha estimada *</label>
        <input type="date" class="dv-fecha" required style="width:100%;margin-top:4px;font-size:13px;padding:6px 10px;border-radius:8px;border:1px solid #FED7AA;background:#fff;box-sizing:border-box">
      </div>
    </div>`
  lista.appendChild(div)
}

function onSelectManualItem(itemId) {
  const item = planItemsCacheManual.find(i => i._id === itemId)
  const unidadesGrp  = document.getElementById('manual-unidades-group')
  const tareasGrp    = document.getElementById('manual-tareas-group')
  const unidadesDiv  = document.getElementById('manual-unidades-checks')
  const tareasDiv    = document.getElementById('manual-tareas-checks')

  if (!item) { unidadesGrp.style.display = 'none'; tareasGrp.style.display = 'none'; return }

  const checkStyle = 'display:flex;align-items:center;gap:6px;cursor:pointer;background:#F8FAFF;border:1px solid #E0E5F2;padding:5px 12px;border-radius:8px;font-size:13px'

  if (item.unidades?.length) {
    unidadesGrp.style.display = 'block'
    unidadesDiv.innerHTML = item.unidades.map(u =>
      `<label style="${checkStyle}"><input type="checkbox" class="manual-unidad-check" value="${u}" checked> ${u}</label>`
    ).join('')
  } else {
    unidadesGrp.style.display = 'none'
  }

  if (item.tareas?.length) {
    tareasGrp.style.display = 'block'
    tareasDiv.innerHTML = item.tareas.map(t =>
      `<label style="${checkStyle}"><input type="checkbox" class="manual-tarea-check" value="${t}" checked> ${t}</label>`
    ).join('')
  } else {
    tareasGrp.style.display = 'none'
  }
}

async function guardarManual() {
  const itemId = document.getElementById('manual-item-plan').value
  const fecha  = document.getElementById('manual-fecha').value
  if (!itemId) { showNotification('Seleccioná un equipo del plan.', 'error'); return }
  if (!fecha)  { showNotification('Ingresá la fecha.', 'error'); return }

  const item = planItemsCacheManual.find(i => i._id === itemId)
  const unidades = item?.unidades?.length
    ? Array.from(document.querySelectorAll('.manual-unidad-check:checked')).map(c => c.value)
    : []
  const tareasVerificadas = Array.from(document.querySelectorAll('.manual-tarea-check:checked')).map(c => c.value)
  const observaciones = document.getElementById('manual-obs').value.trim()

  // Recolectar desvíos
  const desviosNuevos = []
  for (const div of document.querySelectorAll('#manual-desvios-lista > div')) {
    const codigo = div.querySelector('.dv-codigo')?.value?.trim()
    const desc   = div.querySelector('.dv-desc')?.value?.trim()
    const accion = div.querySelector('.dv-accion')?.value?.trim()
    const fecha2 = div.querySelector('.dv-fecha')?.value
    if (!desc || !accion || !fecha2) { showNotification('Completá todos los campos de cada desvío.', 'error'); return }
    desviosNuevos.push({ codigoEquipo: codigo || item?.codigoPrefix || '', descripcionEquipo: item?.equipo || '', observacionFalla: desc, descripcionDesvio: desc, accionImplementar: accion, fechaEstimadaEjecucion: fecha2 })
  }

  const btn = document.querySelector('#modal-manual-insp .btn-primary')
  if (btn) { btn.disabled = true; btn.textContent = 'Guardando...' }
  try {
    const fd = new FormData()
    fd.append('datos', JSON.stringify({ itemPlanId: itemId, fecha, unidades, tareasVerificadas, observaciones, desviosNuevos }))
    const evFile = document.getElementById('manual-evidencia')?.files?.[0]
    if (evFile) fd.append('evidencia', evFile)
    await apiFormFetch('/inspecciones/manual', fd)
    const msgs = ['Verificación manual registrada.']
    if (desviosNuevos.length) msgs.push(`${desviosNuevos.length} desvío(s) enviado(s) a gestión.`)
    if (evFile) msgs.push('Evidencia adjuntada.')
    showNotification(msgs.join(' '), 'success')
    desvioManualCount = 0
    cerrarModalManual()
    loadCumplimiento()
    loadKpis()
  } catch (err) { showNotification('Error: ' + err.message, 'error') }
  finally { if (btn) { btn.disabled = false; btn.textContent = 'Guardar Verificación' } }
}

// ─── Modal: Editar equipo del plan ────────────────────────────────────────────
function _crearChip(texto, onRemove) {
  const chip = document.createElement('span')
  chip.className = 'tarea-chip'
  chip.style.cssText = 'display:inline-flex;align-items:center;gap:4px;padding:4px 10px;border-radius:20px;background:#EEF2FF;color:#3730A3;font-size:12px;font-weight:500'
  chip.dataset.valor = texto
  chip.innerHTML = `${escHtml(texto)} <button type="button" style="background:none;border:none;cursor:pointer;font-size:14px;line-height:1;color:#6B7280;padding:0" onclick="this.parentElement.remove()">×</button>`
  return chip
}

function _getChipValues(containerId) {
  return Array.from(document.getElementById(containerId).querySelectorAll('[data-valor]'))
    .map(c => c.dataset.valor)
}

function abrirModalEditarPeriod(id) {
  const item = (window._planItemsCache || {})[id]
  if (!item) return showNotification('Datos del ítem no disponibles. Recargá la página.', 'error')

  document.getElementById('ep-item-id').value = id
  document.getElementById('ep-tarea-label').textContent = item.equipo

  // Poblar tareas chips
  const tareasContainer = document.getElementById('ep-tareas-chips')
  tareasContainer.innerHTML = ''
  for (const t of (item.tareas || [])) tareasContainer.appendChild(_crearChip(t))

  // Poblar unidades chips
  const unidadesContainer = document.getElementById('ep-unidades-chips')
  unidadesContainer.innerHTML = ''
  for (const u of (item.unidades || [])) unidadesContainer.appendChild(_crearChip(u))

  // Periodicidad, Mes de inicio y "Aplicar desde"
  const periodActual = item.periodicidad
  const selPeriod = document.getElementById('ep-periodicidad')
  selPeriod.value = periodActual
  selPeriod.dataset.original = periodActual

  const selMesInicio = document.getElementById('ep-mes-inicio')
  if (selMesInicio) {
    selMesInicio.value = (item.mesInicio !== undefined && item.mesInicio !== null) ? item.mesInicio.toString() : '0'
  }

  // Selector de fecha exacta — por defecto hoy
  const ahora     = new Date()
  const inputDate = document.getElementById('ep-desde')
  inputDate.value = ahora.toISOString().split('T')[0]

  // Precargar fechas de vigencia actuales para corrección directa
  const toLocalDate = d => d ? new Date(d).toISOString().split('T')[0] : ''
  const inpVigDesde = document.getElementById('ep-vigencia-desde')
  const inpVigHasta = document.getElementById('ep-vigencia-hasta')
  if (inpVigDesde) inpVigDesde.value = toLocalDate(item.vigenciaDesde)
  if (inpVigHasta) inpVigHasta.value = toLocalDate(item.vigenciaHasta)

  document.getElementById('ep-info').style.display = 'none'
  document.getElementById('ep-periodicidad').onchange = function () {
    actualizarInfoEditarPeriodEvt()
  }

  // Force update to show/hide mesInicio based on current periodicidad
  actualizarInfoEditarPeriodEvt()
  document.getElementById('modal-editar-period').style.display = 'flex'
}

function agregarTareaEdicion() {
  const input = document.getElementById('ep-nueva-tarea')
  const val   = input.value.trim()
  if (!val) return
  const existentes = _getChipValues('ep-tareas-chips')
  if (existentes.includes(val)) return showNotification('Esa tarea ya existe', 'error')
  document.getElementById('ep-tareas-chips').appendChild(_crearChip(val))
  input.value = ''
  input.focus()
}

function agregarUnidadEdicion() {
  const input = document.getElementById('ep-nueva-unidad')
  const val   = input.value.trim()
  if (!val) return
  const existentes = _getChipValues('ep-unidades-chips')
  if (existentes.includes(val)) return showNotification('Esa unidad ya existe', 'error')
  document.getElementById('ep-unidades-chips').appendChild(_crearChip(val))
  input.value = ''
  input.focus()
}

function actualizarInfoEditarPeriodEvt() {
  const periodViejo = document.getElementById('ep-periodicidad')?.dataset.original
  const periodNuevo = document.getElementById('ep-periodicidad')?.value
  const desde       = document.getElementById('ep-desde')?.value
  const info        = document.getElementById('ep-info')
  if (!info) return

  const grupoMes = document.getElementById('grupo-ep-mes-inicio')
  if (grupoMes) {
    if (['bimestral', 'trimestral', 'semestral', 'anual'].includes(periodNuevo)) {
      grupoMes.style.display = 'block'
    } else {
      grupoMes.style.display = 'none'
    }
  }

  if (!desde || !periodNuevo) { info.style.display = 'none'; return }

  const PERIOD_LBL = { diario:'Diario', semanal:'Semanal', quincenal:'Quincenal', mensual:'Mensual', bimestral:'Bimestral', trimestral:'Trimestral', semestral:'Semestral', anual:'Anual' }
  const fechaD  = new Date(desde + 'T12:00:00')
  const diaAntes = new Date(fechaD); diaAntes.setDate(diaAntes.getDate() - 1)
  const fmtDate = d => `${d.getDate()}/${d.getMonth()+1}/${d.getFullYear()}`

  info.style.display = 'block'
  if (periodViejo && periodNuevo !== periodViejo) {
    info.innerHTML = `
      Hasta el <strong>${fmtDate(diaAntes)}</strong>: se mantiene <strong>${PERIOD_LBL[periodViejo]||periodViejo}</strong>.<br>
      Desde el <strong>${fmtDate(fechaD)}</strong>: nueva periodicidad <strong>${PERIOD_LBL[periodNuevo]||periodNuevo}</strong>.<br>
      Las tareas e ítems editados arriba también aplican a la nueva versión.<br>
      <span style="font-size:11px;opacity:0.8">El historial de cumplimiento anterior a esta fecha no cambia.</span>`
  } else {
    info.innerHTML = `La periodicidad se actualizará en esta versión del ítem.<br>
      <span style="font-size:11px;opacity:0.8">Usá una fecha distinta al inicio del ítem para crear una versión nueva.</span>`
  }
}

function cerrarModalEditarPeriod() {
  document.getElementById('modal-editar-period').style.display = 'none'
}

async function guardarCambioPeriod() {
  const id           = document.getElementById('ep-item-id').value
  const periodicidad = document.getElementById('ep-periodicidad').value
  const aplicarDesde = document.getElementById('ep-desde').value
  const tareas       = _getChipValues('ep-tareas-chips')
  const unidades     = _getChipValues('ep-unidades-chips')
  const vigDesde     = document.getElementById('ep-vigencia-desde')?.value || ''
  const vigHasta     = document.getElementById('ep-vigencia-hasta')?.value || ''

  const selMesInicio = document.getElementById('ep-mes-inicio')
  const mesInicio = selMesInicio && document.getElementById('grupo-ep-mes-inicio').style.display !== 'none' ? Number(selMesInicio.value) : undefined

  // Verificar si las fechas de vigencia cambiaron respecto al item original
  const itemOrig = (window._planItemsCache || {})[id]
  const toLocalDate = d => d ? new Date(d).toISOString().split('T')[0] : ''
  const vigDesdeOrig = toLocalDate(itemOrig?.vigenciaDesde)
  const vigHastaOrig = toLocalDate(itemOrig?.vigenciaHasta)
  const vigCambio = vigDesde !== vigDesdeOrig || vigHasta !== vigHastaOrig

  const periodOrig  = document.getElementById('ep-periodicidad')?.dataset.original
  const perioCambio = periodicidad !== periodOrig
  const mesCambio   = mesInicio !== undefined && mesInicio !== itemOrig?.mesInicio

  try {
    // 1. Corrección directa de fechas (PATCH) — nunca crea versión nueva
    if (vigCambio) {
      await apiFetch(`/plan/${id}/vigencia`, {
        method: 'PATCH',
        body: JSON.stringify({ vigenciaDesde: vigDesde || null, vigenciaHasta: vigHasta || null })
      })
    }

    // 2. Solo versionar si cambió la periodicidad (mesInicio cambio se actualiza in-place si no cambia periodicidad)
    if (perioCambio) {
      await apiFetch(`/plan/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ periodicidad, aplicarDesde, tareas, unidades, mesInicio })
      })
    } else {
      // Sin cambio de periodicidad → actualizar tareas/unidades y mesInicio en el ítem actual (sin versionar)
      const bodyUpdate = { tareas, unidades }
      if (mesCambio) bodyUpdate.mesInicio = mesInicio
      await apiFetch(`/plan/${id}`, {
        method: 'PUT',
        body: JSON.stringify(bodyUpdate)
      })
    }

    showNotification(vigCambio ? 'Fechas de vigencia corregidas.' : 'Cambios guardados.', 'success')
    cerrarModalEditarPeriod()
    loadCumplimiento()
  } catch (err) { showNotification('Error: ' + err.message, 'error') }
}

// ─── Repositorio de verificaciones ───────────────────────────────────────────
// Carga los tipos de equipo del plan para el desplegable del repositorio
async function cargarTiposEquipoRepo() {
  const sel = document.getElementById('repo-equipo-tipo')
  if (!sel || sel.options.length > 1) return  // ya cargado
  try {
    const items = await apiFetch('/plan')
    // Unique por codigoPrefix
    const vistos = new Set()
    const tipos  = []
    for (const it of items) {
      const key = it.codigoPrefix || ''
      if (!vistos.has(key)) {
        vistos.add(key)
        tipos.push({ equipo: it.equipo, prefix: key })
      }
    }
    tipos.sort((a, b) => a.equipo.localeCompare(b.equipo))
    for (const t of tipos) {
      const opt = document.createElement('option')
      opt.value = t.prefix
      opt.textContent = t.prefix ? `${t.equipo} (${t.prefix})` : t.equipo
      sel.appendChild(opt)
    }
  } catch { /* silencioso */ }
}

function limpiarFiltrosRepo() {
  const ids = ['repo-estacion','repo-desde','repo-hasta','repo-tipo','repo-fallas','repo-equipo-tipo']
  ids.forEach(id => { const el = document.getElementById(id); if (el) el.value = '' })
  loadRepositorio()
}

async function loadRepositorio() {
  const lista = document.getElementById('repo-lista')
  const badge = document.getElementById('repo-badge')
  if (!lista) return
  lista.innerHTML = '<p class="empty-state">Cargando...</p>'
  if (badge) badge.textContent = ''

  await cargarTiposEquipoRepo()

  const estacion   = document.getElementById('repo-estacion')?.value    || ''
  const desde      = document.getElementById('repo-desde')?.value       || ''
  const hasta      = document.getElementById('repo-hasta')?.value       || ''
  const tipo       = document.getElementById('repo-tipo')?.value        || ''
  const fallas     = document.getElementById('repo-fallas')?.value      || ''
  const equipoTipo = document.getElementById('repo-equipo-tipo')?.value || ''

  const params = new URLSearchParams()
  if (estacion)   params.set('estacion', estacion)
  if (desde)      params.set('desde', desde)
  if (hasta)      params.set('hasta', hasta)
  if (tipo)       params.set('tipo', tipo)
  if (fallas)     params.set('fallas', fallas)
  if (equipoTipo) params.set('prefix', equipoTipo)

  try {
    const qs = params.toString()
    const inspecciones = await apiFetch('/inspecciones' + (qs ? '?' + qs : ''))

    // Badge de resultados
    const hayFiltros = estacion || desde || hasta || tipo || fallas || equipoTipo
    if (badge) {
      badge.textContent = hayFiltros
        ? `${inspecciones.length} resultado${inspecciones.length !== 1 ? 's' : ''} con los filtros aplicados`
        : `${inspecciones.length} verificaciones más recientes`
    }

    if (!inspecciones.length) {
      lista.innerHTML = '<div class="empty-state-card"><span style="font-size:2rem">📂</span><p>No hay verificaciones que coincidan con los filtros.</p></div>'
      return
    }
    lista.innerHTML = `<table class="tabla-plan" style="width:100%">
      <thead>
        <tr>
          <th>Fecha</th>
          <th>Estación</th>
          <th>Tipo</th>
          <th>Ítems verificados</th>
          <th style="text-align:center">Fallas</th>
          <th style="text-align:center">Evidencia</th>
        </tr>
      </thead>
      <tbody>
        ${inspecciones.map(i => {
          const fecha = formatDate(i.fecha || i.createdAt)
          const tipo  = i.archivoNombre === 'Verificación manual'
            ? '✏ Manual'
            : (i.archivoNombre?.startsWith('Formulario digital:') ? '📋 Formulario' : '🤖 IA')
          const fallas = i.tieneFallas
            ? `<span style="color:var(--danger-color);font-weight:600">Sí (${(i.desviosGenerados||[]).length})</span>`
            : `<span style="color:var(--success-color)">No</span>`
          const tareas = (i.tareasVerificadas || []).slice(0, 3).join(', ') + (i.tareasVerificadas?.length > 3 ? '…' : '')
          const evCount = i.evidencias?.length || (i.evidenciaNombre ? 1 : 0)
          const evidenciaBtn = evCount > 0
            ? `<button class="btn-secondary btn-sm" onclick="verEvidencia('${i._id}',${evCount})" title="${escHtml(i.evidenciaNombre||'')}">📎 Ver${evCount > 1 ? ` (${evCount})` : ''}</button>`
            : `<span style="color:var(--text-secondary);font-size:12px">—</span>`
          const editBtn = usuarioActual?.rol === 'admin'
            ? `<button class="btn-icon-sm" style="color:var(--primary-color)" onclick="abrirModalEditarInsp('${i._id}')" title="Editar verificación">✏</button>`
            : ''
          const elimBtn = usuarioActual?.rol === 'admin'
            ? `<button class="btn-icon-sm" style="color:var(--danger-color)" onclick="eliminarInspeccion('${i._id}')" title="Eliminar verificación">✕</button>`
            : ''
          return `<tr>
            <td style="white-space:nowrap">${fecha}</td>
            <td>${escHtml(i.estacion)}</td>
            <td style="white-space:nowrap">${tipo}</td>
            <td style="font-size:12px;color:var(--text-secondary)">${escHtml(tareas) || '—'}</td>
            <td style="text-align:center">${fallas}</td>
            <td style="text-align:center;display:flex;gap:6px;justify-content:center;align-items:center">${evidenciaBtn}${editBtn}${elimBtn}</td>
          </tr>`
        }).join('')}
      </tbody>
    </table>`
  } catch (err) {
    lista.innerHTML = `<p class="empty-state" style="color:var(--danger-color)">Error: ${err.message}</p>`
  }
}

// ─── Detalle de Cumplimiento ──────────────────────────────────────────────────
function colorPct(p) {
  if (p === null || p === undefined) return 'var(--text-secondary)'
  if (p >= 90) return 'var(--success-color)'
  if (p >= 70) return '#F59E0B'
  return 'var(--danger-color)'
}

function toggleTodoDetalle() {
  const btn   = document.querySelector('[onclick="toggleTodoDetalle()"]')
  const rows  = document.querySelectorAll('.dc-row-equipo')
  const open  = [...rows].some(r => r.style.display !== 'none')
  rows.forEach(r => r.style.display = open ? 'none' : '')
  // Ocultar registros si colapsamos
  if (open) {
    document.querySelectorAll('.dc-row-regs').forEach(r => r.style.display = 'none')
    document.querySelectorAll('[id^="dc-eqicon-"]').forEach(ic => ic.textContent = '▶')
  }
  document.querySelectorAll('.dc-icon-mes').forEach(ic => ic.textContent = open ? '▶' : '▲')
  if (btn) btn.textContent = open ? '⊞ Expandir todo' : '⊟ Colapsar todo'
}

function toggleDetalleMes(mesIdx) {
  const eqRows  = document.querySelectorAll(`.dc-row-equipo[data-mes="${mesIdx}"]`)
  const icon    = document.getElementById(`dc-icon-${mesIdx}`)
  const visible = [...eqRows].some(r => r.style.display !== 'none')
  eqRows.forEach(r => r.style.display = visible ? 'none' : '')
  // Ocultar registros si colapsamos el mes
  if (visible) {
    document.querySelectorAll(`.dc-row-regs[data-mes="${mesIdx}"]`).forEach(r => r.style.display = 'none')
    document.querySelectorAll(`[id^="dc-eqicon-${mesIdx}-"]`).forEach(ic => ic.textContent = '▶')
  }
  if (icon) icon.textContent = visible ? '▶' : '▲'
}

let _dcRegistrosCache = {}

function toggleDetalleEquipo(mesIdx, eqIdx) {
  const regsRow = document.getElementById(`dc-regs-${mesIdx}-${eqIdx}`)
  const icon    = document.getElementById(`dc-eqicon-${mesIdx}-${eqIdx}`)
  if (!regsRow) return
  const visible = regsRow.style.display !== 'none'
  regsRow.style.display = visible ? 'none' : ''
  if (icon) icon.textContent = visible ? '▶' : '▲'
  if (!visible) renderRegistrosDetalle(mesIdx, eqIdx)
}

function renderRegistrosDetalle(mesIdx, eqIdx) {
  const inner = document.getElementById(`dc-regs-inner-${mesIdx}-${eqIdx}`)
  if (!inner || inner.dataset.loaded === 'true') return

  const inspecciones = _dcRegistrosCache[`${mesIdx}-${eqIdx}`] || []
  inner.dataset.loaded = 'true'

  if (!inspecciones.length) {
    inner.innerHTML = '<p style="color:var(--text-secondary);font-style:italic;font-size:12px;margin:6px 0">Sin registros para este tipo y período.</p>'
    return
  }

  inner.innerHTML = `<table style="width:100%;border-collapse:collapse;margin:6px 0">
    <thead>
      <tr style="border-bottom:1px solid #E0E5F2">
        <th style="text-align:left;padding:4px 10px;font-size:11px;color:var(--text-secondary);font-weight:600;text-transform:uppercase">Fecha</th>
        <th style="text-align:left;padding:4px 10px;font-size:11px;color:var(--text-secondary);font-weight:600;text-transform:uppercase">Estación</th>
        <th style="text-align:left;padding:4px 10px;font-size:11px;color:var(--text-secondary);font-weight:600;text-transform:uppercase">Tipo</th>
        <th style="text-align:left;padding:4px 10px;font-size:11px;color:var(--text-secondary);font-weight:600;text-transform:uppercase">Ítems verificados</th>
        <th style="text-align:center;padding:4px 10px;font-size:11px;color:var(--text-secondary);font-weight:600;text-transform:uppercase">Fallas</th>
        <th style="text-align:center;padding:4px 10px;font-size:11px;color:var(--text-secondary);font-weight:600;text-transform:uppercase">Evidencia</th>
      </tr>
    </thead>
    <tbody>
      ${inspecciones.map(i => {
        const fecha = formatDate(i.fecha || i.createdAt)
        const tipo  = i.archivoNombre === 'Verificación manual'
          ? '✏ Manual'
          : (i.archivoNombre?.startsWith('Formulario digital:') ? '📋 Formulario' : '🤖 IA')
        const tipoTitle = i.archivoNombre?.startsWith('Formulario digital:') ? ` title="${escHtml(i.archivoNombre)}"` : ''
        const todasTareas = (i.tareasVerificadas || []).join(', ')
        const tareas = (i.tareasVerificadas || []).slice(0, 3).join(', ') + (i.tareasVerificadas?.length > 3 ? '…' : '')
        const fallas = i.tieneFallas
          ? `<span style="color:var(--danger-color);font-weight:600">Sí (${(i.desviosGenerados||[]).length})</span>`
          : `<span style="color:var(--success-color)">No</span>`
        const evCount = i.evCount != null ? i.evCount : (i.evidencias?.length || (i.evidenciaNombre ? 1 : 0))
        const evBtn = evCount > 0
          ? `<button class="btn-secondary btn-sm" style="font-size:11px;padding:3px 8px" onclick="verEvidencia('${i._id}',${evCount})" title="${escHtml(i.evidenciaNombre||'')}">📎 Ver${evCount > 1 ? ` (${evCount})` : ''}</button>`
          : '<span style="color:var(--text-secondary);font-size:12px">—</span>'
        const editBtn = usuarioActual?.rol === 'admin'
          ? `<button class="btn-icon-sm" style="color:var(--primary-color)" onclick="abrirModalEditarInsp('${i._id}')" title="Editar verificación">✏</button>`
          : ''
        const elimBtn = usuarioActual?.rol === 'admin'
          ? `<button class="btn-icon-sm" style="color:var(--danger-color)" onclick="eliminarInspeccion('${i._id}')" title="Eliminar verificación">✕</button>`
          : ''
        return `<tr style="border-bottom:1px solid #F8FAFC">
          <td style="padding:5px 10px;font-size:12px;white-space:nowrap">${fecha}</td>
          <td style="padding:5px 10px;font-size:12px">${escHtml(i.estacion)}</td>
          <td style="padding:5px 10px;font-size:12px;white-space:nowrap"${tipoTitle}>${tipo}</td>
          <td style="padding:5px 10px;font-size:12px;color:var(--text-secondary)" title="${escHtml(todasTareas)}">${escHtml(tareas) || '—'}</td>
          <td style="padding:5px 10px;font-size:12px;text-align:center">${fallas}</td>
          <td style="padding:5px 10px;font-size:12px;text-align:center;display:flex;gap:6px;justify-content:center;align-items:center">${evBtn}${editBtn}${elimBtn}</td>
        </tr>`
      }).join('')}
    </tbody>
  </table>`
}

async function loadDetalleCumpl() {
  const contenedor = document.getElementById('dc-lista')
  if (!contenedor) return
  contenedor.innerHTML = '<p class="empty-state">Cargando...</p>'
  _dcRegistrosCache = {}

  const estacion = document.getElementById('dc-estacion')?.value || ''
  const anio     = document.getElementById('dc-anio')?.value    || new Date().getFullYear()

  const params = new URLSearchParams({ anio })
  if (estacion) params.set('estacion', estacion)

  try {
    const { resultado } = await apiFetch('/plan/cumplimiento/detalle?' + params)
    if (!resultado?.length) {
      contenedor.innerHTML = '<div class="empty-state-card"><span style="font-size:2rem">📊</span><p>No hay datos para los filtros seleccionados.</p></div>'
      return
    }

    const MESES_LABEL = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre']
    const mesActual   = new Date().getMonth()

    // Tabla plana: sin tbodies anidados (estructura válida y más manejable)
    let html = `<table class="tabla-plan" style="width:100%;border-collapse:collapse">
      <thead>
        <tr>
          <th>Mes / Tipo / Registros</th>
          <th style="text-align:right">Programado</th>
          <th style="text-align:right">Realizado</th>
          <th style="text-align:right;width:70px">%</th>
          <th style="width:150px">Avance</th>
        </tr>
      </thead>
      <tbody>`

    for (const fila of resultado) {
      const { mesIdx, planificado, ejecutado, porcentaje, totalRegistros = 0, detalle } = fila
      const label       = MESES_LABEL[mesIdx]
      const esMesActual = mesIdx === mesActual && Number(anio) === new Date().getFullYear()
      const pctColor    = colorPct(porcentaje)
      const pct         = porcentaje !== null ? `${porcentaje}%` : '—'
      const barra       = porcentaje !== null
        ? `<div style="background:#E5E7EB;border-radius:4px;height:8px;overflow:hidden"><div style="background:${pctColor};height:100%;width:${Math.min(porcentaje,100)}%;transition:width .3s"></div></div>` : ''
      const regsMesBadge = totalRegistros > 0
        ? `<span style="font-size:11px;font-weight:500;color:var(--text-secondary);margin-left:8px">${totalRegistros} registro${totalRegistros !== 1 ? 's' : ''}</span>`
        : ''

      // ── Nivel 1: Fila del mes ──────────────────────────────────────
      html += `<tr style="background:${esMesActual ? '#EEF2FF' : '#F8FAFC'};cursor:pointer;border-top:2px solid #E0E5F2" onclick="toggleDetalleMes(${mesIdx})">
        <td style="padding:10px 12px;font-weight:700;color:var(--text-primary)">
          <span id="dc-icon-${mesIdx}" class="dc-icon-mes" style="margin-right:8px;font-size:11px;color:var(--primary-color)">▶</span>
          ${label}${esMesActual ? ' <span style="font-size:10px;background:var(--primary-color);color:#fff;padding:2px 6px;border-radius:10px;font-weight:600">HOY</span>' : ''}${regsMesBadge}
        </td>
        <td style="text-align:right;padding:10px 12px;font-weight:600">${planificado.toLocaleString('es-AR')}</td>
        <td style="text-align:right;padding:10px 12px;font-weight:600">${ejecutado.toLocaleString('es-AR')}</td>
        <td style="text-align:right;padding:10px 12px;font-weight:700;color:${pctColor}">${pct}</td>
        <td style="padding:10px 12px">${barra}</td>
      </tr>`

      if (!detalle.length) {
        html += `<tr class="dc-row-equipo" data-mes="${mesIdx}" style="display:none">
          <td colspan="5" style="padding:8px 12px 8px 36px;font-size:12px;color:var(--text-secondary)">Sin ítems planificados ni registros para este mes.</td>
        </tr>`
      }

      for (let i = 0; i < detalle.length; i++) {
        const d      = detalle[i]
        const regs   = d.registros || []
        _dcRegistrosCache[`${mesIdx}-${i}`] = regs

        const sinPlan = !(d.planificado > 0)
        const dColor  = colorPct(d.porcentaje)
        const dBarra  = d.porcentaje !== null && d.porcentaje !== undefined
          ? `<div style="background:#E5E7EB;border-radius:4px;height:6px;overflow:hidden"><div style="background:${dColor};height:100%;width:${Math.min(d.porcentaje,100)}%"></div></div>`
          : '<span style="color:var(--text-secondary);font-size:12px">—</span>'
        const badge   = d.codigoPrefix ? `<span style="font-size:10px;font-weight:700;color:var(--primary-color);background:#EEF2FF;padding:2px 6px;border-radius:6px;margin-left:6px">${escHtml(d.codigoPrefix)}</span>` : ''
        const sinPlanBadge = sinPlan
          ? `<span style="font-size:10px;font-weight:600;color:#64748B;background:#F1F5F9;padding:2px 6px;border-radius:6px;margin-left:6px">Sin programar</span>`
          : ''
        const exclBadge = (d.registrosExcluidos || 0) > 0
          ? `<span style="font-size:10px;font-weight:600;color:#92400E;background:#FEF3C7;padding:2px 6px;border-radius:6px;margin-left:6px" title="Solo computa 1 registro por día calendario y estación">${d.registrosComputados}/${regs.length} computados</span>`
          : ''
        const verRegsTxt = regs.length > 0
          ? `ver registros (${regs.length})`
          : 'sin registros'

        // ── Nivel 2: Fila del tipo de equipo (clickeable para registros) ──
        html += `<tr class="dc-row-equipo" data-mes="${mesIdx}" id="dc-eq-${mesIdx}-${i}"
            style="display:none;background:#fff;border-top:1px solid #F1F5F9;cursor:pointer"
            onclick="toggleDetalleEquipo(${mesIdx},${i})">
          <td style="padding:8px 12px 8px 36px;font-size:13px;color:var(--text-primary)">
            <span id="dc-eqicon-${mesIdx}-${i}" style="margin-right:6px;font-size:10px;color:var(--primary-color)">▶</span>
            ${escHtml(d.equipo)}${badge}${sinPlanBadge}${exclBadge}
            <span style="font-size:11px;color:${regs.length > 0 ? 'var(--primary-color)' : 'var(--text-secondary)'};margin-left:8px">${verRegsTxt}</span>
          </td>
          <td style="text-align:right;padding:8px 12px;font-size:13px;color:var(--text-secondary)">${sinPlan ? '—' : d.planificado.toLocaleString('es-AR')}</td>
          <td style="text-align:right;padding:8px 12px;font-size:13px;color:var(--text-secondary)">${sinPlan ? '—' : d.ejecutado.toLocaleString('es-AR')}</td>
          <td style="text-align:right;padding:8px 12px;font-size:13px;font-weight:600;color:${dColor}">${d.porcentaje !== null && d.porcentaje !== undefined ? d.porcentaje + '%' : '—'}</td>
          <td style="padding:8px 12px">${dBarra}</td>
        </tr>`

        // ── Nivel 3: Contenedor de registros (misma info que Repositorio) ─
        html += `<tr class="dc-row-regs" data-mes="${mesIdx}" id="dc-regs-${mesIdx}-${i}" style="display:none;background:#F8FBFF">
          <td colspan="5" style="padding:4px 12px 10px 60px;border-top:1px dashed #E0E5F2">
            <div id="dc-regs-inner-${mesIdx}-${i}">Cargando...</div>
          </td>
        </tr>`
      }
    }

    html += '</tbody></table>'
    contenedor.innerHTML = html

    // Expandir el mes actual por defecto (nivel 1)
    toggleDetalleMes(mesActual)

  } catch (err) {
    contenedor.innerHTML = `<p class="empty-state" style="color:var(--danger-color)">Error: ${err.message}</p>`
  }
}

async function verEvidencia(id, count) {
  // Abrimos la pestaña sincrónicamente en el click para que el bloqueador de popups no la bloquee tras el fetch
  const win = window.open('', '_blank')
  if (win) {
    try {
      win.document.write('<!DOCTYPE html><html><head><meta charset="utf-8"><title>Cargando evidencia...</title></head><body style="font-family:sans-serif;padding:24px;color:#334155">Cargando evidencia...</body></html>')
      win.document.close()
    } catch { /* ignorar si la pestaña restringe escritura */ }
  }
  const cerrarWinSiVacia = () => { if (win && !win.closed) try { win.close() } catch {} }

  try {
    const token = localStorage.getItem('sgi_token')
    const total = count || 1

    if (total === 1) {
      const res = await fetch(`${API_URL}/inspecciones/${id}/evidencia?idx=0`, { headers: { Authorization: `Bearer ${token}` } })
      if (!res.ok) {
        cerrarWinSiVacia()
        showNotification('Esta verificación no tiene evidencia adjunta.', 'error')
        return
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      if (win && !win.closed) {
        win.location.replace(url)
      } else {
        const opened = window.open(url, '_blank')
        if (!opened) {
          const disp = res.headers.get('Content-Disposition') || ''
          const match = disp.match(/filename="?([^";]+)"?/i)
          const a = document.createElement('a')
          a.href = url
          a.download = match ? decodeURIComponent(match[1]) : 'evidencia'
          document.body.appendChild(a)
          a.click()
          a.remove()
        }
      }
      return
    }

    // Múltiples archivos: abrimos UNA pestaña con galería (imágenes y PDFs/HTML)
    const blobs = []
    for (let idx = 0; idx < total; idx++) {
      const res = await fetch(`${API_URL}/inspecciones/${id}/evidencia?idx=${idx}`, { headers: { Authorization: `Bearer ${token}` } })
      if (!res.ok) break
      blobs.push(await res.blob())
    }
    if (!blobs.length) {
      cerrarWinSiVacia()
      showNotification('Sin evidencia adjunta.', 'error')
      return
    }

    const items = blobs.map((b, i) => {
      const url = URL.createObjectURL(b)
      const mime = (b.type || '').split(';')[0].trim()
      if (mime.startsWith('image/')) {
        return `<div class="item"><p>Imagen ${i + 1} de ${blobs.length} · <a href="${url}" download="evidencia-${i + 1}">Descargar</a></p><img src="${url}"></div>`
      }
      return `<div class="item"><p>Archivo ${i + 1} de ${blobs.length} · <a href="${url}" target="_blank">Abrir aparte</a> · <a href="${url}" download="evidencia-${i + 1}">Descargar</a></p><iframe src="${url}" style="width:100%;height:85vh;border:none;border-radius:8px;background:#fff"></iframe></div>`
    }).join('')

    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Evidencias (${blobs.length})</title>
      <style>*{box-sizing:border-box}body{margin:0;background:#1a1a2e;font-family:sans-serif;display:flex;flex-direction:column;align-items:center;gap:20px;padding:20px}
      .item{width:100%;max-width:960px;display:flex;flex-direction:column;align-items:center;gap:8px}
      .item p{color:#cbd5e1;margin:0;font-size:13px}.item a{color:#93c5fd;text-decoration:none}.item img{max-width:100%;border-radius:8px;box-shadow:0 4px 20px rgba(0,0,0,.5)}</style>
      </head><body>${items}</body></html>`
    const pageBlob = new Blob([html], { type: 'text/html' })
    const pageUrl = URL.createObjectURL(pageBlob)
    if (win && !win.closed) {
      win.location.replace(pageUrl)
    } else {
      window.open(pageUrl, '_blank')
    }
  } catch {
    cerrarWinSiVacia()
    showNotification('Error al cargar evidencia.', 'error')
  }
}

// ─── Modal: Editar inspección (admin) ────────────────────────────────────────
let _inspEditCache = null
let _desvioEditCount = 0

async function abrirModalEditarInsp(id) {
  try {
    // Obtener la inspección puntual por ID (no depende del listado paginado)
    const insp = await apiFetch(`/inspecciones/${id}`)
    if (!insp?._id) { showNotification('Inspección no encontrada.', 'error'); return }
    _inspEditCache = insp
    _desvioEditCount = 0

    document.getElementById('ei-insp-id').value = id
    document.getElementById('ei-estacion').value = insp.estacion || ''
    document.getElementById('ei-fecha').value = toLocalISODate(insp.fecha || insp.createdAt)
    document.getElementById('ei-observaciones').value = insp.observacionesGenerales || ''
    document.getElementById('ei-desvios-nuevos').innerHTML = ''

    const tipo = insp.archivoNombre === 'Verificación manual'
      ? '✏ Manual'
      : (insp.archivoNombre?.startsWith('Formulario digital:') ? '📋 Formulario' : '🤖 IA')
    document.getElementById('ei-titulo-sub').textContent =
      `${tipo} · ${insp.estacion} · ${formatDate(insp.fecha || insp.createdAt)}`

    // Mostrar desvíos ya existentes
    const cont = document.getElementById('ei-desvios-existentes')
    const devs = insp.desviosGenerados || []
    if (!devs.length) {
      cont.innerHTML = '<p style="font-size:12px;color:var(--text-secondary)">Sin desvíos registrados.</p>'
    } else {
      cont.innerHTML = devs.map(d =>
        `<div style="padding:8px 12px;background:#FEF3C7;border-radius:8px;font-size:12px">
          <strong>${escHtml(d.codigoEquipo || '')}</strong>
          <span style="color:var(--text-secondary);margin-left:6px">Estado: ${d.estado}</span>
        </div>`
      ).join('')
    }

    // Cargar ítems del plan para la estación de esta inspección
    const equipoSel = document.getElementById('ei-equipo-select')
    equipoSel.innerHTML = '<option value="">— Sin tipo de instalación —</option>'
    try {
      const anio   = new Date().getFullYear()
      const params = new URLSearchParams({ anio, estacion: insp.estacion })
      const planItems = await apiFetch('/plan?' + params)
      for (const item of (planItems || [])) {
        const opt = document.createElement('option')
        opt.value = item._id
        opt.textContent = `${item.equipo}${item.codigoPrefix ? ' (' + item.codigoPrefix + ')' : ''}`
        if (insp.planItemId === item._id || String(insp.planItemId) === String(item._id)) opt.selected = true
        equipoSel.appendChild(opt)
      }
    } catch { /* silencioso */ }

    document.getElementById('modal-editar-insp').style.display = 'flex'
  } catch (err) { showNotification('Error: ' + err.message, 'error') }
}

function cerrarModalEditarInsp() {
  document.getElementById('modal-editar-insp').style.display = 'none'
  _inspEditCache = null
}

function agregarDesvioEdicionInsp() {
  const idx  = _desvioEditCount++
  const cont = document.getElementById('ei-desvios-nuevos')
  const sel  = document.getElementById('ei-equipo-select')
  const selectedCodigo = sel?.value || ''
  const selectedDesc   = sel?.options[sel.selectedIndex]?.text?.split(' — ')[1] || ''
  const div  = document.createElement('div')
  div.style.cssText = 'background:#F8FAFC;border:1px solid #E0E5F2;border-radius:10px;padding:12px;display:flex;flex-direction:column;gap:8px'
  div.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center">
      <span style="font-size:12px;font-weight:600;color:var(--text-secondary)">Nuevo desvío</span>
      <button type="button" class="btn-icon-sm" style="color:var(--danger-color)" onclick="this.closest('div[data-idx]').remove()">✕</button>
    </div>
    <div class="form-row" style="gap:8px">
      <input class="ei-dv-codigo" placeholder="Código equipo (ej: CC 03)" value="${escHtml(selectedCodigo)}" style="flex:1;font-size:13px;padding:7px 10px;border-radius:8px;border:1px solid #E0E5F2">
      <input class="ei-dv-desc" placeholder="Descripción del equipo" value="${escHtml(selectedDesc)}" style="flex:2;font-size:13px;padding:7px 10px;border-radius:8px;border:1px solid #E0E5F2">
    </div>
    <textarea class="ei-dv-obs" rows="2" placeholder="Descripción del desvío / falla observada" style="font-size:13px;padding:7px 10px;border-radius:8px;border:1px solid #E0E5F2;resize:vertical"></textarea>
    <input class="ei-dv-accion" placeholder="Acción a implementar" style="font-size:13px;padding:7px 10px;border-radius:8px;border:1px solid #E0E5F2">
    <div class="form-row" style="gap:8px">
      <div class="form-group" style="flex:1;margin:0">
        <label style="font-size:12px">Fecha estimada</label>
        <input type="date" class="ei-dv-fecha" style="font-size:13px;padding:7px 10px;border-radius:8px;border:1px solid #E0E5F2;width:100%">
      </div>
    </div>`
  div.setAttribute('data-idx', idx)
  cont.appendChild(div)
}

async function guardarEdicionInsp() {
  const id            = document.getElementById('ei-insp-id').value
  const fecha         = document.getElementById('ei-fecha').value
  const observaciones = document.getElementById('ei-observaciones').value.trim()

  const desviosNuevos = []
  for (const div of document.querySelectorAll('#ei-desvios-nuevos [data-idx]')) {
    const codigo = div.querySelector('.ei-dv-codigo')?.value?.trim()
    const desc   = div.querySelector('.ei-dv-desc')?.value?.trim()
    const obs    = div.querySelector('.ei-dv-obs')?.value?.trim()
    const accion = div.querySelector('.ei-dv-accion')?.value?.trim()
    const fechaD = div.querySelector('.ei-dv-fecha')?.value
    if (!obs || !accion || !fechaD) { showNotification('Completá todos los campos del desvío.', 'error'); return }
    desviosNuevos.push({
      codigoEquipo: codigo || _inspEditCache?.estacion || '',
      descripcionEquipo: desc || '',
      observacionFalla: obs,
      descripcionDesvio: obs,
      accionImplementar: accion,
      fechaEstimadaEjecucion: fechaD
    })
  }

  const btn = document.getElementById('ei-btn-guardar')
  if (btn) { btn.disabled = true; btn.textContent = 'Guardando...' }
  try {
    const planItemId = document.getElementById('ei-equipo-select')?.value || null
    await apiFetch(`/inspecciones/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ fecha, observacionesGenerales: observaciones, planItemId, desviosNuevos })
    })
    const msgs = ['Verificación actualizada.']
    if (desviosNuevos.length) msgs.push(`${desviosNuevos.length} desvío(s) agregado(s).`)
    showNotification(msgs.join(' '), 'success')
    cerrarModalEditarInsp()
    loadRepositorio()
    loadKpis()
    loadCumplimiento()
    if (document.getElementById('view-detalle-cumpl')?.style.display !== 'none') loadDetalleCumpl()
  } catch (err) { showNotification('Error: ' + err.message, 'error') }
  finally { if (btn) { btn.disabled = false; btn.textContent = 'Guardar cambios' } }
}

async function eliminarInspeccion(id) {
  if (!confirm('¿Eliminar esta verificación? Se quitará del ejecutado y no se puede deshacer.')) return
  try {
    await apiFetch(`/inspecciones/${id}`, { method: 'DELETE' })
    showNotification('Verificación eliminada.', 'success')
    loadRepositorio()
    loadCumplimiento()
    loadKpis()
    if (document.getElementById('view-detalle-cumpl')?.style.display !== 'none') loadDetalleCumpl()
  } catch (err) { showNotification('Error: ' + err.message, 'error') }
}

// ─── Utilidades ───────────────────────────────────────────────────────────────
const _TZ = { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', year: 'numeric' }
function formatDate(dateStr) {
  if (!dateStr) return '—'
  try { return new Date(dateStr).toLocaleDateString('es-AR', _TZ) }
  catch { return dateStr }
}
// Devuelve YYYY-MM-DD en hora Argentina (para value de <input type="date">)
function toLocalISODate(dateStr) {
  if (!dateStr) return ''
  try { return new Date(dateStr).toLocaleDateString('sv-SE', { timeZone: 'America/Argentina/Buenos_Aires' }) }
  catch { return '' }
}
function escHtml(str) { return (str || '').replace(/'/g, "\\'").replace(/"/g, '&quot;') }

// ─── Sidebar móvil ────────────────────────────────────────────────────────────
function toggleSidebar() {
  const sidebar  = document.getElementById('sidebar')
  const overlay  = document.getElementById('sidebar-overlay')
  const isOpen   = sidebar.classList.contains('open')
  sidebar.classList.toggle('open', !isOpen)
  overlay.classList.toggle('open', !isOpen)
}
function cerrarSidebar() {
  document.getElementById('sidebar')?.classList.remove('open')
  document.getElementById('sidebar-overlay')?.classList.remove('open')
}

// ─── Formularios Digitales ────────────────────────────────────────────────────
let formulariosCache = {}
let fmPlanItemsCache = []
let fmImagenesExistentes = []

function getLinkFormulario(slug) {
  return `${window.location.origin}/form.html?id=${encodeURIComponent(slug)}`
}

async function loadFormularios() {
  const lista = document.getElementById('formularios-lista')
  if (!lista) return
  lista.innerHTML = '<p class="empty-state">Cargando...</p>'
  const estacion = document.getElementById('form-filtro-estacion')?.value || ''
  const params = new URLSearchParams()
  if (estacion) params.append('estacion', estacion)
  try {
    const forms = await apiFetch('/formularios' + (params.toString() ? '?' + params : ''))
    if (!forms) return
    formulariosCache = {}
    forms.forEach(f => { formulariosCache[f._id] = f })
    if (!forms.length) {
      lista.innerHTML = '<div class="empty-state-card"><p>No hay formularios creados todavía. Hacé clic en <strong>+ Nuevo Formulario</strong> para generar uno y obtener el link para supervisores.</p></div>'
      return
    }
    lista.innerHTML = `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(310px,1fr));gap:14px">` + forms.map(f => {
      const link = getLinkFormulario(f.slug)
      const planTxt = f.planItemId?.equipo ? `${f.planItemId.equipo}` : 'Sin vincular al plan'
      const secCount = (f.secciones || []).length
      return `
        <div style="border:1px solid #E0E5F2;border-radius:14px;padding:16px;background:var(--surface-color);display:flex;flex-direction:column;gap:10px">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
            <div>
              <strong style="font-size:14.5px;color:var(--text-primary)">${escHtml(f.titulo)}</strong>
              ${f.codigoRegistro ? `<div style="font-size:11.5px;color:var(--text-secondary);font-style:italic;margin-top:2px">${escHtml(f.codigoRegistro)}</div>` : ''}
            </div>
            <span style="background:var(--primary-light);color:var(--primary-color);padding:3px 9px;border-radius:999px;font-size:11px;font-weight:600;white-space:nowrap">${escHtml(f.estacion)}</span>
          </div>
          <div style="font-size:12.5px;color:var(--text-secondary);display:flex;flex-direction:column;gap:3px">
            <span><strong>Plan vinculado:</strong> ${escHtml(planTxt)}</span>
            <span><strong>Secciones:</strong> ${secCount} · <strong>Respuestas:</strong> ${f.respuestasCount || 0}</span>
          </div>
          <div style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:8px;padding:6px 9px;font-size:11.5px;color:var(--text-secondary);word-break:break-all">${escHtml(link)}</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:auto">
            <button class="btn-primary btn-sm" onclick="copiarLinkFormulario('${f.slug}')">📋 Copiar link</button>
            <a class="btn-secondary btn-sm" href="${link}" target="_blank" style="text-decoration:none">↗ Abrir</a>
            <button class="btn-secondary btn-sm" onclick="abrirModalFormulario('${f._id}')">✏ Editar</button>
            <button class="btn-secondary btn-sm" style="color:var(--danger-color)" onclick="eliminarFormulario('${f._id}')">✕</button>
          </div>
        </div>`
    }).join('') + `</div>`
  } catch (err) {
    lista.innerHTML = `<p class="empty-state" style="color:var(--danger-color)">Error: ${escHtml(err.message)}</p>`
  }
}

async function copiarLinkFormulario(slug) {
  const link = getLinkFormulario(slug)
  try {
    await navigator.clipboard.writeText(link)
    showNotification('Link copiado al portapapeles. Ya podés pasárselo a los supervisores.')
  } catch {
    prompt('Copiá este link para los supervisores:', link)
  }
}

function toggleOpcionesEstacionBuilder() {
  const chk  = document.getElementById('fm-elegir-peaje')?.checked
  const wrap = document.getElementById('fm-opciones-estacion-wrap')
  if (wrap) wrap.style.display = chk ? 'block' : 'none'
}

async function abrirModalFormulario(id = null) {
  document.getElementById('form-builder').reset()
  document.getElementById('fm-id').value = id || ''
  document.getElementById('fm-secciones-container').innerHTML = ''
  document.getElementById('fm-imagenes-existentes').innerHTML = ''
  fmImagenesExistentes = []

  if (id && formulariosCache[id]) {
    const f = formulariosCache[id]
    document.getElementById('modal-formulario-titulo').textContent = 'Editar Formulario Digital'
    document.getElementById('fm-estacion').value = f.estacion
    document.getElementById('fm-titulo').value   = f.titulo || ''
    document.getElementById('fm-codigo').value   = f.codigoRegistro || ''
    document.getElementById('fm-desc').value     = f.descripcion || ''
    document.getElementById('fm-elegir-peaje').checked = Boolean(f.permitirElegirEstacion)
    const opsEst = Array.isArray(f.opcionesEstacion) ? f.opcionesEstacion : []
    document.querySelectorAll('#fm-opciones-estacion-grid input').forEach(c => {
      c.checked = opsEst.length ? opsEst.includes(c.value) : Boolean(f.permitirElegirEstacion)
    })
    toggleOpcionesEstacionBuilder()
    const subEl = document.getElementById('fm-subsectores')
    if (subEl) subEl.value = (f.opcionesSubsector || []).join('\n')
    const unoDiaEl = document.getElementById('fm-uno-por-dia')
    if (unoDiaEl) unoDiaEl.checked = Boolean(f.unoPorDiaPorEstacion)
    await cargarPlanItemsFormulario(f.planItemId?._id || f.planItemId || '')
    ;(f.secciones || []).forEach(sec => agregarSeccionBuilder(sec.tipo, sec))
    fmImagenesExistentes = (f.imagenesApoyo || []).map(i => ({ _id: i._id, titulo: i.titulo || i.nombre || 'Imagen' }))
    renderImagenesExistentesBuilder()
  } else {
    document.getElementById('modal-formulario-titulo').textContent = 'Nuevo Formulario Digital'
    document.querySelectorAll('#fm-opciones-estacion-grid input').forEach(c => { c.checked = true })
    toggleOpcionesEstacionBuilder()
    // Si el usuario tiene una única estación, pre-seleccionarla y cargar su plan
    const estSel = document.getElementById('fm-estacion')
    if (estSel.value) await cargarPlanItemsFormulario()
    agregarSeccionBuilder('checklist')
  }
  document.getElementById('modal-formulario').style.display = 'flex'
}

function cerrarModalFormulario() {
  document.getElementById('modal-formulario').style.display = 'none'
}

function renderImagenesExistentesBuilder() {
  const cont = document.getElementById('fm-imagenes-existentes')
  if (!cont) return
  if (!fmImagenesExistentes.length) { cont.innerHTML = ''; return }
  cont.innerHTML = fmImagenesExistentes.map((img, idx) => `
    <span style="display:inline-flex;align-items:center;gap:6px;background:#EEF2FF;color:#4318FF;padding:4px 10px;border-radius:999px;font-size:12px">
      🖼 ${escHtml(img.titulo)}
      <button type="button" style="background:none;border:none;color:#DC2626;cursor:pointer;font-weight:700" onclick="quitarImagenExistenteBuilder(${idx})">×</button>
    </span>`).join('')
}

function quitarImagenExistenteBuilder(idx) {
  fmImagenesExistentes.splice(idx, 1)
  renderImagenesExistentesBuilder()
}

async function cargarPlanItemsFormulario(selectedId = '') {
  const est = document.getElementById('fm-estacion')?.value
  const sel = document.getElementById('fm-plan-item')
  if (!sel) return
  if (!est) { sel.innerHTML = '<option value="">— Primero elegí estación —</option>'; fmPlanItemsCache = []; return }
  sel.innerHTML = '<option value="">Cargando ítems del plan...</option>'
  try {
    const anio = new Date().getFullYear()
    const items = await apiFetch(`/plan?estacion=${encodeURIComponent(est)}&anio=${anio}`)
    fmPlanItemsCache = items || []
    if (!fmPlanItemsCache.length) {
      sel.innerHTML = '<option value="">— Sin ítems cargados en el plan —</option>'
      return
    }
    sel.innerHTML = '<option value="">— Opcional: elegí equipo del plan —</option>' +
      fmPlanItemsCache.map(it => `<option value="${it._id}"${String(it._id) === String(selectedId) ? ' selected' : ''}>${escHtml(it.equipo)} (${it.unidades?.length || 0} unid · ${it.periodicidad})</option>`).join('')
  } catch {
    sel.innerHTML = '<option value="">— Error al cargar plan —</option>'
  }
}

function importarDesdePlanFormulario() {
  const pid = document.getElementById('fm-plan-item')?.value
  const item = fmPlanItemsCache.find(i => String(i._id) === String(pid))
  if (!item) { showNotification('Primero seleccioná un equipo del Plan de Mantenimiento.', 'error'); return }
  const est = document.getElementById('fm-estacion')?.value || item.estacion
  const titInput = document.getElementById('fm-titulo')
  if (!titInput.value.trim()) titInput.value = `${item.equipo} (${est})`
  const cont = document.getElementById('fm-secciones-container')
  cont.innerHTML = ''
  agregarSeccionBuilder('checklist', {
    titulo:    item.equipo,
    unidades:  item.unidades?.length ? item.unidades : [`${item.equipo} 01`],
    elementos: item.tareas?.length ? item.tareas : ['Estado general']
  })
  showNotification('Unidades y tareas importadas desde el Plan de Mantenimiento.')
}

function agregarSeccionBuilder(tipo = 'checklist', data = null) {
  const cont = document.getElementById('fm-secciones-container')
  const card = document.createElement('div')
  card.className = 'fm-sec-item'
  card.dataset.tipo = tipo
  card.style.cssText = 'border:1px solid #CBD5E1;border-radius:10px;padding:12px;background:#F8FAFC;display:flex;flex-direction:column;gap:8px'

  const tituloVal = data?.titulo || ''
  if (tipo === 'checklist') {
    const unidadesVal  = (data?.unidades  || []).join('\n')
    const elementosVal = (data?.elementos || []).join('\n')
    card.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center">
        <strong style="font-size:12.5px;color:var(--primary-color)">☑ Sección Checklist (Unidades × Elementos)</strong>
        <button type="button" class="btn-secondary btn-sm" style="color:var(--danger-color)" onclick="this.closest('.fm-sec-item').remove()">Quitar</button>
      </div>
      <input type="text" class="fm-sec-titulo" placeholder="Título de sección (ej: Cabinas de peaje o Elementos de vía)" value="${escHtml(tituloVal)}" required>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
        <div>
          <label style="font-size:11.5px;font-weight:600;display:block;margin-bottom:4px">Unidades (una por línea)</label>
          <textarea class="fm-sec-unidades" rows="4" placeholder="Cabina de peaje 01&#10;Cabina de peaje 02&#10;Cabina de peaje 03" style="width:100%;font-size:12.5px">${escHtml(unidadesVal)}</textarea>
        </div>
        <div>
          <label style="font-size:11.5px;font-weight:600;display:block;margin-bottom:4px">Elementos a verificar (uno por línea)</label>
          <textarea class="fm-sec-elementos" rows="4" placeholder="Puertas&#10;Ventanas&#10;Luminarias&#10;Limpieza" style="width:100%;font-size:12.5px">${escHtml(elementosVal)}</textarea>
        </div>
      </div>`
  } else {
    const preguntasVal = (data?.preguntas || []).join('\n')
    card.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center">
        <strong style="font-size:12.5px;color:#0F766E">◉ Sección Matriz Sí / No</strong>
        <button type="button" class="btn-secondary btn-sm" style="color:var(--danger-color)" onclick="this.closest('.fm-sec-item').remove()">Quitar</button>
      </div>
      <input type="text" class="fm-sec-titulo" placeholder="Título de sección (ej: Luz de marquesina - Apoyo imagen 2)" value="${escHtml(tituloVal)}" required>
      <div>
        <label style="font-size:11.5px;font-weight:600;display:block;margin-bottom:4px">Ítems / Preguntas Sí-No (una por línea)</label>
        <textarea class="fm-sec-preguntas" rows="4" placeholder="Luz 1&#10;Luz 2&#10;Luz 3" style="width:100%;font-size:12.5px">${escHtml(preguntasVal)}</textarea>
      </div>`
  }
  cont.appendChild(card)
}

document.getElementById('form-builder')?.addEventListener('submit', async e => {
  e.preventDefault()
  const id       = document.getElementById('fm-id').value
  const estacion = document.getElementById('fm-estacion').value
  const titulo   = document.getElementById('fm-titulo').value.trim()
  const btn      = document.getElementById('fm-btn-guardar')

  const splitLines = str => (str || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean)
  const secciones = Array.from(document.querySelectorAll('#fm-secciones-container .fm-sec-item')).map(el => {
    const tipo   = el.dataset.tipo
    const secTit = el.querySelector('.fm-sec-titulo')?.value.trim() || titulo
    if (tipo === 'checklist') {
      return {
        titulo:    secTit,
        tipo:      'checklist',
        unidades:  splitLines(el.querySelector('.fm-sec-unidades')?.value),
        elementos: splitLines(el.querySelector('.fm-sec-elementos')?.value)
      }
    }
    return {
      titulo:    secTit,
      tipo:      'sino',
      preguntas: splitLines(el.querySelector('.fm-sec-preguntas')?.value)
    }
  }).filter(s => (s.tipo === 'checklist' ? (s.unidades.length && s.elementos.length) : s.preguntas.length))

  if (!secciones.length) {
    showNotification('Agregá al menos una sección con unidades/elementos o preguntas.', 'error')
    return
  }

  const permitirElegirEstacion = document.getElementById('fm-elegir-peaje').checked
  const elegidas = Array.from(document.querySelectorAll('#fm-opciones-estacion-grid input:checked')).map(c => c.value)
  const unoPorDiaPorEstacion   = Boolean(document.getElementById('fm-uno-por-dia')?.checked)
  const datos = {
    titulo,
    codigoRegistro:         document.getElementById('fm-codigo').value.trim(),
    descripcion:            document.getElementById('fm-desc').value.trim(),
    estacion,
    permitirElegirEstacion,
    opcionesEstacion:       permitirElegirEstacion ? (elegidas.length ? elegidas : ['Samborombón','Maipú','La Huella','Madariaga','Mar Chiquita','Berazategui','Bernal','Dock Sud','Hudson','Quilmes']) : [],
    opcionesSubsector:      splitLines(document.getElementById('fm-subsectores')?.value),
    unoPorDiaPorEstacion,
    planItemId:             document.getElementById('fm-plan-item').value || null,
    secciones,
    mantenerImagenesIds:    fmImagenesExistentes.map(i => i._id)
  }

  const fd = new FormData()
  fd.append('datos', JSON.stringify(datos))
  const files = document.getElementById('fm-imagenes')?.files || []
  for (const f of files) fd.append('imagenesApoyo', f)

  try {
    if (btn) { btn.disabled = true; btn.textContent = 'Guardando...' }
    const headers = {}
    const t = getToken()
    if (t) headers['Authorization'] = `Bearer ${t}`
    const url    = id ? `${API_URL}/formularios/${id}` : `${API_URL}/formularios`
    const method = id ? 'PUT' : 'POST'
    const res    = await fetch(url, { method, headers, body: fd })
    if (res.status === 401) {
      cerrarSesion()
      throw new Error('Sesión expirada. Volvé a iniciar sesión.')
    }
    const out    = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(out.error || `Error ${res.status}`)

    showNotification(id ? 'Formulario actualizado.' : 'Formulario creado. ¡Ya podés copiar el link!')
    cerrarModalFormulario()
    loadFormularios()
  } catch (err) {
    showNotification('Error: ' + err.message, 'error')
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Guardar Formulario' }
  }
})

async function eliminarFormulario(id) {
  const f = formulariosCache[id]
  if (!confirm(`¿Eliminar el formulario "${f?.titulo || ''}"? El link dejará de funcionar.`)) return
  try {
    await apiFetch(`/formularios/${id}`, { method: 'DELETE' })
    showNotification('Formulario eliminado.')
    loadFormularios()
  } catch (err) { showNotification('Error: ' + err.message, 'error') }
}

// ─── Indisposición de Vías ────────────────────────────────────────────────────
const VIAS_POR_ESTACION = {
  'Samborombón':  ['Via 51','Via 52','Via 53','Via 54','Via 55','Via 56','Via 57','Via 58','Via 06','Via 07','Via 08','Via 09','Via 10','Via 11','Via 12','Via 13'],
  'Maipú':        ['Via 55','Via 56','Via 57','Via 58','Via 59','Via 60','Via 01','Via 02','Via 03','Via 04','Via 05','Via 06'],
  'Mar Chiquita': ['Via 01','Via 02','Via 53','Via 54'],
  'Madariaga':    ['Via 51','Via 52','Via 03','Via 04'],
  'La Huella':    ['Via 51','Via 52','Via 53','Via 54','Via 55','Via 56','Via 06','Via 07','Via 08','Via 09','Via 10','Via 11']
}
const VIAS_DEFAULT = ['Via 01','Via 02','Via 03','Via 04','Via 05','Via 06','Via 07','Via 08','Via 09','Via 10']
let indispCache = {}

function horaActualAR() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit', hour12: false
  }).format(new Date())
  return parts.slice(0, 5)
}

function formatFechaHoraAR(dateStr) {
  if (!dateStr) return '—'
  try {
    return new Date(dateStr).toLocaleString('es-AR', {
      timeZone: 'America/Argentina/Buenos_Aires',
      day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'
    })
  } catch { return dateStr }
}

function formatDuracionMin(min) {
  if (min === null || min === undefined) return '—'
  const h = Math.floor(min / 60)
  const m = min % 60
  if (h === 0) return `${m} min`
  return `${h}h ${String(m).padStart(2, '0')}m`
}

async function loadBadgePendientes() {
  try {
    const desvios = await apiFetch('/desvios/pendientes')
    const badge = document.getElementById('badge-pendientes')
    if (badge && Array.isArray(desvios)) {
      badge.textContent = desvios.length
      badge.style.display = desvios.length > 0 ? 'inline-flex' : 'none'
    }
  } catch (_) {}
}

async function loadBadgeIndisposiciones() {
  try {
    const r = await apiFetch('/indisposiciones/abiertas/count')
    const badge = document.getElementById('badge-indisposiciones')
    if (badge && r) {
      badge.textContent = r.count
      badge.style.display = r.count > 0 ? 'inline-flex' : 'none'
    }
  } catch (_) {}
}

async function loadIndisposiciones() {
  const abLista   = document.getElementById('indisp-abiertas-lista')
  const histLista = document.getElementById('indisp-historial-lista')
  if (!abLista || !histLista) return
  abLista.innerHTML   = '<p class="empty-state">Cargando...</p>'
  histLista.innerHTML = '<p class="empty-state">Cargando...</p>'

  const estacion = document.getElementById('indisp-filtro-estacion')?.value || ''
  const estado   = document.getElementById('indisp-filtro-estado')?.value   || ''
  const desde    = document.getElementById('indisp-mes-desde')?.value       || ''
  const hasta    = document.getElementById('indisp-mes-hasta')?.value       || ''

  const paramsHist = new URLSearchParams()
  if (estacion) paramsHist.append('estacion', estacion)
  if (estado)   paramsHist.append('estado',   estado)
  if (desde)    paramsHist.append('desde',    desde)
  if (hasta)    paramsHist.append('hasta',    hasta)

  const paramsAb = new URLSearchParams({ estado: 'Abierta' })
  if (estacion) paramsAb.append('estacion', estacion)

  try {
    const [abiertas, historial] = await Promise.all([
      apiFetch('/indisposiciones?' + paramsAb),
      apiFetch('/indisposiciones?' + paramsHist)
    ])
    if (!abiertas || !historial) return

    indispCache = {}
    ;[...abiertas, ...historial].forEach(it => { indispCache[it._id] = it })

    // KPIs
    const cerradas = historial.filter(i => i.estado === 'Cerrada')
    const totalMin = cerradas.reduce((acc, i) => acc + (i.duracionMinutos || 0), 0)
    setText('kpi-indisp-abiertas', abiertas.length)
    setText('kpi-indisp-cerradas', cerradas.length)
    setText('kpi-indisp-tiempo',   totalMin > 0 ? formatDuracionMin(totalMin) : '0 min')
    loadBadgeIndisposiciones()

    // 1. Abiertas actualmente
    if (!abiertas.length) {
      abLista.innerHTML = '<div class="empty-state-card"><span style="font-size:2rem">✓</span><p>No hay vías indisponibles en este momento.</p></div>'
    } else {
      abLista.innerHTML = abiertas.map(it => {
        const elapsedMin = Math.max(0, Math.round((Date.now() - new Date(it.fechaInicio).getTime()) / 60000))
        const viasBadges = (it.vias || []).map(v => `<span style="background:#FEE2E2;color:#B91C1C;padding:2px 8px;border-radius:999px;font-size:11.5px;font-weight:700">${escHtml(v)}</span>`).join(' ')
        return `
          <div class="desvio-card" style="border:2px solid #EF4444;background:#FFF7F7">
            <div class="desvio-card-header">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <strong style="font-size:15px">${escHtml(it.estacion)}</strong>
                ${viasBadges}
              </div>
              <span style="background:#FEE2E2;color:#DC2626;padding:3px 10px;border-radius:999px;font-size:11px;font-weight:700">● EN CURSO · ${formatDuracionMin(elapsedMin)}</span>
            </div>
            <div class="desvio-card-body">
              <div class="desvio-dato"><span>Problemática</span><p>${escHtml(it.observacion)}</p></div>
              <div class="desvio-dato"><span>Inicio</span><p>${formatFechaHoraAR(it.fechaInicio)}</p></div>
              <div class="desvio-dato"><span>Responsable</span><p>${escHtml(it.nombreApellido)}${it.correo ? ' · ' + escHtml(it.correo) : ''}</p></div>
            </div>
            <div class="desvio-card-footer" style="display:flex;gap:8px;flex-wrap:wrap">
              <button class="btn-primary btn-sm" style="background:#16A34A" onclick="abrirModalCerrarIndisp('${it._id}')">✓ Cerrar Indisposición</button>
              <button class="btn-secondary btn-sm" onclick="imprimirComprobanteIndisp('${it._id}')">🖨 Comprobante</button>
            </div>
          </div>`
      }).join('')
    }

    // 2. Historial
    if (!historial.length) {
      histLista.innerHTML = '<div class="empty-state-card"><p>No hay registros de indisposición con los filtros seleccionados.</p></div>'
    } else {
      histLista.innerHTML = `<div style="overflow-x:auto"><table class="tabla-plan" style="width:100%">
        <thead><tr>
          <th>Inicio</th><th>Fin</th><th>Duración</th><th>Estación</th><th>Vías</th>
          <th>Problemática</th><th>Responsable</th><th style="text-align:center">Estado</th><th></th>
        </tr></thead>
        <tbody>${historial.map(it => {
          const isOpen = it.estado === 'Abierta'
          const badge = isOpen
            ? '<span style="background:#FEE2E2;color:#DC2626;padding:2px 8px;border-radius:10px;font-size:11px;font-weight:700">Abierta</span>'
            : '<span style="background:#DCFCE7;color:#16A34A;padding:2px 8px;border-radius:10px;font-size:11px;font-weight:700">Cerrada</span>'
          const dur = isOpen
            ? formatDuracionMin(Math.max(0, Math.round((Date.now() - new Date(it.fechaInicio).getTime()) / 60000))) + ' (en curso)'
            : formatDuracionMin(it.duracionMinutos)
          return `<tr>
            <td style="white-space:nowrap;font-size:12px">${formatFechaHoraAR(it.fechaInicio)}</td>
            <td style="white-space:nowrap;font-size:12px">${it.fechaFin ? formatFechaHoraAR(it.fechaFin) : '—'}</td>
            <td style="white-space:nowrap;font-size:12px;font-weight:600">${dur}</td>
            <td style="font-size:12px">${escHtml(it.estacion)}</td>
            <td style="font-size:12px;font-weight:600">${escHtml((it.vias || []).join(', '))}</td>
            <td style="font-size:12px">${escHtml(it.observacion)}${it.observacionCierre ? `<br><small style="color:var(--success-color)">Cierre: ${escHtml(it.observacionCierre)}</small>` : ''}</td>
            <td style="font-size:12px">${escHtml(it.nombreApellido)}</td>
            <td style="text-align:center">${badge}</td>
            <td style="white-space:nowrap;text-align:center">
              ${isOpen ? `<button class="btn-secondary btn-sm" style="color:#16A34A;margin-right:4px" onclick="abrirModalCerrarIndisp('${it._id}')">✓ Cerrar</button>` : ''}
              <button class="btn-icon-sm" onclick="imprimirComprobanteIndisp('${it._id}')" title="Ver / Imprimir registro">🖨</button>
              ${usuarioActual?.rol === 'admin' ? `<button class="btn-icon-sm" style="color:var(--danger-color)" onclick="eliminarIndisp('${it._id}')" title="Eliminar">✕</button>` : ''}
            </td>
          </tr>`
        }).join('')}</tbody>
      </table></div>`
    }
  } catch (err) {
    abLista.innerHTML = `<p class="empty-state" style="color:var(--danger-color)">Error: ${escHtml(err.message)}</p>`
    histLista.innerHTML = ''
  }
}

function renderViasCheckIndisp() {
  const est  = document.getElementById('ind-estacion')?.value || ''
  const grid = document.getElementById('ind-vias-grid')
  if (!grid) return
  if (!est) {
    grid.innerHTML = '<small style="color:var(--text-secondary)">Elegí primero una estación para ver sus vías.</small>'
    return
  }
  const vias = VIAS_POR_ESTACION[est] || VIAS_DEFAULT
  grid.innerHTML = vias.map(v => `
    <label class="check-item"><input type="checkbox" value="${escHtml(v)}"> ${escHtml(v)}</label>
  `).join('')
}

function abrirModalNuevaIndisp() {
  document.getElementById('form-abrir-indisp').reset()
  document.getElementById('ind-fecha').value       = toLocalISODate(new Date())
  document.getElementById('ind-hora-inicio').value = horaActualAR()
  document.getElementById('ind-nombre').value      = usuarioActual?.nombre || ''
  document.getElementById('ind-correo').value      = usuarioActual?.email  || ''
  // Si el filtro tiene estación seleccionada (o el usuario tiene 1 sola), pre-seleccionarla
  const filtroEst = document.getElementById('indisp-filtro-estacion')?.value
  const estSel    = document.getElementById('ind-estacion')
  if (filtroEst && estSel) estSel.value = filtroEst
  renderViasCheckIndisp()
  document.getElementById('modal-abrir-indisp').style.display = 'flex'
}

function cerrarModalNuevaIndisp() {
  document.getElementById('modal-abrir-indisp').style.display = 'none'
}

document.getElementById('form-abrir-indisp')?.addEventListener('submit', async e => {
  e.preventDefault()
  const vias = Array.from(document.querySelectorAll('#ind-vias-grid input:checked')).map(c => c.value)
  if (!vias.length) { showNotification('Seleccioná al menos una vía afectada.', 'error'); return }
  const btn = document.getElementById('ind-btn-abrir')
  const body = {
    estacion:       document.getElementById('ind-estacion').value,
    vias,
    fecha:          document.getElementById('ind-fecha').value,
    horaInicio:     document.getElementById('ind-hora-inicio').value,
    nombreApellido: document.getElementById('ind-nombre').value.trim(),
    correo:         document.getElementById('ind-correo').value.trim(),
    observacion:    document.getElementById('ind-obs').value.trim()
  }
  try {
    if (btn) { btn.disabled = true; btn.textContent = 'Registrando...' }
    await apiFetch('/indisposiciones', { method: 'POST', body: JSON.stringify(body) })
    showNotification('Indisposición de vía abierta.')
    cerrarModalNuevaIndisp()
    loadIndisposiciones()
  } catch (err) {
    showNotification('Error: ' + err.message, 'error')
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Abrir Indisposición' }
  }
})

function abrirModalCerrarIndisp(id) {
  const it = indispCache[id]
  if (!it) return
  const elapsedMin = Math.max(0, Math.round((Date.now() - new Date(it.fechaInicio).getTime()) / 60000))
  document.getElementById('ci-id').value        = id
  document.getElementById('ci-fecha-fin').value = toLocalISODate(new Date())
  document.getElementById('ci-hora-fin').value  = horaActualAR()
  document.getElementById('ci-obs').value       = ''
  document.getElementById('ci-info').innerHTML  = `
    <div><strong>${escHtml(it.estacion)}</strong> · Vías: <strong>${escHtml((it.vias || []).join(', '))}</strong></div>
    <div style="margin-top:4px;color:var(--text-secondary)"><strong>Inicio:</strong> ${formatFechaHoraAR(it.fechaInicio)} (hace ${formatDuracionMin(elapsedMin)})</div>
    <div style="margin-top:4px"><strong>Problemática:</strong> ${escHtml(it.observacion)}</div>`
  document.getElementById('modal-cerrar-indisp').style.display = 'flex'
}

function cerrarModalCerrarIndisp() {
  document.getElementById('modal-cerrar-indisp').style.display = 'none'
}

document.getElementById('form-cerrar-indisp')?.addEventListener('submit', async e => {
  e.preventDefault()
  const id  = document.getElementById('ci-id').value
  const btn = document.getElementById('ci-btn-guardar')
  const body = {
    fechaFin:          document.getElementById('ci-fecha-fin').value,
    horaFin:           document.getElementById('ci-hora-fin').value,
    observacionCierre: document.getElementById('ci-obs').value.trim()
  }
  try {
    if (btn) { btn.disabled = true; btn.textContent = 'Cerrando...' }
    await apiFetch(`/indisposiciones/${id}/cerrar`, { method: 'PUT', body: JSON.stringify(body) })
    showNotification('Indisposición de vía cerrada correctamente.')
    cerrarModalCerrarIndisp()
    loadIndisposiciones()
  } catch (err) {
    showNotification('Error: ' + err.message, 'error')
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '✓ Confirmar Cierre' }
  }
})

async function eliminarIndisp(id) {
  if (!confirm('¿Eliminar este registro de indisposición?')) return
  try {
    await apiFetch(`/indisposiciones/${id}`, { method: 'DELETE' })
    showNotification('Registro eliminado.')
    loadIndisposiciones()
  } catch (err) { showNotification('Error: ' + err.message, 'error') }
}

function imprimirComprobanteIndisp(id) {
  const it = indispCache[id]
  if (!it) return
  const html = `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><title>Indisposición de Vías — ${escHtml(it.estacion)}</title>
    <style>body{font-family:Arial,sans-serif;color:#1B2559;margin:28px}.box{max-width:760px;margin:0 auto;border:1px solid #CBD5E1;border-radius:10px;padding:24px}h1{font-size:19px;margin:0 0 4px}.sub{font-size:12px;color:#64748B;font-style:italic;margin-bottom:16px}.row{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:12px;font-size:13.5px}.lbl{font-size:11.5px;color:#64748B;font-weight:700;text-transform:uppercase}.val{margin-top:3px}.btn{background:#4318FF;color:#fff;border:none;padding:8px 16px;border-radius:8px;cursor:pointer;font-weight:700}@media print{.btn{display:none}}</style>
    </head><body><div class="box">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #4318FF;padding-bottom:12px;margin-bottom:16px">
        <div><div style="font-size:12px;font-weight:700;color:#4318FF">AUBASA · SISTEMA DE GESTIÓN INTEGRADO</div><h1>Indisposición de Vías (${escHtml(it.estacion)})</h1><div class="sub">Registro genérico digital PAU/05-A11.2 Rev 00</div></div>
        <button class="btn" onclick="window.print()">🖨 Imprimir / PDF</button>
      </div>
      <div class="row"><div><div class="lbl">Nombre y Apellido</div><div class="val">${escHtml(it.nombreApellido)}</div></div><div><div class="lbl">Correo</div><div class="val">${escHtml(it.correo || '—')}</div></div></div>
      <div class="row"><div><div class="lbl">Vías afectadas</div><div class="val"><strong>${escHtml((it.vias || []).join(', '))}</strong></div></div><div><div class="lbl">Estado</div><div class="val"><strong>${escHtml(it.estado)}</strong></div></div></div>
      <div class="row"><div><div class="lbl">Fecha y Hora de inicio</div><div class="val">${formatFechaHoraAR(it.fechaInicio)}</div></div><div><div class="lbl">Fecha y Hora final</div><div class="val">${it.fechaFin ? formatFechaHoraAR(it.fechaFin) : 'En curso'}</div></div></div>
      <div class="row"><div><div class="lbl">Duración total</div><div class="val"><strong>${it.duracionMinutos != null ? formatDuracionMin(it.duracionMinutos) : 'En curso'}</strong></div></div><div><div class="lbl">Cerrado por</div><div class="val">${escHtml(it.cerradoPor || '—')}</div></div></div>
      <div style="margin-top:12px;padding:12px;background:#F8FAFC;border-radius:8px;font-size:13.5px"><div class="lbl">Observación de la problemática</div><div class="val">${escHtml(it.observacion)}</div></div>
      ${it.observacionCierre ? `<div style="margin-top:10px;padding:12px;background:#F0FDF4;border-radius:8px;font-size:13.5px"><div class="lbl">Observación de cierre</div><div class="val">${escHtml(it.observacionCierre)}</div></div>` : ''}
    </div></body></html>`
  const w = window.open('', '_blank')
  if (w) { w.document.write(html); w.document.close() }
}

// ─── Init ─────────────────────────────────────────────────────────────────────
;(async function init() {
  const token   = localStorage.getItem('sgi_token')
  const usuario = localStorage.getItem('sgi_usuario')
  if (token && usuario) {
    try {
      usuarioActual = JSON.parse(usuario)
      // Refrescar permisos/sectores actuales desde el servidor
      const fresh = await apiFetch('/auth/me').catch(() => null)
      if (fresh && fresh._id) {
        usuarioActual = fresh
        localStorage.setItem('sgi_usuario', JSON.stringify(fresh))
      }
      if (getToken()) iniciarDashboard()
    } catch {
      mostrarLogin()
    }
  } else {
    mostrarLogin()
  }
})()
