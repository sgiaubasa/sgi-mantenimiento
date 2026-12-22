const mongoose = require('mongoose')
const { Schema } = mongoose

const imagenApoyoSchema = new Schema({
  titulo:   { type: String, default: '' },
  nombre:   { type: String, default: '' },
  mimeType: { type: String, required: true },
  data:     { type: Buffer, required: true }
})

const seccionSchema = new Schema({
  titulo:    { type: String, required: true },
  // 'checklist': unidades x elementos (checkboxes: tildado = OK, destildado = falla)
  // 'sino': lista de preguntas con radio Sí (OK) / No (falla)
  tipo:      { type: String, enum: ['checklist', 'sino'], required: true },
  unidades:  [String],
  elementos: [String],
  preguntas: [String]
}, { _id: false })

const formularioSchema = new Schema({
  slug:            { type: String, required: true, unique: true, index: true },
  titulo:          { type: String, required: true },
  codigoRegistro:  { type: String, default: '' },
  descripcion:     {
    type: String,
    default: 'Marcá los elementos que se encuentren funcionando correctamente. En caso de que se detecte una falla, indicá la observación correspondiente.'
  },
  estacion:        { type: String, required: true },
  permitirElegirEstacion: { type: Boolean, default: false },
  opcionesEstacion: [String],
  opcionesSubsector: [String],
  unoPorDiaPorEstacion: { type: Boolean, default: false },
  planItemId:      { type: Schema.Types.ObjectId, ref: 'ItemPlan', default: null },
  secciones:       [seccionSchema],
  imagenesApoyo:   [imagenApoyoSchema],
  activo:          { type: Boolean, default: true },
  creadoPor:       { type: Schema.Types.ObjectId, ref: 'Usuario' },
  respuestasCount: { type: Number, default: 0 }
}, { timestamps: true })

module.exports = mongoose.model('Formulario', formularioSchema)
