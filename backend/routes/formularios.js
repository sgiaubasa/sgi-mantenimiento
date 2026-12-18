const router     = require('express').Router()
const crypto     = require('crypto')
const multer     = require('multer')
const authMW     = require('../middleware/auth')
const Formulario = require('../models/Formulario')
const ItemPlan   = require('../models/ItemPlan')
const Inspeccion = require('../models/Inspeccion')
const Desvio     = require('../models/Desvio')

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.mimetype)) cb(null, true)
    else cb(new Error('Solo se permiten imágenes (JPG, PNG, WebP, GIF)'))
  }
})

function parseDate(str) {
  if (!str) return new Date()
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return new Date(str + 'T12:00:00-03:00')
  return new Date(str)
}

function normStr(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function esNombreOrdenYLimpieza(s) {
  return /orden\s*y\s*limpieza/i.test(normStr(s))
}

function fechaArgentinaYMD(date) {
  return new Date(date).toLocaleDateString('sv-SE', { timeZone: 'America/Argentina/Buenos_Aires' })
}

function fixNombre(str) {
  if (!str) return ''
  try {
    const fixed = Buffer.from(str, 'latin1').toString('utf8')
    if (fixed.includes('\uFFFD')) return str
    return fixed
  } catch {
    return str
  }
}

function crearSlug(titulo) {
  const base = (titulo || 'formulario')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36) || 'form'
  const rand = crypto.randomBytes(3).toString('hex')
  return `${base}-${rand}`
}

function esRestringido(u) {
  return u.rol !== 'admin' && !(u.estaciones || []).includes('Todas')
}

function escHtmlSrv(s) {
  return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')
}

