const mongoose = require('mongoose')
const { Schema } = mongoose

const indisposicionViaSchema = new Schema({
  estacion:        { type: String, required: true, index: true },
  vias:            { type: [String], required: true },
  observacion:     { type: String, required: true },
  nombreApellido:  { type: String, required: true },
  correo:          { type: String, default: '' },
  fechaInicio:     { type: Date, required: true, default: Date.now },
  fechaFin:        { type: Date, default: null },
  duracionMinutos: { type: Number, default: null },
  estado:          { type: String, enum: ['Abierta', 'Cerrada'], default: 'Abierta', index: true },
  observacionCierre: { type: String, default: '' },
  abiertoPorId:    { type: Schema.Types.ObjectId, ref: 'Usuario', default: null },
  cerradoPor:      { type: String, default: null },
  cerradoPorId:    { type: Schema.Types.ObjectId, ref: 'Usuario', default: null }
}, { timestamps: true })

module.exports = mongoose.model('IndisposicionVia', indisposicionViaSchema)
