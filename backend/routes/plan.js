const router     = require('express').Router()
const authMW     = require('../middleware/auth')
const ItemPlan   = require('../models/ItemPlan')
const Inspeccion = require('../models/Inspeccion')
const Formulario = require('../models/Formulario')

const MESES = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre']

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

function extraerTituloFormulario(archivoNombre) {
  if (!archivoNombre || !archivoNombre.startsWith('Formulario digital:')) return ''
  return archivoNombre.replace(/^Formulario digital:\s*/i, '').trim()
}

// Fecha calendario YYYY-MM-DD en hora Argentina (UTC-3)
function fechaArgentinaYMD(date) {
  return new Date(date).toLocaleDateString('sv-SE', { timeZone: 'America/Argentina/Buenos_Aires' })
}

// Fecha YYYY-MM-DD para campos de vigencia de ItemPlan (guardados como YYYY-MM-DDT00:00:00)
function vigenciaYMD(date) {
  if (!date) return null
  return new Date(date).toISOString().slice(0, 10)
}

function makeGroupKey(equipo, codigoPrefix) {
  const pfx = (codigoPrefix || '').trim().toUpperCase()
  if (pfx) return `PFX::${pfx}`
  return `EQ::${normStr(equipo) || 'sin-asignar'}`
}

function pickBestItemForDate(candidates, ymd) {
  if (!candidates || !candidates.length) return null
  if (candidates.length === 1) return candidates[0]
  const covering = candidates.filter(it => {
    const d = vigenciaYMD(it.vigenciaDesde)
    const h = vigenciaYMD(it.vigenciaHasta)
    return (!d || d <= ymd) && (!h || h >= ymd)
  })
  if (covering.length) return covering[covering.length - 1]
  return candidates[candidates.length - 1]
}

// Calcula la frecuencia planificada para un ítem considerando SOLO los días
// en que estuvo activo dentro del mes (soporta cambios de periodicidad a mitad de mes).
// diasActivos: cantidad de días que el ítem estuvo vigente en ese mes.
// diasMes: total de días del mes.
function frecuenciaParcial(periodicidad, diasActivos, diasMes, mesIdx, mesInicio = 0) {
  if (diasActivos <= 0) return 0
  switch (periodicidad) {
    case 'diario':     return diasActivos
    case 'semanal':    return Math.round(diasActivos / 7)
    case 'quincenal':  return Math.round(diasActivos / 15)
    // Para mensual y superiores: si el ítem estuvo activo al menos 7 días Y el mes
    // corresponde al ciclo, se cuenta 1. Así un cambio el día 8 genera 1 ocurrencia
    // en el período anterior (días 1-7) y días×frecuencia en el nuevo período.
    case 'mensual':    return diasActivos >= 7 ? 1 : 0
    case 'bimestral':  return (mesIdx - mesInicio + 12) % 2 === 0 && diasActivos >= 7 ? 1 : 0
    case 'trimestral': return (mesIdx - mesInicio + 12) % 3 === 0 && diasActivos >= 7 ? 1 : 0
    case 'semestral':  return (mesIdx - mesInicio + 12) % 6 === 0 && diasActivos >= 7 ? 1 : 0
    case 'anual':      return mesIdx === mesInicio && diasActivos >= 7 ? 1 : 0
    default:           return 0
  }
}

function toRegistroResumen(insp, computa, motivoNoComputa = null) {
  const evCount = (insp.evidencias && insp.evidencias.length) || (insp.evidenciaNombre ? 1 : 0)
  return {
    _id:               insp._id,
    fecha:             insp.fecha || insp.createdAt,
    createdAt:         insp.createdAt,
    estacion:          insp.estacion,
    archivoNombre:     insp.archivoNombre || '',
    operador:          insp.operador || null,
    tareasVerificadas: insp.tareasVerificadas || [],
    tieneFallas:       Boolean(insp.tieneFallas),
    desviosGenerados:  insp.desviosGenerados || [],
    evidenciaNombre:   insp.evidenciaNombre || '',
    evCount,
    computa,
    motivoNoComputa
  }
}

