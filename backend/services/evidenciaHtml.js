function escHtmlSrv(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function parseDateAR(str) {
  if (!str) return new Date()
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return new Date(str + 'T12:00:00-03:00')
  return new Date(str)
}

function fechaArgentinaYMD(date) {
  return new Date(date).toLocaleDateString('sv-SE', { timeZone: 'America/Argentina/Buenos_Aires' })
}

function generarEvidenciaHtml({ form, estacionFinal, subsector = null, nombre, email, fecha, equipos = [], detalleSecciones = [], observaciones }) {
  const fechaFmt   = parseDateAR(fecha).toLocaleDateString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', year: 'numeric' })
  const okCount    = equipos.filter(e => e.estado === 'correcto').length
  const fallaCount = equipos.filter(e => e.estado === 'falla').length

  let controlesOk = 0
  let controlesTotal = 0
  for (const sec of detalleSecciones) {
    if (sec.tipo === 'checklist') {
      for (const u of (sec.unidades || [])) {
        for (const it of (u.items || [])) {
          controlesTotal++
          if (it.ok) controlesOk++
        }
      }
    } else if (sec.tipo === 'sino') {
      for (const p of (sec.preguntas || [])) {
        controlesTotal++
        if (p.ok) controlesOk++
      }
    }
  }

  let bodyHtml = ''
  if (detalleSecciones.length > 0) {
    bodyHtml = detalleSecciones.map(sec => {
      if (sec.tipo === 'checklist') {
        const unitsHtml = (sec.unidades || []).map(u => {
          const items = u.items || []
          const okItems = items.filter(it => it.ok).length
          const badge = u.ok
            ? `<span class="badge-ok">✓ OK (${okItems}/${items.length})</span>`
            : `<span class="badge-falla">✕ FALLA (${okItems}/${items.length} OK)</span>`
          const itemsHtml = items.map((it, idx) => `
            <div class="ctrl-item ${it.ok ? 'ctrl-ok' : 'ctrl-falla'}">
              <span class="ctrl-name">${idx + 1}. ${escHtmlSrv(it.nombre)}</span>
              <span class="${it.ok ? 'st-ok' : 'st-falla'}">${it.ok ? '✓ OK' : '✕ FALLA'}</span>
            </div>`).join('')
          return `
            <div class="unit-card ${u.ok ? '' : 'unit-card-falla'}">
              <div class="unit-head">
                <strong>${escHtmlSrv(u.unidad)}</strong>
                ${badge}
              </div>
              ${u.obs ? `<div class="unit-obs"><strong>Observación:</strong> ${escHtmlSrv(u.obs)}</div>` : ''}
              <div class="ctrl-grid">${itemsHtml}</div>
            </div>`
        }).join('')
        return `
          <div class="sec-block">
            <h2 class="sec-title">${escHtmlSrv(sec.titulo)} <span class="sec-count">(${(sec.unidades || []).length} unidades)</span></h2>
            ${unitsHtml}
          </div>`
      }
      const pRows = (sec.preguntas || []).map((p, idx) => `
        <tr style="background:${p.ok ? (idx % 2 ? '#F8FAFC' : '#FFFFFF') : '#FEF2F2'}">
          <td>${idx + 1}</td>
          <td><strong>${escHtmlSrv(p.pregunta)}</strong></td>
          <td style="text-align:center;font-weight:700;color:${p.ok ? '#16A34A' : '#DC2626'}">${p.ok ? '✓ SÍ' : '✕ NO'}</td>
          <td>${escHtmlSrv(p.obs || '—')}</td>
        </tr>`).join('')
      return `
        <div class="sec-block">
          <h2 class="sec-title">${escHtmlSrv(sec.titulo)}</h2>
          <table>
            <thead><tr><th>#</th><th>Ítem / Pregunta</th><th style="text-align:center">Estado</th><th>Observación</th></tr></thead>
            <tbody>${pRows}</tbody>
          </table>
        </div>`
    }).join('')
  } else {
    const rows = equipos.map((e, idx) => `
      <tr style="background:${e.estado === 'falla' ? '#FEF2F2' : (idx % 2 ? '#F8FAFC' : '#FFFFFF')}">
        <td>${idx + 1}</td>
        <td><strong>${escHtmlSrv(e.codigo)}</strong></td>
        <td>${escHtmlSrv(e.descripcion || '')}</td>
        <td style="text-align:center;font-weight:700;color:${e.estado === 'falla' ? '#DC2626' : '#16A34A'}">${e.estado === 'falla' ? '✕ FALLA' : '✓ OK'}</td>
        <td>${escHtmlSrv(e.observacion || '—')}</td>
      </tr>`).join('')
    bodyHtml = `
      <table>
        <thead><tr><th>#</th><th>Unidad / Ítem</th><th>Sección</th><th style="text-align:center">Estado</th><th>Observación</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>`
  }

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <title>Evidencia — ${escHtmlSrv(form.titulo)}</title>
  <style>
    body { font-family: Arial, sans-serif; color: #1B2559; margin: 24px; background: #F4F7FE; }
    .sheet { max-width: 960px; margin: 0 auto; background: #fff; padding: 28px; border-radius: 12px; box-shadow: 0 2px 12px rgba(0,0,0,.06); }
    .top { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #4318FF; padding-bottom: 14px; margin-bottom: 18px; }
    h1 { font-size: 20px; margin: 0 0 4px; }
    .sub { font-size: 12px; color: #64748B; font-style: italic; }
    .meta { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 8px; padding: 12px; margin-bottom: 18px; font-size: 13px; }
    .sec-block { margin-top: 18px; }
    .sec-title { font-size: 15px; color: #1B2559; border-left: 4px solid #4318FF; padding-left: 10px; margin: 0 0 12px; }
    .sec-count { font-size: 12px; font-weight: 400; color: #64748B; }
    .unit-card { border: 1px solid #CBD5E1; border-radius: 8px; margin-bottom: 12px; overflow: hidden; break-inside: avoid; page-break-inside: avoid; }
    .unit-card-falla { border-color: #FCA5A5; }
    .unit-head { display: flex; justify-content: space-between; align-items: center; background: #F1F5F9; padding: 8px 12px; font-size: 13.5px; border-bottom: 1px solid #E2E8F0; }
    .unit-card-falla .unit-head { background: #FEF2F2; border-bottom-color: #FECACA; }
    .badge-ok { background: #DCFCE7; color: #166534; font-size: 11.5px; font-weight: 700; padding: 2px 9px; border-radius: 999px; }
    .badge-falla { background: #FEE2E2; color: #B91C1C; font-size: 11.5px; font-weight: 700; padding: 2px 9px; border-radius: 999px; }
    .unit-obs { padding: 6px 12px; background: #FFFBEB; border-bottom: 1px solid #FDE68A; font-size: 12px; color: #92400E; }
    .ctrl-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 1px; background: #E2E8F0; }
    .ctrl-item { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 6px 10px; font-size: 12.5px; background: #fff; }
    .ctrl-falla { background: #FEF2F2; }
    .ctrl-name { color: #1E293B; }
    .st-ok { color: #16A34A; font-weight: 700; white-space: nowrap; font-size: 12px; }
    .st-falla { color: #DC2626; font-weight: 700; white-space: nowrap; font-size: 12px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th { background: #1B2559; color: #fff; text-align: left; padding: 8px 10px; }
    td { padding: 8px 10px; border-bottom: 1px solid #E2E8F0; }
    .obs { margin-top: 16px; padding: 12px; background: #FFFBEB; border: 1px solid #FDE68A; border-radius: 8px; font-size: 13px; }
    .print-btn { background: #4318FF; color: #fff; border: none; padding: 8px 16px; border-radius: 8px; cursor: pointer; font-weight: 700; font-size: 13px; }
    @media print { body { background: #fff; margin: 0; } .sheet { box-shadow: none; padding: 0; } .print-btn { display: none; } }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="top">
      <div>
        <div style="font-weight:700;color:#4318FF;font-size:13px;margin-bottom:4px">AUBASA · SISTEMA DE GESTIÓN INTEGRADO</div>
        <h1>${escHtmlSrv(form.titulo)}</h1>
        ${form.codigoRegistro ? `<div class="sub">${escHtmlSrv(form.codigoRegistro)}</div>` : ''}
      </div>
      <button class="print-btn" onclick="window.print()">🖨 Imprimir / Guardar PDF</button>
    </div>
    <div class="meta">
      <div><strong>Estación / Sector:</strong><br>${escHtmlSrv(estacionFinal)}</div>
      ${subsector ? `<div><strong>Peaje / Sentido:</strong><br>${escHtmlSrv(subsector)}</div>` : ''}
      <div><strong>Fecha de verificación:</strong><br>${fechaFmt}</div>
      <div><strong>Responsable:</strong><br>${escHtmlSrv(nombre)}</div>
      <div><strong>Correo:</strong><br>${escHtmlSrv(email)}</div>
      <div><strong>Resultado:</strong><br><span style="color:#16A34A;font-weight:700">${okCount} OK</span> · <span style="color:#DC2626;font-weight:700">${fallaCount} Fallas</span>${controlesTotal > 0 ? `<br><small style="color:#64748B">${controlesOk}/${controlesTotal} controles OK</small>` : ''}</div>
    </div>
    ${bodyHtml}
    ${observaciones?.trim() ? `<div class="obs"><strong>Observaciones generales:</strong><br>${escHtmlSrv(observaciones.trim())}</div>` : ''}
  </div>
</body>
</html>`
}

function parsearFallaUnidad(observacion, elementos) {
  const faltantesSet = new Set()
  if (!observacion) return { faltantesSet, obsUnidad: null }

  const raw = String(observacion).trim()
  const prefixMatch = raw.match(/^Elementos con falla:\s*(.*)$/i)
  if (!prefixMatch) return { faltantesSet, obsUnidad: raw }

  const body   = prefixMatch[1]
  const obsIdx = body.lastIndexOf(' · Obs: ')
  const failStr   = obsIdx >= 0 ? body.slice(0, obsIdx).trim() : body.trim()
  const obsUnidad = obsIdx >= 0 ? body.slice(obsIdx + 8).trim() : null

  // Coincidir elementos largos primero para evitar cortes por comas dentro de un ítem
  const sorted = [...elementos].sort((a, b) => b.length - a.length)
  let remaining = failStr
  for (const el of sorted) {
    const safe = el.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const rx   = new RegExp(`(?:^|,\\s*)${safe}(?=,|$)`)
    if (rx.test(remaining)) {
      faltantesSet.add(el)
      remaining = remaining.replace(rx, '').replace(/^,\s*|,\s*$/g, '')
    }
  }

  return { faltantesSet, obsUnidad: obsUnidad || null }
}

function parseOperador(operador) {
  const s = String(operador || '').trim()
  const m = s.match(/^(.*?)\s*\(([^()]+@[^()]+)\)\s*$/)
  if (m) return { nombre: m[1].trim() || '—', email: m[2].trim() || '—' }
  return { nombre: s || '—', email: '—' }
}

// Reconstruye la evidencia detallada ítem por ítem para formularios cargados previamente
async function reconstruirEvidenciaFormularioHtml(insp, { Formulario, ItemPlan }) {
  const tituloForm = (insp.archivoNombre || '').replace(/^Formulario digital:\s*/i, '').trim()
  let form = null

  if (insp.formularioId) {
    form = await Formulario.findById(insp.formularioId).lean()
  }
  if (!form && insp.evidenciaNombre) {
    const mSlug = insp.evidenciaNombre.match(/^Registro_(.+)_\d{4}-\d{2}-\d{2}\.html$/i)
    if (mSlug) form = await Formulario.findOne({ slug: mSlug[1] }).lean()
  }
  if (!form && tituloForm) {
    form = await Formulario.findOne({ titulo: tituloForm }).lean()
  }

  const equipos = insp.equipos || []
  const usedIdx = new Set()

  function claimEquipo(codigo, secTitulo) {
    let idx = equipos.findIndex((e, i) => !usedIdx.has(i) && e.codigo === codigo && (!secTitulo || e.descripcion === secTitulo))
    if (idx < 0) idx = equipos.findIndex((e, i) => !usedIdx.has(i) && e.codigo === codigo)
    if (idx >= 0) {
      usedIdx.add(idx)
      return equipos[idx]
    }
    return null
  }

  const detalleSecciones = []

  if (form?.secciones?.length) {
    for (const sec of form.secciones) {
      if (sec.tipo === 'checklist') {
        const elementos = sec.elementos?.length ? sec.elementos : (insp.tareasVerificadas || [])
        const unidadesDetalle = []
        for (const unidad of (sec.unidades || [])) {
          const eq = claimEquipo(unidad, sec.titulo)
          if (!eq) continue
          const isOk = eq.estado === 'correcto'
          const { faltantesSet, obsUnidad } = isOk
            ? { faltantesSet: new Set(), obsUnidad: eq.observacion || null }
            : parsearFallaUnidad(eq.observacion, elementos)
          unidadesDetalle.push({
            unidad,
            ok:    isOk,
            obs:   obsUnidad,
            items: elementos.map(el => ({ nombre: el, ok: isOk || !faltantesSet.has(el) }))
          })
        }
        if (unidadesDetalle.length > 0 && elementos.length > 0) {
          detalleSecciones.push({ titulo: sec.titulo || form.titulo, tipo: 'checklist', unidades: unidadesDetalle })
        }
      } else if (sec.tipo === 'sino') {
        const preguntasDetalle = []
        for (const preg of (sec.preguntas || [])) {
          const eq = claimEquipo(preg, sec.titulo)
          if (!eq) continue
          const isOk = eq.estado === 'correcto'
          preguntasDetalle.push({ pregunta: preg, ok: isOk, obs: isOk ? null : (eq.observacion || null) })
        }
        if (preguntasDetalle.length > 0) {
          detalleSecciones.push({ titulo: sec.titulo || form.titulo, tipo: 'sino', preguntas: preguntasDetalle })
        }
      }
    }
  }

  // Fallback si el formulario fue eliminado o modificado: usar tareasVerificadas o ItemPlan
  if (usedIdx.size < equipos.length) {
    let elementosFallback = (insp.tareasVerificadas || []).filter(t => t && t !== tituloForm)
    if (!elementosFallback.length && insp.planItemId && ItemPlan) {
      const pi = await ItemPlan.findById(insp.planItemId).select('tareas').lean()
      if (pi?.tareas?.length) elementosFallback = pi.tareas
    }
    const porGrupo = new Map()
    equipos.forEach((eq, idx) => {
      if (usedIdx.has(idx)) return
      const key = eq.descripcion || tituloForm || 'Controles'
      if (!porGrupo.has(key)) porGrupo.set(key, [])
      porGrupo.get(key).push(eq)
    })

    if (elementosFallback.length > 0) {
      for (const [secTitulo, lista] of porGrupo.entries()) {
        detalleSecciones.push({
          titulo:   secTitulo,
          tipo:     'checklist',
          unidades: lista.map(eq => {
            const isOk = eq.estado === 'correcto'
            const { faltantesSet, obsUnidad } = isOk
              ? { faltantesSet: new Set(), obsUnidad: eq.observacion || null }
              : parsearFallaUnidad(eq.observacion, elementosFallback)
            return {
              unidad: eq.codigo,
              ok:     isOk,
              obs:    obsUnidad,
              items:  elementosFallback.map(el => ({ nombre: el, ok: isOk || !faltantesSet.has(el) }))
            }
          })
        })
      }
    }
  }

  const { nombre, email } = parseOperador(insp.operador)
  const fecha = fechaArgentinaYMD(insp.fecha || insp.createdAt)
  const formObj = form || { titulo: tituloForm || 'Registro de Verificación', codigoRegistro: '' }

  return generarEvidenciaHtml({
    form: formObj,
    estacionFinal: insp.estacion,
    subsector: insp.subsector || null,
    nombre,
    email,
    fecha,
    equipos,
    detalleSecciones,
    observaciones: insp.observacionesGenerales
  })
}

module.exports = {
  generarEvidenciaHtml,
  reconstruirEvidenciaFormularioHtml
}