function generarEvidenciaHtml({ form, estacionFinal, nombre, email, fecha, equipos, observaciones }) {
  const fechaFmt = parseDate(fecha).toLocaleDateString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', year: 'numeric' })
  const okCount    = equipos.filter(e => e.estado === 'correcto').length
  const fallaCount = equipos.filter(e => e.estado === 'falla').length
  const rows = equipos.map((e, idx) => `
    <tr style="background:${e.estado === 'falla' ? '#FEF2F2' : (idx % 2 ? '#F8FAFC' : '#FFFFFF')}">
      <td>${idx + 1}</td>
      <td><strong>${escHtmlSrv(e.codigo)}</strong></td>
      <td>${escHtmlSrv(e.descripcion || '')}</td>
      <td style="text-align:center;font-weight:700;color:${e.estado === 'falla' ? '#DC2626' : '#16A34A'}">${e.estado === 'falla' ? '✕ FALLA' : '✓ OK'}</td>
      <td>${escHtmlSrv(e.observacion || '—')}</td>
    </tr>`).join('')

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <title>Evidencia — ${escHtmlSrv(form.titulo)}</title>
  <style>
    body { font-family: Arial, sans-serif; color: #1B2559; margin: 24px; background: #F4F7FE; }
    .sheet { max-width: 900px; margin: 0 auto; background: #fff; padding: 28px; border-radius: 12px; box-shadow: 0 2px 12px rgba(0,0,0,.06); }
    .top { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #4318FF; padding-bottom: 14px; margin-bottom: 18px; }
    h1 { font-size: 20px; margin: 0 0 4px; }
    .sub { font-size: 12px; color: #64748B; font-style: italic; }
    .meta { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 10px; background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 8px; padding: 12px; margin-bottom: 18px; font-size: 13px; }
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
      <div><strong>Fecha de verificación:</strong><br>${fechaFmt}</div>
      <div><strong>Responsable:</strong><br>${escHtmlSrv(nombre)}</div>
      <div><strong>Correo:</strong><br>${escHtmlSrv(email)}</div>
      <div><strong>Resultado:</strong><br><span style="color:#16A34A;font-weight:700">${okCount} OK</span> · <span style="color:#DC2626;font-weight:700">${fallaCount} Fallas</span></div>
    </div>
    <table>
      <thead><tr><th>#</th><th>Unidad / Ítem</th><th>Sección</th><th style="text-align:center">Estado</th><th>Observación</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    ${observaciones?.trim() ? `<div class="obs"><strong>Observaciones generales:</strong><br>${escHtmlSrv(observaciones.trim())}</div>` : ''}
  </div>
</body>
</html>`
}

// ══════════════════════════════════════════════════════════════════════════════
// RUTAS PÚBLICAS (sin login — usadas por supervisores desde el link compartido)
// ══════════════════════════════════════════════════════════════════════════════

// GET /api/formularios/public/:slug
router.get('/public/:slug', async (req, res) => {
  try {
    const form = await Formulario.findOne({ slug: req.params.slug, activo: true })
      .populate('planItemId', 'equipo codigoPrefix periodicidad')
      .lean()
    if (!form) return res.status(404).json({ error: 'Formulario no encontrado o desactivado' })

    res.json({
      _id:                    form._id,
      slug:                   form.slug,
      titulo:                 form.titulo,
      codigoRegistro:         form.codigoRegistro,
      descripcion:            form.descripcion,
      estacion:               form.estacion,
      permitirElegirEstacion: form.permitirElegirEstacion,
      opcionesEstacion:       form.opcionesEstacion || [],
      planItem:               form.planItemId ? { _id: form.planItemId._id, equipo: form.planItemId.equipo } : null,
      secciones:              form.secciones || [],
      imagenesApoyo:          (form.imagenesApoyo || []).map(img => ({ _id: img._id, titulo: img.titulo || img.nombre || 'Imagen de apoyo' }))
    })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// GET /api/formularios/public/:slug/imagen/:imgId
router.get('/public/:slug/imagen/:imgId', async (req, res) => {
  try {
    const form = await Formulario.findOne({ slug: req.params.slug }).select('imagenesApoyo').lean()
    if (!form) return res.status(404).send('No encontrado')
    const img = (form.imagenesApoyo || []).find(i => i._id.toString() === req.params.imgId)
    if (!img?.data) return res.status(404).send('Imagen no encontrada')
    res.set('Content-Type', img.mimeType || 'image/png')
    res.set('Cache-Control', 'public, max-age=3600')
    res.send(img.data.buffer ? Buffer.from(img.data.buffer) : img.data)
  } catch (e) {
    res.status(500).send(e.message)
  }
})

// POST /api/formularios/public/:slug/responder
// Body: { nombre, email, fecha, estacionElegida?, respuestas: [...], observaciones? }
router.post('/public/:slug/responder', async (req, res) => {
  try {
    const form = await Formulario.findOne({ slug: req.params.slug, activo: true })
    if (!form) return res.status(404).json({ error: 'Formulario no encontrado o desactivado' })

    const { nombre, email, fecha, estacionElegida, respuestas = [], observaciones = '' } = req.body
    if (!nombre?.trim() || !email?.trim() || !fecha) {
      return res.status(400).json({ error: 'Nombre y apellido, correo y fecha son obligatorios.' })
    }

    const estacionFinal = (form.permitirElegirEstacion && estacionElegida)
      ? estacionElegida
      : form.estacion

    const fechaObj = parseDate(fecha)
    const ymdFecha = fechaArgentinaYMD(fechaObj)
    const anioFecha = Number(ymdFecha.slice(0, 4))

    // Obtener el ItemPlan vinculado correspondiente a la estación final y año
    // (soporta formularios multipunto donde el supervisor elige la estación de peaje)
    let planItem = null
    if (form.planItemId) {
      const baseItem = await ItemPlan.findById(form.planItemId).lean()
      if (baseItem) {
        if (baseItem.estacion === estacionFinal && baseItem.anio === anioFecha && baseItem.activo) {
          planItem = baseItem
        } else {
          const candidatos = await ItemPlan.find({ estacion: estacionFinal, anio: anioFecha, activo: true }).lean()
          const basePfx = (baseItem.codigoPrefix || '').trim().toUpperCase()
          const baseEqNorm = normStr(baseItem.equipo)
          planItem =
            (basePfx && candidatos.find(c => (c.codigoPrefix || '').trim().toUpperCase() === basePfx)) ||
            candidatos.find(c => normStr(c.equipo) === baseEqNorm) ||
            baseItem
        }
      }
    } else {
      const candidatos = await ItemPlan.find({ estacion: estacionFinal, anio: anioFecha, activo: true }).lean()
      const formTitNorm = normStr(form.titulo)
      planItem =
        candidatos.find(c => normStr(c.equipo) === formTitNorm) ||
        (esNombreOrdenYLimpieza(form.titulo) ? candidatos.find(c => esNombreOrdenYLimpieza(c.equipo)) : null) ||
        null
    }

    const esUnoPorDia =
      Boolean(form.unoPorDiaPorEstacion) ||
      esNombreOrdenYLimpieza(form.titulo) ||
      esNombreOrdenYLimpieza(planItem?.equipo)

    let yaComputadoHoy = false
    if (esUnoPorDia) {
      const inicioDia = new Date(`${ymdFecha}T00:00:00-03:00`)
      const finDia    = new Date(`${ymdFecha}T23:59:59.999-03:00`)
      const existentesHoy = await Inspeccion.find({
        estacion: estacionFinal,
        fecha: { $gte: inicioDia, $lte: finDia }
      }).select('archivoNombre formularioId planItemId equipos.descripcion').lean()

      const esOrden = esNombreOrdenYLimpieza(form.titulo) || esNombreOrdenYLimpieza(planItem?.equipo)
      yaComputadoHoy = existentesHoy.some(ex => {
        if (ex.formularioId && String(ex.formularioId) === String(form._id)) return true
        if (ex.archivoNombre === `Formulario digital: ${form.titulo}`) return true
        if (esOrden && (
          esNombreOrdenYLimpieza(ex.archivoNombre) ||
          (ex.equipos || []).some(eq => esNombreOrdenYLimpieza(eq.descripcion))
        )) return true
        return false
      })
    }

    const equipos = []
    const desviosACrear = []
    const tareasSet = new Set(planItem?.tareas || [])

    // Procesar cada sección según las respuestas recibidas
    for (let sIdx = 0; sIdx < (form.secciones || []).length; sIdx++) {
      const sec = form.secciones[sIdx]
      const respSec = respuestas[sIdx] || {}

      if (sec.tipo === 'checklist') {
        const unidades  = sec.unidades  || []
        const elementos = sec.elementos || []
        elementos.forEach(el => tareasSet.add(el))

        for (const unidad of unidades) {
          const marcados   = Array.isArray(respSec.porUnidad?.[unidad]) ? respSec.porUnidad[unidad] : []
          const obsUnidad  = (respSec.obsUnidad?.[unidad] || '').trim()
          const faltantes  = elementos.filter(el => !marcados.includes(el))

          if (faltantes.length === 0) {
            equipos.push({
              codigo:      unidad,
              descripcion: sec.titulo || form.titulo,
              estado:      'correcto',
              observacion: obsUnidad || null
            })
          } else {
            const detalleFalla = `Elementos con falla: ${faltantes.join(', ')}${obsUnidad ? ` · Obs: ${obsUnidad}` : ''}`
            equipos.push({
              codigo:      unidad,
              descripcion: sec.titulo || form.titulo,
              estado:      'falla',
              observacion: detalleFalla
            })
            desviosACrear.push({
              codigoEquipo:      unidad,
              descripcionEquipo: sec.titulo || planItem?.equipo || form.titulo,
              observacionFalla:  detalleFalla
            })
          }
        }
      } else if (sec.tipo === 'sino') {
        const preguntas = sec.preguntas || []
        for (let pIdx = 0; pIdx < preguntas.length; pIdx++) {
          const preg    = preguntas[pIdx]
          const valor   = respSec.porPregunta?.[pIdx] // 'si' | 'no'
          const obsPreg = (respSec.obsPregunta?.[pIdx] || '').trim()
          if (valor !== 'si' && valor !== 'no') {
            return res.status(400).json({ error: `Falta responder "${preg}" en "${sec.titulo}".` })
          }
          if (valor === 'si') {
            equipos.push({
              codigo:      preg,
              descripcion: sec.titulo || form.titulo,
              estado:      'correcto',
              observacion: null
            })
          } else {
            const detalleFalla = obsPreg || `Respuesta "No" en ${sec.titulo}: ${preg}`
            equipos.push({
              codigo:      preg,
              descripcion: sec.titulo || form.titulo,
              estado:      'falla',
              observacion: detalleFalla
            })
            desviosACrear.push({
              codigoEquipo:      preg,
              descripcionEquipo: sec.titulo || planItem?.equipo || form.titulo,
              observacionFalla:  detalleFalla
            })
          }
        }
      }
    }

    const tieneFallas = desviosACrear.length > 0
    if (tareasSet.size === 0 && form.titulo) tareasSet.add(form.titulo)

    // Generar documento HTML imprimible como evidencia auditable en Repositorio
    const evidenciaHtml = generarEvidenciaHtml({
      form,
      estacionFinal,
      nombre: nombre.trim(),
      email:  email.trim(),
      fecha,
      equipos,
      observaciones
    })
    const evidenciaBuffer = Buffer.from(evidenciaHtml, 'utf8')
    const evidenciaNombre = `Registro_${form.slug}_${fecha}.html`

    // 1. Registrar la Inspección para que figure como REALIZADO en el Plan de Mantenimiento
    const insp = await Inspeccion.create({
      estacion:               estacionFinal,
      planItemId:             planItem?._id || form.planItemId || null,
      formularioId:           form._id,
      operador:               `${nombre.trim()} (${email.trim()})`,
      fecha:                  fechaObj,
      archivoNombre:          `Formulario digital: ${form.titulo}`,
      equipos,
      tieneFallas,
      tareasVerificadas:      Array.from(tareasSet),
      observacionesGenerales: observaciones?.trim() || null,
      tipoVerificacion:       'Personal AUBASA',
      evidenciaNombre,
      evidenciaMimeType:      'text/html; charset=utf-8',
      evidenciaData:          evidenciaBuffer
    })

    // 2. Crear los Desvíos pendientes de completar por el Jefe de Estación
    const idsDesvios = []
    for (const d of desviosACrear) {
      const dev = await Desvio.create({
        codigoEquipo:           d.codigoEquipo,
        descripcionEquipo:      d.descripcionEquipo,
        observacionFalla:       d.observacionFalla,
        descripcionDesvio:      '',
        accionImplementar:      '',
        fechaEstimadaEjecucion: null,
        estado:                 'Pendiente',
        origenFormulario:       true,
        requiereCompletar:      true,
        reportadoPor:           nombre.trim(),
        reportadoEmail:         email.trim(),
        idInspeccionOrigen:     insp._id
      })
      idsDesvios.push(dev._id)
    }

    if (idsDesvios.length) {
      insp.desviosGenerados = idsDesvios
      await insp.save()
    }

    form.respuestasCount = (form.respuestasCount || 0) + 1
    await form.save()

    res.status(201).json({
      ok:               true,
      inspeccionId:     insp._id,
      totalEquipos:     equipos.length,
      fallasDetectadas: idsDesvios.length,
      yaComputadoHoy
    })
  } catch (e) {
    res.status(400).json({ error: e.message })
  }
})

// ══════════════════════════════════════════════════════════════════════════════
// RUTAS AUTENTICADAS (gestión de formularios dentro de la app)
// ══════════════════════════════════════════════════════════════════════════════

// GET /api/formularios
router.get('/', authMW, async (req, res) => {
  try {
    const { estacion } = req.query
    const filtro = {}
    if (esRestringido(req.usuario)) {
      const allowed = req.usuario.estaciones || []
      if (estacion && !allowed.includes(estacion)) return res.json([])
      filtro.estacion = estacion ? estacion : { $in: allowed }
    } else if (estacion) {
      filtro.estacion = estacion
    }

    const forms = await Formulario.find(filtro)
      .select('-imagenesApoyo.data')
      .populate('planItemId', 'equipo codigoPrefix estacion')
      .sort({ createdAt: -1 })
      .allowDiskUse(true)
      .lean()
    res.json(forms)
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// GET /api/formularios/:id
router.get('/:id', authMW, async (req, res) => {
  try {
    const form = await Formulario.findById(req.params.id)
      .select('-imagenesApoyo.data')
      .populate('planItemId', 'equipo codigoPrefix estacion')
      .lean()
    if (!form) return res.status(404).json({ error: 'Formulario no encontrado' })
    if (esRestringido(req.usuario) && !(req.usuario.estaciones || []).includes(form.estacion)) {
      return res.status(403).json({ error: 'Sin permiso para este sector' })
    }
    res.json(form)
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// POST /api/formularios
router.post('/', authMW, upload.array('imagenesApoyo', 10), async (req, res) => {
  try {
    let body = req.body
    if (req.body.datos) {
      try { body = JSON.parse(req.body.datos) } catch { return res.status(400).json({ error: 'JSON inválido en datos' }) }
    }

    const { titulo, codigoRegistro, descripcion, estacion, permitirElegirEstacion, opcionesEstacion, unoPorDiaPorEstacion, planItemId, secciones, titulosImagenes = [] } = body
    if (!titulo?.trim() || !estacion) {
      return res.status(400).json({ error: 'Título y estación/sector son obligatorios' })
    }
    if (esRestringido(req.usuario) && !(req.usuario.estaciones || []).includes(estacion)) {
      return res.status(403).json({ error: 'No tenés permiso para crear formularios en este sector' })
    }
    if (!Array.isArray(secciones) || secciones.length === 0) {
      return res.status(400).json({ error: 'Agregá al menos una sección al formulario' })
    }

    const imagenesApoyo = (req.files || []).map((f, idx) => ({
      titulo:   titulosImagenes[idx] || fixNombre(f.originalname),
      nombre:   fixNombre(f.originalname),
      mimeType: f.mimetype,
      data:     f.buffer
    }))

    const form = await Formulario.create({
      slug:                   crearSlug(titulo),
      titulo:                 titulo.trim(),
      codigoRegistro:         (codigoRegistro || '').trim(),
      descripcion:            (descripcion || '').trim() || undefined,
      estacion,
      permitirElegirEstacion: Boolean(permitirElegirEstacion),
      opcionesEstacion:       Array.isArray(opcionesEstacion) ? opcionesEstacion : [],
      unoPorDiaPorEstacion:   Boolean(unoPorDiaPorEstacion),
      planItemId:             planItemId || null,
      secciones,
      imagenesApoyo,
      creadoPor:              req.usuario._id
    })

    const out = form.toObject()
    out.imagenesApoyo = (out.imagenesApoyo || []).map(i => ({ _id: i._id, titulo: i.titulo, nombre: i.nombre }))
    res.status(201).json(out)
  } catch (e) {
    res.status(400).json({ error: e.message })
  }
})

// PUT /api/formularios/:id
router.put('/:id', authMW, upload.array('imagenesApoyo', 10), async (req, res) => {
  try {
    const form = await Formulario.findById(req.params.id)
    if (!form) return res.status(404).json({ error: 'Formulario no encontrado' })
    if (esRestringido(req.usuario) && !(req.usuario.estaciones || []).includes(form.estacion)) {
      return res.status(403).json({ error: 'Sin permiso para editar este formulario' })
    }

    let body = req.body
    if (req.body.datos) {
      try { body = JSON.parse(req.body.datos) } catch { return res.status(400).json({ error: 'JSON inválido en datos' }) }
    }

    const { titulo, codigoRegistro, descripcion, estacion, permitirElegirEstacion, opcionesEstacion, unoPorDiaPorEstacion, planItemId, secciones, activo, mantenerImagenesIds, titulosImagenes = [] } = body

    if (estacion && esRestringido(req.usuario) && !(req.usuario.estaciones || []).includes(estacion)) {
      return res.status(403).json({ error: 'Sin permiso para el sector seleccionado' })
    }

    if (titulo)                         form.titulo                 = titulo.trim()
    if (codigoRegistro !== undefined)   form.codigoRegistro         = codigoRegistro.trim()
    if (descripcion !== undefined)      form.descripcion            = descripcion.trim()
    if (estacion)                       form.estacion               = estacion
    if (permitirElegirEstacion !== undefined) form.permitirElegirEstacion = Boolean(permitirElegirEstacion)
    if (Array.isArray(opcionesEstacion)) form.opcionesEstacion      = opcionesEstacion
    if (unoPorDiaPorEstacion !== undefined) form.unoPorDiaPorEstacion = Boolean(unoPorDiaPorEstacion)
    if (planItemId !== undefined)       form.planItemId             = planItemId || null
    if (Array.isArray(secciones))       form.secciones              = secciones
    if (activo !== undefined)           form.activo                 = Boolean(activo)

    // Mantener solo las imágenes existentes seleccionadas y agregar nuevas si se subieron
    if (Array.isArray(mantenerImagenesIds)) {
      const keepSet = new Set(mantenerImagenesIds.map(String))
      form.imagenesApoyo = (form.imagenesApoyo || []).filter(img => keepSet.has(img._id.toString()))
    }
    if (req.files?.length) {
      req.files.forEach((f, idx) => {
        form.imagenesApoyo.push({
          titulo:   titulosImagenes[idx] || fixNombre(f.originalname),
          nombre:   fixNombre(f.originalname),
          mimeType: f.mimetype,
          data:     f.buffer
        })
      })
    }

    await form.save()
    const out = form.toObject()
    out.imagenesApoyo = (out.imagenesApoyo || []).map(i => ({ _id: i._id, titulo: i.titulo, nombre: i.nombre }))
    res.json(out)
  } catch (e) {
    res.status(400).json({ error: e.message })
  }
})

// DELETE /api/formularios/:id
router.delete('/:id', authMW, async (req, res) => {
  try {
    const form = await Formulario.findById(req.params.id)
    if (!form) return res.status(404).json({ error: 'Formulario no encontrado' })
    if (esRestringido(req.usuario) && !(req.usuario.estaciones || []).includes(form.estacion)) {
      return res.status(403).json({ error: 'Sin permiso para eliminar este formulario' })
    }
    await Formulario.findByIdAndDelete(req.params.id)
    res.json({ ok: true })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

module.exports = router
