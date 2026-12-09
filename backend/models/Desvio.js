const mongoose = require('mongoose')
const { Schema } = mongoose

const desvioSchema = new Schema({
  // Identificador único del equipo para el cierre automático por próxima carga
  codigoEquipo:           { type: String, required: true, index: true },
  descripcionEquipo:      String,
  observacionFalla:       String,  // detectado por IA

  // Datos cargados por el usuario al momento del desvío (o por el Jefe de Estación si vino de formulario)
  descripcionDesvio:      { type: String, default: '' },
  accionImplementar:      { type: String, default: '' },
  fechaEstimadaEjecucion: { type: Date, default: null },

  // Trazabilidad cuando el desvío nace de un formulario digital
  origenFormulario:       { type: Boolean, default: false },
  requiereCompletar:      { type: Boolean, default: false },
  reportadoPor:           { type: String, default: null },
  reportadoEmail:         { type: String, default: null },

  // Ciclo de vida
  estado:                 { type: String, enum: ['Pendiente', 'Cerrado'], default: 'Pendiente' },
  idInspeccionOrigen:     { type: Schema.Types.ObjectId, ref: 'Inspeccion', required: true },
  idInspeccionCierre:     { type: Schema.Types.ObjectId, ref: 'Inspeccion' },
  fechaRealCierre:        Date,
  eficacia:               { type: String, enum: ['Eficaz', 'No Eficaz'] },
  motivoCierre:           { type: String, enum: ['manual', 'automatico'] }
}, { timestamps: true })

// Índice compuesto: buscar desvíos pendientes por equipo eficientemente
desvioSchema.index({ codigoEquipo: 1, estado: 1 })

module.exports = mongoose.model('Desvio', desvioSchema)
