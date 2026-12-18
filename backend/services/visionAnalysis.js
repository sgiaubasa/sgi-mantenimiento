const Groq         = require('groq-sdk')
const { PDFParse } = require('pdf-parse')

let _groq = null
function getGroq() {
  if (!process.env.GROQ_API_KEY) {
    throw new Error('GROQ_API_KEY no está configurada en el servidor (.env).')
  }
  if (!_groq) _groq = new Groq({ apiKey: process.env.GROQ_API_KEY })
  return _groq
}

const VISION_MODEL = 'meta-llama/llama-4-scout-17b-16e-instruct'
const TEXT_MODEL   = 'llama-3.3-70b-versatile'

const PROMPT_BASE = `Sos un sistema de análisis de registros de mantenimiento preventivo para AUBASA (Autopistas de Buenos Aires S.A.).

Analizá el contenido. Puede ser un Registro Genérico de verificación, planilla de control de campo, o similar.
El documento puede tener una tabla con filas de equipos (ej: CC 01, CC 02, AA-01) y columnas de ítems a verificar (ej: Puertas, Ventanas, Luminarias, Limpieza exterior).

Devolvé ÚNICAMENTE un JSON válido sin texto adicional ni bloques markdown, con este formato exacto:
{
  "estacion": "nombre de la estación o ubicación (string o null)",
  "fecha": "fecha del registro en formato YYYY-MM-DD (string o null)",
  "operador": "nombre del responsable (string o null)",
  "tareasVerificadas": ["Puertas", "Ventanas", "Luminarias"],
  "equipos": [
    {
      "codigo": "código del equipo (ej: CC 01, CC-01, GE-01, AA-01)",
      "descripcion": "descripción del ítem o instalación",
      "estado": "correcto o falla",
      "observacion": "descripción del problema si estado es falla, sino null",
      "tareasOk": ["Puertas", "Ventanas"],
      "tareasConFalla": ["Luminarias"]
    }
  ],
  "observacionesGenerales": "observación general del documento o null"
}

Reglas:
- "tareasVerificadas": lista de los nombres de columnas/ítems verificados en el documento
- "estado" = "correcto" si todos sus ítems están OK; "falla" si al menos uno tiene problema
- Los códigos siguen patrones como CC 01, AA-01, GE-01, LM-03 (letras + número)
- Si no hay tabla de ítems, dejá "tareasVerificadas", "tareasOk", "tareasConFalla" como []
- Si no podés extraer un campo con certeza, usá null
- No inventes datos que no estén en el documento`

function parseRespuesta(raw) {
  const clean = String(raw || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim()
  let parsed
  try {
    parsed = JSON.parse(clean)
  } catch {
    const start = clean.indexOf('{')
    const end   = clean.lastIndexOf('}')
    if (start === -1 || end === -1 || end <= start) {
      throw new Error('La IA no devolvió un JSON válido.')
    }
    parsed = JSON.parse(clean.slice(start, end + 1))
  }
  if (!Array.isArray(parsed.equipos)) parsed.equipos = []
  return parsed
}

async function analyzeImageGroq(fileBuffer, mimeType) {
  const base64 = fileBuffer.toString('base64')
  const resp = await getGroq().chat.completions.create({
    model: VISION_MODEL,
    messages: [{ role: 'user', content: [
      { type: 'image_url', image_url: { url: `data:${mimeType};base64,${base64}` } },
      { type: 'text', text: PROMPT_BASE }
    ]}],
    temperature: 0,
    max_tokens: 4096
  })
  return parseRespuesta(resp.choices[0].message.content)
}

async function analyzeTextGroq(text) {
  const resp = await getGroq().chat.completions.create({
    model: TEXT_MODEL,
    messages: [{ role: 'user',
      content: `${PROMPT_BASE}\n\nContenido del documento:\n\`\`\`\n${text.slice(0, 12000)}\n\`\`\``
    }],
    temperature: 0,
    max_tokens: 4096
  })
  return parseRespuesta(resp.choices[0].message.content)
}

async function analyzeDocument(fileBuffer, mimeType) {
  // ── PDFs ──────────────────────────────────────────────────────────────────
  if (mimeType === 'application/pdf') {
    // 1. Intentar extraer texto (PDFs digitales)
    const parser = new PDFParse({ data: fileBuffer })
    try {
      const data  = await parser.getText()
      const texto = data.text?.trim() || ''
      if (texto.length > 100) {
        console.log(`[IA] PDF digital (${texto.length} chars) → Groq texto`)
        return await analyzeTextGroq(texto)
      }
    } catch (e) {
      console.log('[IA] pdf-parse error:', e.message)
    } finally {
      await parser.destroy().catch(() => {})
    }

    // 2. PDF escaneado → no se puede procesar sin texto
    console.log('[IA] PDF escaneado sin texto extraíble')
    throw new Error('El PDF parece ser escaneado y no tiene texto extraíble. Por favor tomá una foto del registro y subila como imagen (JPG o PNG).')
  }

  // ── Imágenes → Groq Vision ────────────────────────────────────────────────
  console.log(`[IA] Imagen ${mimeType} → Groq Vision`)
  return await analyzeImageGroq(fileBuffer, mimeType)
}

module.exports = { analyzeDocument }