// ─── Motor unificado de cálculo de cumplimiento ───────────────────────────────
// Compartido por /plan/cumplimiento y /plan/cumplimiento/detalle para garantizar
// que ambos reflejen exactamente la misma información que el Repositorio y
// apliquen la regla de 1 registro por día calendario y por estación de peaje
// para el formulario de Orden y Limpieza.
async function calcularCumplimiento({ anio, estacion, usuario, incluirRegistros = false }) {
  const filtro = { anio, activo: true }
  let filtroEstacion = null

  if (usuario.rol !== 'admin' && !(usuario.estaciones || []).includes('Todas')) {
    const allowed = usuario.estaciones || []
    if (estacion && !allowed.includes(estacion)) {
      return { resultado: [], items: [], sinAcceso: true }
    }
    filtroEstacion = estacion ? estacion : { $in: allowed }
  } else if (estacion) {
    filtroEstacion = estacion
  }
  if (filtroEstacion) filtro.estacion = filtroEstacion

  const desde = new Date(`${anio}-01-01T00:00:00-03:00`)
  const hasta = new Date(`${anio + 1}-01-01T00:00:00-03:00`)
  const filtroInsp = { fecha: { $gte: desde, $lt: hasta } }
  if (filtroEstacion) filtroInsp.estacion = filtroEstacion

  let inspQuery = Inspeccion.find(filtroInsp).sort({ fecha: 1, createdAt: 1 }).allowDiskUse(true)
  if (incluirRegistros) {
    inspQuery = inspQuery
      .select('estacion fecha createdAt planItemId formularioId archivoNombre operador equipos tieneFallas tareasVerificadas desviosGenerados evidenciaNombre evidencias.nombre')
      .populate('desviosGenerados', 'estado codigoEquipo')
  } else {
    inspQuery = inspQuery
      .select('estacion fecha createdAt planItemId formularioId archivoNombre equipos tareasVerificadas')
  }

  const [items, todosItems, formularios, inspecciones] = await Promise.all([
    ItemPlan.find(filtro).lean(),
    ItemPlan.find({}).select('_id codigoPrefix equipo estacion unidades tareas vigenciaDesde vigenciaHasta anio activo').lean(),
    Formulario.find({}).select('_id titulo planItemId unoPorDiaPorEstacion').lean(),
    inspQuery.lean()
  ])

  if (!items.length && !inspecciones.length) {
    return { resultado: [], items: [] }
  }

  // Índices de soporte
  const activeItemById = {}
  const itemsByEstacion = {}
  const itemsByPrefix = {}
  for (const it of items) {
    activeItemById[it._id.toString()] = it
    if (!itemsByEstacion[it.estacion]) itemsByEstacion[it.estacion] = []
    itemsByEstacion[it.estacion].push(it)
    const pfx = (it.codigoPrefix || '').trim().toUpperCase()
    if (pfx) {
      if (!itemsByPrefix[pfx]) itemsByPrefix[pfx] = []
      itemsByPrefix[pfx].push(it)
    }
  }

  const allItemsById = {}
  for (const it of todosItems) {
    allItemsById[it._id.toString()] = it
  }

  const formsById = {}
  const formsByTituloNorm = {}
  for (const f of formularios) {
    formsById[f._id.toString()] = f
    const tn = normStr(f.titulo)
    if (tn) formsByTituloNorm[tn] = f
  }

  function findActiveInStation(est, { codigoPrefix, equipo, ymd }) {
    const cands = itemsByEstacion[est] || []
    if (!cands.length) return null
    const pfx = (codigoPrefix || '').trim().toUpperCase()
    if (pfx) {
      const m = cands.filter(c => (c.codigoPrefix || '').trim().toUpperCase() === pfx)
      if (m.length) return pickBestItemForDate(m, ymd)
    }
    const eqNorm = normStr(equipo)
    if (eqNorm) {
      const exact = cands.filter(c => normStr(c.equipo) === eqNorm)
      if (exact.length) return pickBestItemForDate(exact, ymd)
      if (esNombreOrdenYLimpieza(eqNorm)) {
        const oyl = cands.filter(c => esNombreOrdenYLimpieza(c.equipo))
        if (oyl.length) return pickBestItemForDate(oyl, ymd)
      }
    }
    return null
  }

  function findActiveByNameInStation(est, nombresCandidatos, ymd) {
    const cands = itemsByEstacion[est] || []
    if (!cands.length) return null
    const norms = nombresCandidatos.map(normStr).filter(Boolean)
    if (!norms.length) return null

    // 1. Coincidencia exacta
    for (const n of norms) {
      const exact = cands.filter(c => normStr(c.equipo) === n)
      if (exact.length) return pickBestItemForDate(exact, ymd)
    }
    // 2. Coincidencia específica de Orden y Limpieza
    if (norms.some(esNombreOrdenYLimpieza)) {
      const oyl = cands.filter(c => esNombreOrdenYLimpieza(c.equipo))
      if (oyl.length) return pickBestItemForDate(oyl, ymd)
    }
    // 3. Coincidencia por contenido (ej: "Cabinas de peaje (La Huella)" contiene "Cabinas de peaje")
    for (const n of norms) {
      const partial = cands.filter(c => {
        const eqN = normStr(c.equipo)
        return eqN.length >= 4 && (n.includes(eqN) || eqN.includes(n))
      })
      if (partial.length) return pickBestItemForDate(partial, ymd)
    }
    return null
  }

  // Estructuras por mes (0..11)
  const planByEstGroup = Array.from({ length: 12 }, () => ({}))
  const ejecByEstGroup = Array.from({ length: 12 }, () => ({}))
  const groupMeta      = Array.from({ length: 12 }, () => ({}))
  const monthInspIds   = Array.from({ length: 12 }, () => new Set())

  function ensureGroup(mesIdx, groupKey, equipo, codigoPrefix, estCap) {
    if (!groupMeta[mesIdx][groupKey]) {
      groupMeta[mesIdx][groupKey] = {
        equipo:       equipo || codigoPrefix || 'Sin asignar',
        codigoPrefix: (codigoPrefix || '').trim().toUpperCase(),
        estaciones:   new Set(),
        registros:    [],
        regIds:       new Set(),
        excluidos:    0
      }
    } else {
      const g = groupMeta[mesIdx][groupKey]
      if (!g.codigoPrefix && codigoPrefix) g.codigoPrefix = codigoPrefix.trim().toUpperCase()
      if (estCap) g.estaciones.add(estCap)
    }
    if (estCap) groupMeta[mesIdx][groupKey].estaciones.add(estCap)
    return groupMeta[mesIdx][groupKey]
  }

  // 1) Calcular PLANIFICADO por mes, estación y grupo
  for (let mesIdx = 0; mesIdx < 12; mesIdx++) {
    const primerDia = new Date(anio, mesIdx, 1)
    const ultimoDia = new Date(anio, mesIdx + 1, 0)
    const diasMes   = ultimoDia.getDate()

    const itemsMes = items.filter(item => {
      if (!(item.tareas?.length)) return false
      const vigDesde = item.vigenciaDesde ? new Date(item.vigenciaDesde) : new Date(anio, 0, 1)
      const vigHasta = item.vigenciaHasta ? new Date(item.vigenciaHasta) : null
      return vigDesde <= ultimoDia && (vigHasta === null || vigHasta >= primerDia)
    })

    for (const item of itemsMes) {
      const vigDesde    = item.vigenciaDesde ? new Date(item.vigenciaDesde) : new Date(anio, 0, 1)
      const vigHasta    = item.vigenciaHasta ? new Date(item.vigenciaHasta) : ultimoDia
      const diaInicio   = vigDesde > primerDia ? vigDesde.getDate() : 1
      const diaFin      = vigHasta < ultimoDia  ? vigHasta.getDate() : diasMes
      const diasActivos = Math.max(0, diaFin - diaInicio + 1)

      const frec         = frecuenciaParcial(item.periodicidad, diasActivos, diasMes, mesIdx, item.mesInicio || 0)
      const cantUnidades = item.unidades?.length || 1
      const cantTareas   = item.tareas.length
      const planItem     = frec * cantUnidades * cantTareas

      const pfx      = (item.codigoPrefix || '').trim().toUpperCase()
      const groupKey = makeGroupKey(item.equipo, pfx)
      const estKey   = `${item.estacion}||${groupKey}`

      ensureGroup(mesIdx, groupKey, item.equipo, pfx, item.estacion)
      planByEstGroup[mesIdx][estKey] = (planByEstGroup[mesIdx][estKey] || 0) + planItem
    }
  }

  // 2) Procesar TODAS las inspecciones del año (mismo conjunto que el Repositorio)
  //    con deduplicación 1 por día calendario (Argentina) y estación de peaje
  //    para Orden y Limpieza (y formularios marcados como unoPorDiaPorEstacion).
  const seenUnoPorDia = new Set()

  for (const insp of inspecciones) {
    const ymd = fechaArgentinaYMD(insp.fecha || insp.createdAt)
    const anioInsp = Number(ymd.slice(0, 4))
    const mesIdx   = Number(ymd.slice(5, 7)) - 1
    if (anioInsp !== anio || mesIdx < 0 || mesIdx > 11) continue

    monthInspIds[mesIdx].add(insp._id.toString())

    const tituloForm = extraerTituloFormulario(insp.archivoNombre)
    const form =
      (insp.formularioId && formsById[insp.formularioId.toString()]) ||
      (tituloForm && formsByTituloNorm[normStr(tituloForm)]) ||
      null

    const effectivePid = insp.planItemId
      ? insp.planItemId.toString()
      : (form?.planItemId ? form.planItemId.toString() : null)

    const tareasCount = Math.max((insp.tareasVerificadas || []).length, 1)
    const totalUnits  = Math.max((insp.equipos || []).length, 1)

    // Determinar a qué ítem(s) / grupo(s) corresponde esta inspección
    const allocations = []

    if (effectivePid) {
      const activeDirect = activeItemById[effectivePid]
      if (activeDirect && activeDirect.estacion === insp.estacion) {
        // Buscar la versión vigente exacta de ese equipo en la fecha de la inspección
        const matched = findActiveInStation(insp.estacion, {
          codigoPrefix: activeDirect.codigoPrefix,
          equipo:       activeDirect.equipo,
          ymd
        }) || activeDirect
        allocations.push({
          matchedItem:  matched,
          equipoNombre: matched.equipo,
          codigoPrefix: (matched.codigoPrefix || '').trim().toUpperCase(),
          estCap:       matched.estacion,
          units:        totalUnits
        })
      } else if (allItemsById[effectivePid]) {
        const ref = allItemsById[effectivePid]
        const matchedSameStation = findActiveInStation(insp.estacion, {
          codigoPrefix: ref.codigoPrefix,
          equipo:       ref.equipo,
          ymd
        })
        if (matchedSameStation) {
          allocations.push({
            matchedItem:  matchedSameStation,
            equipoNombre: matchedSameStation.equipo,
            codigoPrefix: (matchedSameStation.codigoPrefix || '').trim().toUpperCase(),
            estCap:       matchedSameStation.estacion,
            units:        totalUnits
          })
        } else if (activeDirect) {
          // Ítem compartido (ej: plan bajo SVIA/Operaciones viendo "Todas las estaciones")
          allocations.push({
            matchedItem:  activeDirect,
            equipoNombre: activeDirect.equipo,
            codigoPrefix: (activeDirect.codigoPrefix || '').trim().toUpperCase(),
            estCap:       activeDirect.estacion,
            units:        totalUnits
          })
        } else {
          allocations.push({
            matchedItem:  null,
            equipoNombre: ref.equipo,
            codigoPrefix: (ref.codigoPrefix || '').trim().toUpperCase(),
            estCap:       insp.estacion,
            units:        totalUnits
          })
        }
      }
    }

    // Fallback si no había planItemId o el ítem fue borrado físicamente de la BD
    if (!allocations.length) {
      const unidadesPorPrefix = {}
      for (const eq of (insp.equipos || [])) {
        const pfx = (eq.codigo || '').replace(/[-\s\d].*/, '').trim().toUpperCase()
        if (pfx) unidadesPorPrefix[pfx] = (unidadesPorPrefix[pfx] || 0) + 1
      }

      const matchedPrefixes = []
      for (const [pfx, uCount] of Object.entries(unidadesPorPrefix)) {
        const matchedEst = findActiveInStation(insp.estacion, { codigoPrefix: pfx, ymd })
        if (matchedEst) {
          matchedPrefixes.push({
            matchedItem:  matchedEst,
            equipoNombre: matchedEst.equipo,
            codigoPrefix: (matchedEst.codigoPrefix || '').trim().toUpperCase(),
            estCap:       matchedEst.estacion,
            units:        uCount
          })
        } else if (itemsByPrefix[pfx]?.length) {
          const fallbackIt = pickBestItemForDate(itemsByPrefix[pfx], ymd)
          matchedPrefixes.push({
            matchedItem:  fallbackIt,
            equipoNombre: fallbackIt.equipo,
            codigoPrefix: (fallbackIt.codigoPrefix || '').trim().toUpperCase(),
            estCap:       fallbackIt.estacion,
            units:        uCount
          })
        }
      }

      if (matchedPrefixes.length) {
        allocations.push(...matchedPrefixes)
      } else {
        // Intentar match por nombre (formularios digitales o verificaciones sin prefijo)
        const candNames = [
          tituloForm,
          insp.equipos?.[0]?.descripcion
        ].filter(Boolean)
        const matchedByName = findActiveByNameInStation(insp.estacion, candNames, ymd)
        if (matchedByName) {
          allocations.push({
            matchedItem:  matchedByName,
            equipoNombre: matchedByName.equipo,
            codigoPrefix: (matchedByName.codigoPrefix || '').trim().toUpperCase(),
            estCap:       matchedByName.estacion,
            units:        totalUnits
          })
        } else {
          // Registro del Repositorio sin ítem coincidente en el plan: igual reflejarlo en Detalle
          const fallbackNombre =
            tituloForm ||
            insp.equipos?.[0]?.descripcion ||
            (insp.archivoNombre && insp.archivoNombre !== 'Verificación manual' ? insp.archivoNombre : '') ||
            'Otras verificaciones (sin plan)'
          allocations.push({
            matchedItem:  null,
            equipoNombre: fallbackNombre,
            codigoPrefix: '',
            estCap:       insp.estacion,
            units:        totalUnits
          })
        }
      }
    }

    for (const alloc of allocations) {
      const groupKey = makeGroupKey(alloc.equipoNombre, alloc.codigoPrefix)
      const g = ensureGroup(mesIdx, groupKey, alloc.equipoNombre, alloc.codigoPrefix, alloc.estCap)

      const esOrdenLimpieza =
        esNombreOrdenYLimpieza(insp.archivoNombre) ||
        esNombreOrdenYLimpieza(alloc.equipoNombre) ||
        esNombreOrdenYLimpieza(alloc.matchedItem?.equipo) ||
        (insp.equipos || []).some(eq => esNombreOrdenYLimpieza(eq.descripcion))

      const esUnoPorDia = esOrdenLimpieza || Boolean(form?.unoPorDiaPorEstacion)

      let computa = true
      let motivoNoComputa = null
      let aporte = alloc.units * tareasCount

      if (esUnoPorDia) {
        const dedupKey = esOrdenLimpieza
          ? `OYL||${normStr(insp.estacion)}||${ymd}`
          : `FORM||${groupKey}||${normStr(insp.estacion)}||${ymd}`

        if (seenUnoPorDia.has(dedupKey)) {
          computa = false
          motivoNoComputa = esOrdenLimpieza
            ? 'Orden y Limpieza: solo se computa 1 por día calendario y estación'
            : 'Solo se computa 1 por día calendario y estación'
          aporte = 0
        } else {
          seenUnoPorDia.add(dedupKey)
          // Un registro diario no puede aportar más que 1 ocurrencia diaria del plan de la estación
          if (alloc.matchedItem) {
            const planPorDia = (alloc.matchedItem.unidades?.length || 1) * Math.max((alloc.matchedItem.tareas?.length || 1), 1)
            aporte = Math.min(aporte, planPorDia)
          }
        }
      }

      if (aporte > 0) {
        const estKey = `${alloc.estCap}||${groupKey}`
        ejecByEstGroup[mesIdx][estKey] = (ejecByEstGroup[mesIdx][estKey] || 0) + aporte
      }

      if (incluirRegistros && !g.regIds.has(insp._id.toString())) {
        g.regIds.add(insp._id.toString())
        g.registros.push(toRegistroResumen(insp, computa, motivoNoComputa))
        if (!computa) g.excluidos++
      }
    }
  }

  // 3) Construir resultado mensual
  const resultado = MESES.map((mes, mesIdx) => {
    const detalle = []

    for (const [groupKey, g] of Object.entries(groupMeta[mesIdx])) {
      let groupPlan = 0
      let groupEjecCapped = 0

      for (const est of g.estaciones) {
        const estKey = `${est}||${groupKey}`
        const estPlan = planByEstGroup[mesIdx][estKey] || 0
        const estEjec = ejecByEstGroup[mesIdx][estKey] || 0
        groupPlan += estPlan
        // Capping estricto por estación/tipo: lo ejecutado sin plan no infla el porcentaje
        groupEjecCapped += Math.min(estEjec, estPlan)
      }

      const tieneRegistros = incluirRegistros && g.registros.length > 0
      if (groupPlan <= 0 && !tieneRegistros) continue

      const porcentaje = groupPlan > 0 ? Math.round((groupEjecCapped / groupPlan) * 100) : null
      const entry = {
        equipo:       g.equipo,
        codigoPrefix: g.codigoPrefix,
        planificado:  groupPlan,
        ejecutado:    groupEjecCapped,
        porcentaje
      }

      if (incluirRegistros) {
        // Ordenar registros igual que el Repositorio (más recientes primero)
        g.registros.sort((a, b) => {
          const df = new Date(b.fecha) - new Date(a.fecha)
          if (df !== 0) return df
          return new Date(b.createdAt || 0) - new Date(a.createdAt || 0)
        })
        entry.registros           = g.registros
        entry.registrosExcluidos  = g.excluidos
        entry.registrosComputados = g.registros.length - g.excluidos
      }

      detalle.push(entry)
    }

    // Ordenar: ítems planificados primero (A-Z), luego no planificados con registros (A-Z)
    detalle.sort((a, b) => {
      const aPlan = a.planificado > 0 ? 0 : 1
      const bPlan = b.planificado > 0 ? 0 : 1
      if (aPlan !== bPlan) return aPlan - bPlan
      return a.equipo.localeCompare(b.equipo)
    })

    const totalPlan = detalle.reduce((s, d) => s + d.planificado, 0)
    const totalEjec = detalle.reduce((s, d) => s + d.ejecutado, 0)

    const filaMes = {
      mes,
      mesIdx,
      planificado: totalPlan,
      ejecutado:   totalEjec,
      porcentaje:  totalPlan > 0 ? Math.round((totalEjec / totalPlan) * 100) : null
    }
    if (incluirRegistros) {
      filaMes.totalRegistros = monthInspIds[mesIdx].size
      filaMes.detalle = detalle
    }
    return filaMes
  })

  return { resultado, items }
}

