const router           = require('express').Router()
const authMW           = require('../middleware/auth')
const IndisposicionVia = require('../models/IndisposicionVia')

function esRestringido(u) {
  return u.rol !== 'admin' && !(u.estaciones || []).includes('Todas')
}

// Parsea "YYYY-MM-DD" + "HH:MM" en hora Argentina (-03:00)
function parseFechaHoraAR(fechaStr, horaStr) {
  if (!fechaStr) return new Date()
  const h = (horaStr && /^\d{2}:\d{2}$/.test(horaStr)) ? horaStr : '00:00'
  return new Date(`${fechaStr}T${h}:00-03:00`)
}

// ─── GET /api/indisposiciones ─────────────────────────────────────────────────
// ?estacion=&estado=Abierta|Cerrada&desde=YYYY-MM&hasta=YYYY-MM
router.get('/', authMW, async (req, res) => {
  try {
    const { estacion, estado, desde, hasta } = req.query
    const filtro = {}

    if (esRestringido(req.usuario)) {
      const allowed = req.usuario.estaciones || []
      if (estacion && !allowed.includes(estacion)) return res.json([])
      filtro.estacion = estacion ? estacion : { $in: allowed }
    } else if (estacion) {
      filtro.estacion = estacion
    }

    if (estado) filtro.estado = estado

    if (desde || hasta) {
      filtro.fechaInicio = {}
      if (desde) {
        const [y, m] = desde.split('-').map(Number)
        filtro.fechaInicio.$gte = new Date(`${y}-${String(m).padStart(2, '0')}-01T00:00:00-03:00`)
      }
      if (hasta) {
        const [y, m] = hasta.split('-').map(Number)
        const nextY = m === 12 ? y + 1 : y
        const nextM = m === 12 ? 1 : m + 1
        filtro.fechaInicio.$lt = new Date(`${nextY}-${String(nextM).padStart(2, '0')}-01T00:00:00-03:00`)
      }
    }

    const lista = await IndisposicionVia.find(filtro)
      .sort({ estado: 1, fechaInicio: -1 })
      .limit(300)
      .lean()
    res.json(lista)
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// ─── GET /api/indisposiciones/abiertas/count ─────────────────────────────────
router.get('/abiertas/count', authMW, async (req, res) => {
  try {
    const filtro = { estado: 'Abierta' }
    if (esRestringido(req.usuario)) {
      filtro.estacion = { $in: req.usuario.estaciones || [] }
    }
    const count = await IndisposicionVia.countDocuments(filtro)
    res.json({ count })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// ─── POST /api/indisposiciones ── Abrir una indisposición de vía ─────────────
router.post('/', authMW, async (req, res) => {
  try {
    const { estacion, vias, observacion, nombreApellido, correo, fecha, horaInicio } = req.body
    if (!estacion) return res.status(400).json({ error: 'La estación es obligatoria.' })
    if (esRestringido(req.usuario) && !(req.usuario.estaciones || []).includes(estacion)) {
      return res.status(403).json({ error: 'No tenés permiso para registrar indisposiciones en este sector.' })
    }
    if (!Array.isArray(vias) || vias.length === 0) {
      return res.status(400).json({ error: 'Seleccioná al menos una vía.' })
    }
    if (!observacion?.trim()) {
      return res.status(400).json({ error: 'La observación de la problemática es obligatoria.' })
    }

    const fechaInicio = fecha ? parseFechaHoraAR(fecha, horaInicio) : new Date()
    const item = await IndisposicionVia.create({
      estacion,
      vias,
      observacion:    observacion.trim(),
      nombreApellido: (nombreApellido || req.usuario.nombre || '').trim(),
      correo:         (correo || req.usuario.email || '').trim(),
      fechaInicio,
      estado:         'Abierta',
      abiertoPorId:   req.usuario._id
    })
    res.status(201).json(item)
  } catch (e) {
    res.status(400).json({ error: e.message })
  }
})

// ─── PUT /api/indisposiciones/:id/cerrar ── Cerrar cuando realmente se habilita
router.put('/:id/cerrar', authMW, async (req, res) => {
  try {
    const item = await IndisposicionVia.findById(req.params.id)
    if (!item) return res.status(404).json({ error: 'Registro no encontrado.' })
    if (esRestringido(req.usuario) && !(req.usuario.estaciones || []).includes(item.estacion)) {
      return res.status(403).json({ error: 'No tenés permiso para cerrar indisposiciones de este sector.' })
    }
    if (item.estado === 'Cerrada') return res.status(400).json({ error: 'Esta indisposición ya está cerrada.' })

    const { fechaFin, horaFin, observacionCierre } = req.body
    const fin = fechaFin ? parseFechaHoraAR(fechaFin, horaFin) : new Date()
    if (fin < item.fechaInicio) {
      return res.status(400).json({ error: 'La fecha/hora final no puede ser anterior a la hora de inicio.' })
    }

    item.fechaFin          = fin
    item.duracionMinutos   = Math.max(0, Math.round((fin - item.fechaInicio) / 60000))
    item.estado            = 'Cerrada'
    item.observacionCierre = (observacionCierre || '').trim()
    item.cerradoPor        = req.usuario.nombre || req.usuario.email
    item.cerradoPorId      = req.usuario._id
    await item.save()
    res.json(item)
  } catch (e) {
    res.status(400).json({ error: e.message })
  }
})

// ─── DELETE /api/indisposiciones/:id (solo admin) ────────────────────────────
router.delete('/:id', authMW, async (req, res) => {
  if (req.usuario.rol !== 'admin') return res.status(403).json({ error: 'Solo administradores' })
  try {
    const item = await IndisposicionVia.findByIdAndDelete(req.params.id)
    if (!item) return res.status(404).json({ error: 'Registro no encontrado.' })
    res.json({ ok: true })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

module.exports = router
