const mongoose = require('mongoose')
const { Schema } = mongoose

const equipoSchema = new Schema({
  codigo:      { type: String, required: true },  // ej: GE-01, LM-03
  descripcion: String,
  estado:      { type: String, enum: ['correcto', 'falla'], required: true },
  observacion: String
}, { _id: false })

const evidenciaSchema = new Schema({
  nombre:   String,
  mimeType: String,
  data:     Buffer
}, { _id: false })

const inspeccionSchema = new Schema({
  estacion:              { type: String, required: true },
  subsector:             { type: String, default: null },
  operador:              String,
  fecha:                 { type: Date, default: Date.now },
  planItemId:            { type: Schema.Types.ObjectId, ref: 'ItemPlan' },
  formularioId:          { type: Schema.Types.ObjectId, ref: 'Formulario', default: null },
  archivoNombre:         String,
  archivoMimeType:       String,
  equipos:               [equipoSchema],
  tieneFallas:            { type: Boolean, default: false },
  tareasVerificadas:      [String],
  observacionesGenerales: String,
  tipoVerificacion:       { type: String, enum: ['Personal AUBASA', 'Proveedor Externo'], default: 'Personal AUBASA' },
  proveedorExterno:       String,
  usuarioId:              { type: Schema.Types.ObjectId, ref: 'Usuario' },
  desviosGenerados:       [{ type: Schema.Types.ObjectId, ref: 'Desvio' }],
  evidenciaNombre:        String,
  evidenciaMimeType:      String,
  evidenciaData:          Buffer,
  evidencias:             [evidenciaSchema]
}, { timestamps: true })

inspeccionSchema.index({ fecha: -1, createdAt: -1 })
inspeccionSchema.index({ estacion: 1, fecha: -1, createdAt: -1 })

module.exports = mongoose.model('Inspeccion', inspeccionSchema)
