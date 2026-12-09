const jwt     = require('jsonwebtoken')
const Usuario = require('../models/Usuario')

module.exports = async function auth(req, res, next) {
  const header = req.headers.authorization || ''
  const token  = header.startsWith('Bearer ') ? header.slice(7) : null
  if (!token) return res.status(401).json({ error: 'Token requerido' })

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET)
    // Cargar usuario actualizado desde BD para que cambios de rol/estaciones/activo apliquen de inmediato
    const u = await Usuario.findById(decoded._id).select('_id nombre email rol estaciones activo').lean()
    if (!u || !u.activo) return res.status(401).json({ error: 'Usuario inactivo o inexistente' })
    req.usuario = u
    next()
  } catch {
    res.status(401).json({ error: 'Token inválido o expirado' })
  }
}
