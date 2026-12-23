const router     = require('express').Router()
const multer     = require('multer')
const authMW     = require('../middleware/auth')
const Inspeccion = require('../models/Inspeccion')
const Desvio     = require('../models/Desvio')
const ItemPlan   = require('../models/ItemPlan')
const Formulario = require('../models/Formulario')
const { analyzeDocument } = require('../services/visionAnalysis')
const { reconstruirEvidenciaFormularioHtml } = require('../services/evidenciaHtml')

const TIPOS_PERMITIDOS = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif']

// Parsea fechas YYYY-MM-DD como mediodía Argentina para evitar desfase UTC-3
function parseDate(str) {
  if (!str) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return new Date(str + 'T12:00:00-03:00')
  return new Date(str)
}

function parseStartOfDayAR(str) {
  if (!str) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return new Date(str + 'T00:00:00-03:00')
  return new Date(str)
}

function parseEndOfDayAR(str) {
  if (!str) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return new Date(str + 'T23:59:59.999-03:00')
  const h = new Date(str)
  h.setHours(23, 59, 59, 999)
  return h
}

// Corrige el encoding del nombre de archivo.
// Multer interpreta los nombres de archivo como Latin-1, pero los navegadores
// modernos los envían en UTF-8. Esto corrompe tildes y caracteres especiales.
// Si la conversión de latin1→utf8 produce texto válido (sin caracteres de
// reemplazo), se usa; de lo contrario se devuelve el original.
function fixNombre(str) {
  if (!str) return str
  try {
    const fixed = Buffer.from(str, 'latin1').toString('utf8')
    if (fixed.includes('\uFFFD')) return str
    return fixed
  } catch {
    return str
  }
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (TIPOS_PERMITIDOS.includes(file.mimetype)) {
      cb(null, true)
    } else {
      cb(new Error('Formato no soportado. Usá PDF, JPG, PNG o WebP.'))
    }
  }
})