// ─── GET /plan ────────────────────────────────────────────────────────────────
router.get('/', authMW, async (req, res) => {
  try {
    const { estacion, anio } = req.query
    const filtro = { activo: true }
    
    if (req.usuario.rol !== 'admin' && !(req.usuario.estaciones || []).includes('Todas')) {
      const allowed = req.usuario.estaciones || [];
      if (estacion && !allowed.includes(estacion)) return res.json([]);
      filtro.estacion = estacion ? estacion : { $in: allowed };
    } else if (estacion) {
      filtro.estacion = estacion;
    }
    if (anio)     filtro.anio    = Number(anio)
    const items = await ItemPlan.find(filtro).sort({ equipo: 1 })
    res.json(items)
  } catch (e) { res.status(500).json({ error: e.message }) }
})

// ─── GET /plan/cumplimiento ───────────────────────────────────────────────────
router.get('/cumplimiento', authMW, async (req, res) => {
  try {
    const anio      = Number(req.query.anio) || Number(fechaArgentinaYMD(new Date()).slice(0, 4))
    const estacion  = req.query.estacion
    const mesActual = Number(fechaArgentinaYMD(new Date()).slice(5, 7)) - 1

    const { resultado, items } = await calcularCumplimiento({
      anio,
      estacion,
      usuario: req.usuario,
      incluirRegistros: false
    })

    if (!items.length) return res.json({ resultado: [], items: [] })

    // Items vigentes para mostrar en la tabla
    const hoy = new Date()
    const itemsVigentes = items.filter(i => !i.vigenciaHasta || new Date(i.vigenciaHasta) >= hoy)

    res.json({ resultado, items: itemsVigentes, mesActual: resultado[mesActual] })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

// ─── GET /plan/cumplimiento/detalle ──────────────────────────────────────────
// Desglose mensual por tipo de equipo: programado vs. realizado + registros del Repositorio
router.get('/cumplimiento/detalle', authMW, async (req, res) => {
  try {
    const anio     = Number(req.query.anio) || Number(fechaArgentinaYMD(new Date()).slice(0, 4))
    const estacion = req.query.estacion

    const { resultado } = await calcularCumplimiento({
      anio,
      estacion,
      usuario: req.usuario,
      incluirRegistros: true
    })

    res.json({ resultado })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

// ─── POST /plan ───────────────────────────────────────────────────────────────
router.post('/', authMW, async (req, res) => {
  if (req.usuario.rol !== 'admin') return res.status(403).json({ error: 'Solo administradores' })
  try {
    if (!Array.isArray(req.body.tareas) || !req.body.tareas.length) {
      return res.status(400).json({ error: 'Debe incluir al menos una tarea' })
    }
    const item = await ItemPlan.create(req.body)
    res.status(201).json(item)
  } catch (e) { res.status(400).json({ error: e.message }) }
})

// ─── PATCH /plan/:id/vigencia ─────────────────────────────────────────────────
// Permite corregir directamente vigenciaDesde y/o vigenciaHasta de una versión
// (solo admin). Útil para corregir errores de fechas en versiones ya creadas.
router.patch('/:id/vigencia', authMW, async (req, res) => {
  if (req.usuario.rol !== 'admin') return res.status(403).json({ error: 'Solo administradores' })
  try {
    const item = await ItemPlan.findById(req.params.id)
    if (!item) return res.status(404).json({ error: 'Item no encontrado' })
    const { vigenciaDesde, vigenciaHasta } = req.body
    if (vigenciaDesde !== undefined) item.vigenciaDesde = vigenciaDesde ? new Date(vigenciaDesde + 'T00:00:00') : null
    if (vigenciaHasta !== undefined) item.vigenciaHasta = vigenciaHasta ? new Date(vigenciaHasta + 'T00:00:00') : null
    await item.save()
    res.json(item)
  } catch (e) { res.status(400).json({ error: e.message }) }
})

// ─── PUT /plan/:id ────────────────────────────────────────────────────────────
router.put('/:id', authMW, async (req, res) => {
  if (req.usuario.rol !== 'admin') return res.status(403).json({ error: 'Solo administradores' })
  try {
    const { periodicidad, aplicarDesde, ...resto } = req.body
    const itemActual = await ItemPlan.findById(req.params.id)
    if (!itemActual) return res.status(404).json({ error: 'Item no encontrado' })

    if (periodicidad && aplicarDesde) {
      const fechaDesde = new Date(aplicarDesde + 'T00:00:00')
      const mesInicio  = req.body.mesInicio !== undefined ? Number(req.body.mesInicio) : fechaDesde.getMonth()

      // Comparar fecha EXACTA (día): si la fecha indicada coincide con el vigenciaDesde
      // actual, se actualiza en lugar de versionar. Así el usuario puede cambiar la
      // periodicidad desde un día exacto dentro del mismo mes sin crear una versión extra.
      const vigDesdeActual = itemActual.vigenciaDesde ? new Date(itemActual.vigenciaDesde) : null
      const mismoDia = !vigDesdeActual || (
        vigDesdeActual.getFullYear() === fechaDesde.getFullYear() &&
        vigDesdeActual.getMonth()    === fechaDesde.getMonth()    &&
        vigDesdeActual.getDate()     === fechaDesde.getDate()
      )

      if (mismoDia) {
        // Actualizar en lugar de versionar (misma fecha de inicio)
        itemActual.periodicidad = periodicidad
        itemActual.mesInicio    = mesInicio
        if (!vigDesdeActual) itemActual.vigenciaDesde = fechaDesde
        // También aplicar cambios de tareas y unidades al ítem actual
        if (resto.tareas)   itemActual.tareas   = resto.tareas
        if (resto.unidades) itemActual.unidades = resto.unidades
        await itemActual.save()
        return res.json(itemActual)
      }

      // Versionar: cierra el ítem actual en fecha - 1 día y crea uno nuevo
      const fechaHasta = new Date(fechaDesde)
      fechaHasta.setDate(fechaHasta.getDate() - 1)
      itemActual.vigenciaHasta = fechaHasta
      await itemActual.save()

      // La nueva versión hereda todos los datos del ítem actual, PERO
      // aplica los cambios de tareas/unidades del formulario (resto)
      const { _id, createdAt, updatedAt, __v, ...datosBase } = itemActual.toObject()
      const nuevoItem = await ItemPlan.create({
        ...datosBase,
        periodicidad,
        mesInicio,
        vigenciaDesde: fechaDesde,
        vigenciaHasta: null,
        // Tareas y unidades editadas en el modal aplican a la nueva versión
        ...(resto.tareas   ? { tareas:   resto.tareas }   : {}),
        ...(resto.unidades ? { unidades: resto.unidades } : {})
      })
      return res.status(201).json(nuevoItem)
    }

    const updateData = { ...resto }
    if (periodicidad !== undefined) updateData.periodicidad = periodicidad
    const item = await ItemPlan.findByIdAndUpdate(req.params.id, updateData, { new: true, runValidators: true })
    res.json(item)
  } catch (e) { res.status(400).json({ error: e.message }) }
})

// ─── DELETE /plan/:id ─────────────────────────────────────────────────────────
router.delete('/:id', authMW, async (req, res) => {
  if (req.usuario.rol !== 'admin') return res.status(403).json({ error: 'Solo administradores' })
  try {
    await ItemPlan.findByIdAndUpdate(req.params.id, { activo: false })
    res.json({ ok: true })
  } catch (e) { res.status(400).json({ error: e.message }) }
})

module.exports = router
