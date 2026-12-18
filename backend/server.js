const express  = require('express')
const mongoose = require('mongoose')
const cors     = require('cors')
const path     = require('path')
require('dotenv').config({ path: path.join(__dirname, '.env') })

const app = express()
app.use(cors())
app.use(express.json({ limit: '10mb' }))

mongoose.connect(process.env.MONGO_URI)
  .then(async () => {
    console.log('MongoDB conectado')
    await crearAdminInicial()
  })
  .catch(err => console.error('Error MongoDB:', err))

async function crearAdminInicial() {
  try {
    const Usuario = require('./models/Usuario')
    const existe  = await Usuario.findOne({ email: 'admin@aubasa.com' })
    if (!existe) {
      await Usuario.create({
        nombre:     'Administrador',
        email:      'admin@aubasa.com',
        password:   'aubasa2024',
        rol:        'admin',
        estaciones: []
      })
      console.log('✓ Admin creado: admin@aubasa.com / aubasa2024')
    }
  } catch (e) {
    console.error('Error creando admin:', e.message)
  }
}

app.use('/api/auth',         require('./routes/auth'))
app.use('/api/usuarios',     require('./routes/usuarios'))
app.use('/api/inspecciones', require('./routes/inspecciones'))
app.use('/api/desvios',      require('./routes/desvios'))
app.use('/api/plan',         require('./routes/plan'))
app.use('/api/formularios',     require('./routes/formularios'))
app.use('/api/indisposiciones', require('./routes/indisposiciones'))

// 404 en JSON para rutas API inexistentes
app.all('/api/*', (req, res) => {
  res.status(404).json({ error: 'Ruta API no encontrada' })
})

// Manejo global de errores (multer, JSON inválido, etc.) en formato JSON
app.use((err, req, res, next) => {
  if (!err) return next()
  const status = err.status || (err.name === 'MulterError' ? 400 : 500)
  res.status(status).json({ error: err.message || 'Error interno del servidor' })
})

// Bloquear acceso estático a archivos del servidor/configuración en el directorio raíz
const BLOCKED_STATIC = /^\/(backend|node_modules|\.git|package(-lock)?\.json|refactor\.py|script\.js|render\.yaml)(\/|$)/i
app.use((req, res, next) => {
  if (BLOCKED_STATIC.test(req.path)) return res.status(404).send('Not found')
  next()
})

// Sirve el frontend (un nivel arriba de /backend)
const frontendPath = path.join(__dirname, '..')
app.use(express.static(frontendPath))
app.get('*', (req, res) => {
  res.sendFile(path.join(frontendPath, 'index.html'))
})

const PORT = process.env.PORT || 3002
app.listen(PORT, () => console.log(`SGI corriendo en http://localhost:${PORT}`))