// ─── POST /analizar ──────────────────────────────────────────────────────────
// Analiza uno o varios archivos con IA y fusiona los resultados. No guarda en DB.
router.post('/analizar', authMW, upload.array('archivos', 10), async (req, res) => {
  if (!req.files || req.files.length === 0) return res.status(400).json({ error: 'No se recibió ningún archivo' })

  try {
    // Analizar cada archivo en paralelo
    const resultados = await Promise.all(
      req.files.map(f => analyzeDocument(f.buffer, f.mimetype))
    )

    // Fusionar resultados en un solo objeto
    const analisis = fusionarAnalisis(resultados)

    const codigosOk = (analisis.equipos || [])
      .filter(e => e.estado === 'correcto')
      .map(e => e.codigo)
      .filter(Boolean)

    let desviosCierrePosible = []
    if (codigosOk.length) {
      const filtroDesvio = { codigoEquipo: { $in: codigosOk }, estado: 'Pendiente' }
      if (req.usuario.rol !== 'admin' && !(req.usuario.estaciones || []).includes('Todas')) {
        const allowed = req.usuario.estaciones || []
        const inspIds = await Inspeccion.find({ estacion: { $in: allowed } }).select('_id').lean()
        filtroDesvio.idInspeccionOrigen = { $in: inspIds.map(i => i._id) }
      }
      desviosCierrePosible = await Desvio.find(filtroDesvio)
        .select('_id codigoEquipo descripcionEquipo observacionFalla descripcionDesvio createdAt')
        .lean()
    }

    res.json({ analisis, desviosCierrePosible })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

function fusionarAnalisis(resultados) {
  const merged = {
    estacion:              null,
    fecha:                 null,
    operador:              null,
    tareasVerificadas:     [],
    equipos:               [],
    observacionesGenerales: null
  }
  const obsArr = []
  for (const r of resultados) {
    if (!merged.estacion  && r.estacion)  merged.estacion  = r.estacion
    if (!merged.fecha     && r.fecha)     merged.fecha     = r.fecha
    if (!merged.operador  && r.operador)  merged.operador  = r.operador
    if (r.observacionesGenerales) obsArr.push(r.observacionesGenerales)
    // Unión de tareas verificadas (sin duplicados)
    for (const t of (r.tareasVerificadas || [])) {
      if (!merged.tareasVerificadas.includes(t)) merged.tareasVerificadas.push(t)
    }
    // Acumular equipos (sin duplicar por código)
    for (const eq of (r.equipos || [])) {
      const existe = merged.equipos.find(e => e.codigo === eq.codigo)
      if (!existe) merged.equipos.push(eq)
    }
  }
  if (obsArr.length) merged.observacionesGenerales = obsArr.join(' | ')
  return merged
}

// ─── POST / ──────────────────────────────────────────────────────────────────
// Guarda la inspección completa junto con gestión de desvíos.
// Body (multipart):
//   archivo:   File  — documento analizado por IA (se guarda como evidencia)
//   evidencia: File? — archivo adicional de evidencia (opcional, solo si no viene con archivo IA)
//   datos:     JSON string { analisis, estacion, desviosNuevos[], desviosCerrar[] }
router.post('/', authMW, upload.fields([{ name: 'archivos', maxCount: 10 }, { name: 'evidencia', maxCount: 1 }]), async (req, res) => {
  const archivosIA  = req.files?.archivos || []
  const archivoIA   = archivosIA[0]
  const archivoEv   = req.files?.evidencia?.[0]
  if (!archivoIA) return res.status(400).json({ error: 'No se recibió archivo' })

  let body
  try {
    body = JSON.parse(req.body.datos || '{}')
  } catch {
    return res.status(400).json({ error: 'El campo "datos" no es JSON válido' })
  }

  const { analisis, estacion, planItemId, desviosNuevos = [], desviosCerrar = [] } = body

  if (!analisis) return res.status(400).json({ error: 'Faltan datos del análisis de IA' })

  const tieneFallas = (analisis.equipos || []).some(e => e.estado === 'falla')

  if (tieneFallas && desviosNuevos.length === 0) {
    return res.status(400).json({
      error: 'Los desvíos detectados requieren gestión obligatoria antes de guardar.'
    })
  }

  // Evidencias: todas las imágenes subidas + eventual archivo extra
  const evArchivo  = archivoEv || archivoIA
  const evidencias = archivosIA.map(f => ({ nombre: fixNombre(f.originalname), mimeType: f.mimetype, data: f.buffer }))

  const estFinal = estacion || analisis.estacion || 'No especificada'
  if (req.usuario.rol !== 'admin' && !(req.usuario.estaciones || []).includes('Todas')) {
    const allowed = req.usuario.estaciones || []
    if (!allowed.includes(estFinal)) {
      return res.status(403).json({ error: 'No tenés permiso para cargar verificaciones en este sector.' })
    }
  }

  try {
    // 1. Guardar inspección
    const insp = new Inspeccion({
      estacion:              estFinal,
      planItemId:            planItemId || null,
      operador:              analisis.operador  || null,
      fecha:                 analisis.fecha ? parseDate(analisis.fecha) : new Date(),
      archivoNombre:         fixNombre(archivoIA.originalname),
      archivoMimeType:       archivoIA.mimetype,
      equipos:               analisis.equipos || [],
      tieneFallas,
      tareasVerificadas:     analisis.tareasVerificadas || [],
      observacionesGenerales: analisis.observacionesGenerales || null,
      usuarioId:             req.usuario._id,
      evidenciaNombre:       fixNombre(evArchivo.originalname),
      evidenciaMimeType:     evArchivo.mimetype,
      evidenciaData:         archivoEv ? archivoEv.buffer : null,
      evidencias
    })
    await insp.save()

    // 2. Crear nuevos desvíos para cada falla detectada
    const idsDesviosCreados = []
    for (const d of desviosNuevos) {
      const desvio = await Desvio.create({
        codigoEquipo:           d.codigoEquipo,
        descripcionEquipo:      d.descripcionEquipo,
        observacionFalla:       d.observacionFalla,
        descripcionDesvio:      d.descripcionDesvio,
        accionImplementar:      d.accionImplementar,
        fechaEstimadaEjecucion: parseDate(d.fechaEstimadaEjecucion),
        estado:                 'Pendiente',
        idInspeccionOrigen:     insp._id
      })
      idsDesviosCreados.push(desvio._id)
    }
    if (idsDesviosCreados.length) {
      insp.desviosGenerados = idsDesviosCreados
      await insp.save()
    }

    // 3. Cerrar desvíos anteriores (cierre automático por próxima carga)
    const idsCerrados = []
    for (const id of desviosCerrar) {
      const dev = await Desvio.findById(id)
      if (dev && dev.estado === 'Pendiente') {
        dev.estado            = 'Cerrado'
        dev.idInspeccionCierre = insp._id
        dev.fechaRealCierre   = new Date()
        dev.eficacia          = 'Eficaz'
        dev.motivoCierre      = 'automatico'
        await dev.save()
        idsCerrados.push(id)
      }
    }

    res.status(201).json({
      inspeccion:    insp,
      desviosCreados: idsDesviosCreados,
      desviosCerrados: idsCerrados
    })
  } catch (e) {
    res.status(400).json({ error: e.message })
  }
})

// ─── POST /manual ────────────────────────────────────────────────────────────
router.post('/manual', authMW, upload.single('evidencia'), async (req, res) => {
  let parsed = {}
  try { parsed = JSON.parse(req.body.datos || '{}') } catch { return res.status(400).json({ error: 'datos inválido' }) }
  const { itemPlanId, fecha, unidades = [], tareasVerificadas = [], observaciones, desviosNuevos = [] } = parsed
  if (!itemPlanId) return res.status(400).json({ error: 'itemPlanId requerido' })

  try {
    const item = await ItemPlan.findById(itemPlanId).lean()
    if (!item) return res.status(404).json({ error: 'Item del plan no encontrado' })
    if (req.usuario.rol !== 'admin' && !(req.usuario.estaciones || []).includes('Todas')) {
      const allowed = req.usuario.estaciones || []
      if (!allowed.includes(item.estacion)) {
        return res.status(403).json({ error: 'No tenés permiso para verificar equipos de este sector.' })
      }
    }

    const codigosConFalla = new Set(desviosNuevos.map(d => d.codigoEquipo).filter(Boolean))
    const unidadesAVerificar = unidades.length
      ? unidades
      : (item.unidades?.length ? item.unidades : [item.codigoPrefix || item.equipo])

    const equipos = unidadesAVerificar.map(u => ({
      codigo:      u,
      descripcion: item.equipo,
      estado:      codigosConFalla.has(u) ? 'falla' : 'correcto',
      observacion: codigosConFalla.has(u)
        ? (desviosNuevos.find(d => d.codigoEquipo === u)?.observacionFalla || null)
        : null
    }))

    const tieneFallas = equipos.some(e => e.estado === 'falla')

    const insp = await Inspeccion.create({
      estacion:              item.estacion,
      planItemId:            itemPlanId,
      fecha:                 fecha ? parseDate(fecha) : new Date(),
      archivoNombre:         'Verificación manual',
      equipos,
      tieneFallas,
      tareasVerificadas:     tareasVerificadas.length ? tareasVerificadas : (item.tareas || []),
      observacionesGenerales: observaciones || null,
      tipoVerificacion:      'Personal AUBASA',
      usuarioId:             req.usuario._id,
      evidenciaNombre:       req.file ? fixNombre(req.file.originalname) : null,
      evidenciaMimeType:     req.file ? req.file.mimetype : null,
      evidenciaData:         req.file ? req.file.buffer : null
    })

    // Crear desvíos
    const idsDesvios = []
    for (const d of desviosNuevos) {
      const dev = await Desvio.create({
        codigoEquipo:           d.codigoEquipo,
        descripcionEquipo:      d.descripcionEquipo,
        observacionFalla:       d.observacionFalla,
        descripcionDesvio:      d.descripcionDesvio,
        accionImplementar:      d.accionImplementar,
        fechaEstimadaEjecucion: parseDate(d.fechaEstimadaEjecucion),
        estado:                 'Pendiente',
        idInspeccionOrigen:     insp._id
      })
      idsDesvios.push(dev._id)
    }
    if (idsDesvios.length) { insp.desviosGenerados = idsDesvios; await insp.save() }

    res.status(201).json({ inspeccion: insp, desviosCreados: idsDesvios })
  } catch (e) {
    res.status(400).json({ error: e.message })
  }
})

// ─── GET /kpis ───────────────────────────────────────────────────────────────
// Acepta ?estacion=&desde=YYYY-MM&hasta=YYYY-MM (ambos inclusive)
router.get('/kpis', authMW, async (req, res) => {
  try {
    const { estacion, desde: desdeParam, hasta: hastaParam } = req.query
    const nowAR = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Argentina/Buenos_Aires' })
    const [nowY, nowM] = nowAR.split('-').map(Number)

    const parseMesInicioAR = (str, defY, defM) => {
      if (!str) return new Date(`${defY}-${String(defM).padStart(2, '0')}-01T00:00:00-03:00`)
      const [y, m] = str.split('-').map(Number)
      return new Date(`${y}-${String(m).padStart(2, '0')}-01T00:00:00-03:00`)
    }
    const parseMesSiguienteAR = (str, defY, defM) => {
      const [y, m] = str ? str.split('-').map(Number) : [defY, defM]
      const nextY = m === 12 ? y + 1 : y
      const nextM = m === 12 ? 1 : m + 1
      return new Date(`${nextY}-${String(nextM).padStart(2, '0')}-01T00:00:00-03:00`)
    }
    const desde = parseMesInicioAR(desdeParam, nowY, nowM)
    const hasta = parseMesSiguienteAR(hastaParam, nowY, nowM)

    // Filtro por FECHA de verificación (campo fecha), no por fecha de carga
    const filtroFechaInsp = { fecha: { $gte: desde, $lt: hasta } }
    let filtroInsp = { ...filtroFechaInsp };

    if (req.usuario.rol !== 'admin' && !(req.usuario.estaciones || []).includes('Todas')) {
      const allowed = req.usuario.estaciones || [];
      if (estacion && !allowed.includes(estacion)) {
        return res.json({
          totalMes: 0, conFallasMes: 0,
          pendientes: 0, cerradosMes: 0,
          itemsConformes: 0, itemsTotal: 0, disponibilidad: null,
          desviosPreviosPendientes: 0, semanasHeredadas: 0,
          desviosDetectadosMes: 0, eficaciaDesvios: null
        });
      }
      filtroInsp.estacion = estacion ? estacion : { $in: allowed };
    } else if (estacion) {
      filtroInsp.estacion = estacion;
    }

    // Filtro de pendientes respetando estación / sector del usuario
    const filtroPendientes = { estado: 'Pendiente' }
    if (filtroInsp.estacion) {
      const inspEstIds = await Inspeccion.find({ estacion: filtroInsp.estacion }).select('_id').lean()
      filtroPendientes.idInspeccionOrigen = { $in: inspEstIds.map(i => i._id) }
    }

    const [totalMes, conFallasMes, pendientes, inspeccionesMes] = await Promise.all([
      Inspeccion.countDocuments(filtroInsp),
      Inspeccion.countDocuments({ ...filtroInsp, tieneFallas: true }),
      Desvio.countDocuments(filtroPendientes),
      Inspeccion.find(filtroInsp).select('equipos desviosGenerados').lean()
    ])

    // Desvíos detectados: los que pertenecen a inspecciones del período
    // Usamos countDocuments para contar documentos reales (evita IDs duplicados o borrados)
    const inspeccionIdsDelPeriodo = inspeccionesMes.map(i => i._id)
    const [desviosDetectadosMes, cerradosMes] = await Promise.all([
      inspeccionIdsDelPeriodo.length
        ? Desvio.countDocuments({ idInspeccionOrigen: { $in: inspeccionIdsDelPeriodo } })
        : Promise.resolve(0),
      inspeccionIdsDelPeriodo.length
        ? Desvio.countDocuments({ idInspeccionOrigen: { $in: inspeccionIdsDelPeriodo }, estado: 'Cerrado' })
        : Promise.resolve(0)
    ])

    // Indicador de Disponibilidad: ítems conformes / total ítems verificados
    // + desvíos pendientes activos al final del período (siguen siendo fallas hasta cerrarse)
    let itemsConformes = 0, itemsTotal = 0
    for (const insp of inspeccionesMes) {
      for (const eq of (insp.equipos || [])) {
        itemsTotal++
        if (eq.estado === 'correcto') itemsConformes++
      }
    }

    // Desvíos pendientes heredados: cada PERÍODO sin resolver = 1 ítem con falla adicional
    // La periodicidad del equipo en el plan determina la unidad de tiempo.
    // Si la periodicidad cambió históricamente, se respeta cada tramo con su valor.
    const MS_DIA     = 24 * 60 * 60 * 1000
    const finPeriodo = hasta

    // Días equivalentes por periodicidad
    const DIAS_PERIOD = {
      diario: 1, semanal: 7, quincenal: 15, mensual: 30,
      bimestral: 60, trimestral: 90, semestral: 180, anual: 365
    }

    // Calcula períodos acumulados para un desvío según versiones históricas del plan
    async function periodosAcumulados(desvio) {
      const insp       = desvio.idInspeccionOrigen
      const fechaDetec = new Date(insp?.fecha || desvio.createdAt)
      const estInsp    = insp?.estacion
      const planItemId = insp?.planItemId

      // Buscar todas las versiones del ítem del plan (historial de periodicidad)
      let versiones = []
      if (planItemId) {
        const base = await ItemPlan.findById(planItemId).lean()
        if (base) versiones = await ItemPlan.find({ estacion: base.estacion, equipo: base.equipo }).sort({ vigenciaDesde: 1 }).lean()
      }
      if (!versiones.length) {
        // Fallback: match por prefijo de código del equipo
        const prefix = (desvio.codigoEquipo || '').replace(/[-\s\d].*/, '').toUpperCase()
        if (prefix && estInsp) {
          versiones = await ItemPlan.find({ estacion: estInsp, codigoPrefix: prefix }).sort({ vigenciaDesde: 1 }).lean()
        }
      }

      if (!versiones.length) {
        // Sin plan encontrado → usar semanas por defecto
        const dias = (finPeriodo - fechaDetec) / MS_DIA
        return Math.max(1, Math.ceil(dias / 7))
      }

      // Sumar períodos tramo a tramo respetando cada versión de periodicidad
      let totalPeriodos = 0
      for (const v of versiones) {
        const vigDesde = v.vigenciaDesde ? new Date(v.vigenciaDesde) : new Date(0)
        const vigHasta = v.vigenciaHasta ? new Date(v.vigenciaHasta) : finPeriodo
        const inicio   = Math.max(fechaDetec.getTime(), vigDesde.getTime())
        const fin      = Math.min(finPeriodo.getTime(), vigHasta.getTime())
        if (inicio >= fin) continue
        const dias = (fin - inicio) / MS_DIA
        totalPeriodos += dias / (DIAS_PERIOD[v.periodicidad] || 7)
      }
      return Math.max(1, Math.ceil(totalPeriodos))
    }

    const inspAnterioresFiltro = { fecha: { $lt: desde }, ...(filtroInsp.estacion ? { estacion: filtroInsp.estacion } : {}) }
    const inspAntIds = await Inspeccion.find(inspAnterioresFiltro).select('_id').lean()

    let periodosHeredados        = 0
    let desviosPreviosPendientes = 0
    if (inspAntIds.length) {
      const devsPendientes = await Desvio.find({
        idInspeccionOrigen: { $in: inspAntIds.map(i => i._id) },
        estado: 'Pendiente'
      }).populate('idInspeccionOrigen', 'fecha estacion planItemId').lean()

      desviosPreviosPendientes = devsPendientes.length
      for (const d of devsPendientes) {
        periodosHeredados += await periodosAcumulados(d)
      }
    }
    // Cada período sin resolución = 1 ítem con falla (sin tocar el contador de desvíos)
    itemsTotal += periodosHeredados
    const semanasHeredadas = periodosHeredados  // alias para el frontend

    const disponibilidad = itemsTotal > 0
      ? Math.round((itemsConformes / itemsTotal) * 100)
      : null

    // Indicador de Eficacia de Desvíos: cerrados / detectados en el período
    const eficaciaDesvios = desviosDetectadosMes > 0
      ? Math.round((cerradosMes / desviosDetectadosMes) * 100)
      : null

    res.json({
      totalMes, conFallasMes,
      pendientes, cerradosMes,
      itemsConformes, itemsTotal, disponibilidad,
      desviosPreviosPendientes, semanasHeredadas,
      desviosDetectadosMes, eficaciaDesvios
    })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// ─── PUT /:id ─── edición de inspección (solo admin) ─────────────────────────
// Body: { fecha?, observacionesGenerales?, desviosNuevos[] }
// ─── GET /:id ─────────────────────────────────────────────────────────────────
router.get('/:id', authMW, async (req, res) => {
  try {
    const insp = await Inspeccion.findById(req.params.id)
      .select('-evidenciaData -evidencias.data')
      .populate('desviosGenerados', 'estado codigoEquipo')
    if (!insp) return res.status(404).json({ error: 'Inspección no encontrada' })
    if (req.usuario.rol !== 'admin' && !(req.usuario.estaciones || []).includes('Todas')) {
      if (!(req.usuario.estaciones || []).includes(insp.estacion)) {
        return res.status(403).json({ error: 'Sin permiso para ver esta inspección' })
      }
    }
    res.json(insp)
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

router.put('/:id', authMW, async (req, res) => {
  if (req.usuario.rol !== 'admin') return res.status(403).json({ error: 'Solo administradores' })
  try {
    const insp = await Inspeccion.findById(req.params.id)
    if (!insp) return res.status(404).json({ error: 'Inspección no encontrada' })

    const { fecha, observacionesGenerales, planItemId, desviosNuevos = [] } = req.body

    if (fecha)                               insp.fecha = parseDate(fecha)
    if (observacionesGenerales !== undefined) insp.observacionesGenerales = observacionesGenerales || null

    // Si cambia el planItemId, actualizar también estacion y descripcion de equipos
    if (planItemId !== undefined) {
      insp.planItemId = planItemId || null
      if (planItemId) {
        const item = await ItemPlan.findById(planItemId).lean()
        if (item) {
          insp.estacion = item.estacion
          // Actualizar descripcion de los equipos para reflejar el tipo correcto
          if (insp.equipos?.length) {
            insp.equipos = insp.equipos.map(eq => ({ ...eq.toObject(), descripcion: item.equipo }))
          }
        }
      }
    }

    // Agregar nuevos desvíos
    const idsNuevos = []
    for (const d of desviosNuevos) {
      const dev = await Desvio.create({
        codigoEquipo:           d.codigoEquipo,
        descripcionEquipo:      d.descripcionEquipo,
        observacionFalla:       d.observacionFalla,
        descripcionDesvio:      d.descripcionDesvio,
        accionImplementar:      d.accionImplementar,
        fechaEstimadaEjecucion: parseDate(d.fechaEstimadaEjecucion),
        estado:                 'Pendiente',
        idInspeccionOrigen:     insp._id
      })
      idsNuevos.push(dev._id)
    }
    if (idsNuevos.length) {
      insp.desviosGenerados = [...(insp.desviosGenerados || []), ...idsNuevos]
      insp.tieneFallas = true
    }

    await insp.save()
    res.json({ inspeccion: insp, desviosCreados: idsNuevos })
  } catch (e) {
    res.status(400).json({ error: e.message })
  }
})

// ─── DELETE /:id ─────────────────────────────────────────────────────────────
router.delete('/:id', authMW, async (req, res) => {
  if (req.usuario.rol !== 'admin') return res.status(403).json({ error: 'Solo administradores' })
  try {
    const insp = await Inspeccion.findByIdAndDelete(req.params.id)
    if (!insp) return res.status(404).json({ error: 'Inspección no encontrada' })
    await Desvio.deleteMany({ idInspeccionOrigen: insp._id })
    res.json({ ok: true })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// Convierte BSON Binary / TypedArray / Buffer (de consultas .lean()) en Node.js Buffer
// para evitar que Express serialice binarios (PDF, imágenes) como JSON/base64.
function toNodeBuffer(raw) {
  if (!raw) return null
  if (Buffer.isBuffer(raw)) return raw
  if (raw.buffer && (Buffer.isBuffer(raw.buffer) || ArrayBuffer.isView(raw.buffer) || raw.buffer instanceof ArrayBuffer)) {
    const buf = Buffer.isBuffer(raw.buffer) ? raw.buffer : Buffer.from(raw.buffer)
    return typeof raw.position === 'number' ? buf.subarray(0, raw.position) : buf
  }
  if (Array.isArray(raw.data)) return Buffer.from(raw.data)
  if (ArrayBuffer.isView(raw) || raw instanceof ArrayBuffer) return Buffer.from(raw)
  return Buffer.from(raw)
}

// ─── GET /:id/evidencia ───────────────────────────────────────────────────────
router.get('/:id/evidencia', authMW, async (req, res) => {
  try {
    const insp = await Inspeccion.findById(req.params.id)
      .select('estacion subsector fecha createdAt operador planItemId formularioId archivoNombre equipos tareasVerificadas observacionesGenerales evidenciaData evidenciaMimeType evidenciaNombre evidencias')
      .lean()
    if (!insp) return res.status(404).json({ error: 'Inspección no encontrada' })
    if (req.usuario.rol !== 'admin' && !(req.usuario.estaciones || []).includes('Todas')) {
      if (!(req.usuario.estaciones || []).includes(insp.estacion)) {
        return res.status(403).json({ error: 'Sin permiso para ver esta evidencia' })
      }
    }

    const idx = parseInt(req.query.idx) || 0
    // Si hay array de evidencias y se pide un índice válido, servir desde ahí
    if (insp.evidencias?.length > 0) {
      const ev = insp.evidencias[idx] || insp.evidencias[0]
      const evBuf = toNodeBuffer(ev?.data)
      if (!evBuf || !evBuf.length) return res.status(404).json({ error: 'Sin evidencia' })
      res.set('Content-Type', ev.mimeType || 'application/octet-stream')
      res.set('Content-Disposition', `inline; filename="${encodeURIComponent(ev.nombre || 'evidencia')}"`)
      return res.send(evBuf)
    }
    // Fallback: compatibilidad con inspecciones antiguas o verificación manual
    const fallbackBuf = toNodeBuffer(insp.evidenciaData)
    if (!fallbackBuf || !fallbackBuf.length) return res.status(404).json({ error: 'Sin evidencia registrada' })

    // Si es evidencia HTML de un formulario digital en formato antiguo (sin desglose ítem por ítem),
    // reconstruirla dinámicamente para que también muestre cada control por Cabina / Vía.
    const isFormHtml = (insp.evidenciaMimeType || '').includes('text/html') &&
      (insp.archivoNombre || '').startsWith('Formulario digital:')
    if (isFormHtml) {
      const rawHtml = fallbackBuf.toString('utf8')
      if (!rawHtml.includes('ctrl-grid')) {
        try {
          const rebuilt = await reconstruirEvidenciaFormularioHtml(insp, { Formulario, ItemPlan })
          res.set('Content-Type', 'text/html; charset=utf-8')
          res.set('Content-Disposition', `inline; filename="${encodeURIComponent(insp.evidenciaNombre || 'evidencia.html')}"`)
          return res.send(Buffer.from(rebuilt, 'utf8'))
        } catch { /* fallback al HTML guardado si fallara la reconstrucción */ }
      }
    }

    res.set('Content-Type', insp.evidenciaMimeType || 'application/octet-stream')
    res.set('Content-Disposition', `inline; filename="${encodeURIComponent(insp.evidenciaNombre || 'evidencia')}"`)
    res.send(fallbackBuf)
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// ─── GET / ───────────────────────────────────────────────────────────────────
router.get('/', authMW, async (req, res) => {
  try {
    const { estacion, desde, hasta, tipo, fallas, prefix } = req.query
    const filter = {}

    if (req.usuario.rol !== 'admin' && !(req.usuario.estaciones || []).includes('Todas')) {
      const allowed = req.usuario.estaciones || [];
      if (estacion && !allowed.includes(estacion)) return res.json([]);
      filter.estacion = estacion ? estacion : { $in: allowed };
    } else if (estacion) {
      filter.estacion = estacion;
    }

    // Rango de fechas por campo fecha en día calendario Argentina (igual que Cumplimiento)
    if (desde || hasta) {
      filter.fecha = {}
      if (desde) filter.fecha.$gte = parseStartOfDayAR(desde)
      if (hasta) filter.fecha.$lte = parseEndOfDayAR(hasta)
    }

    // Tipo: 'manual' → Verificación manual, 'formulario' → Formulario digital, 'ia' → el resto
    if (tipo === 'manual') filter.archivoNombre = 'Verificación manual'
    else if (tipo === 'formulario') filter.archivoNombre = /^Formulario digital:/
    else if (tipo === 'ia') {
      filter.$and = [
        ...(filter.$and || []),
        { archivoNombre: { $ne: 'Verificación manual' } },
        { archivoNombre: { $not: /^Formulario digital:/ } }
      ]
    }

    // Fallas
    if (fallas === 'si') filter.tieneFallas = true
    else if (fallas === 'no') filter.tieneFallas = false

    // Filtro por prefijo de tipo de equipo.
    // Prioridad: si la inspección tiene planItemId, se filtra solo por eso (es la fuente de verdad).
    // Si no tiene planItemId (registros legacy), se filtra por el prefijo del código de equipo.
    // Así una inspección no aparece en dos tipos distintos.
    if (prefix) {
      const safePrefix   = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const itemsDelTipo = await ItemPlan.find({ codigoPrefix: new RegExp('^' + safePrefix + '$', 'i') }).select('_id').lean()
      const planItemIds  = itemsDelTipo.map(i => i._id)
      filter.$or = [
        // Inspecciones con planItemId correcto (Manual nuevo o editado)
        ...(planItemIds.length ? [{ planItemId: { $in: planItemIds } }] : []),
        // Inspecciones legacy sin planItemId → usar código de equipo
        { planItemId: null,             'equipos.codigo': new RegExp('^' + safePrefix, 'i') },
        { planItemId: { $exists: false }, 'equipos.codigo': new RegExp('^' + safePrefix, 'i') }
      ]
    }

    const hayFiltros = Boolean(estacion || desde || hasta || tipo || fallas || prefix)
    const inspecciones = await Inspeccion.find(filter)
      .sort({ fecha: -1, createdAt: -1 })
      .allowDiskUse(true)
      .limit(hayFiltros ? 500 : 200)
      .select('-evidenciaData -evidencias.data')
      .populate('desviosGenerados', 'estado codigoEquipo')
    res.json(inspecciones)
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

module.exports = router
