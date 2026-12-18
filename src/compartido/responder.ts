import type { Direccion, ModoRedaccion } from './tipos'

export interface Original {
  messageId: string | null
  inReplyTo: string | null
  referencias: string[]
  de: Direccion
  para: Direccion[]
  cc: Direccion[]
  responderA: Direccion[]
  asunto: string
  fecha: number
  texto: string
}

export interface Respuesta {
  para: Direccion[]
  cc: Direccion[]
  asunto: string
  texto: string
  /** Al reenviar: los datos del original, sin su contenido. */
  cabecera?: string
  inReplyTo: string | null
  referencias: string[]
}

const clave = (d: Direccion) => d.direccion.trim().toLowerCase()

function sinRepetir(lista: Direccion[], excluidas: Iterable<string> = []): Direccion[] {
  const vistas = new Set(excluidas)
  return lista.filter((d) => {
    const k = clave(d)
    if (!k || vistas.has(k)) return false
    vistas.add(k)
    return true
  })
}

const PREFIJOS = /^\s*(?:(?:re|rv|fwd?|aw|tr|resp)\s*(?:\[\d+\])?\s*:\s*)+/i

export function asuntoCon(prefijo: 'Re' | 'Fwd', asunto: string): string {
  return `${prefijo}: ${asunto.replace(PREFIJOS, '').trim()}`.trim()
}

export function formatearDireccion(d: Direccion): string {
  if (!d.nombre || d.nombre === d.direccion) return d.direccion
  const nombre = /^[\p{L}\p{N} .'-]+$/u.test(d.nombre)
    ? d.nombre
    : `"${d.nombre.replace(/["\\\r\n]/g, '')}"`
  return `${nombre} <${d.direccion}>`
}

export const formatearLista = (lista: Direccion[]) => lista.map(formatearDireccion).join(', ')

const fechaLarga = (ms: number) =>
  new Intl.DateTimeFormat('es-ES', { dateStyle: 'long', timeStyle: 'short' }).format(ms)

const citar = (texto: string) =>
  texto
    .trimEnd()
    .split(/\r?\n/)
    .map((l) => (l.startsWith('>') ? `>${l}` : l ? `> ${l}` : '>'))
    .join('\n')

/**
 * Calcula destinatarios, asunto, cita y cabeceras de hilo.
 * `propias` son las direcciones de todas las cuentas: nunca se responde a uno mismo
 * salvo que no quede nadie más.
 */
export function prepararRespuesta(
  original: Original,
  modo: Exclude<ModoRedaccion, 'nuevo'>,
  propias: string[]
): Respuesta {
  const mias = new Set(propias.map((p) => p.trim().toLowerCase()))

  if (modo === 'reenviar') {
    const cabecera = [
      '---------- Mensaje reenviado ----------',
      `De: ${formatearDireccion(original.de)}`,
      `Fecha: ${fechaLarga(original.fecha)}`,
      `Asunto: ${original.asunto}`,
      `Para: ${formatearLista(original.para)}`,
      ...(original.cc.length ? [`CC: ${formatearLista(original.cc)}`] : [])
    ].join('\n')
    return {
      para: [],
      cc: [],
      asunto: asuntoCon('Fwd', original.asunto),
      cabecera,
      texto: `\n\n${cabecera}\n\n${original.texto.trimEnd()}\n`,
      inReplyTo: null,
      referencias: []
    }
  }

  const esMio = mias.has(clave(original.de))
  const remitente = original.responderA.length ? original.responderA : [original.de]
  // Responder a un correo enviado por mí sigue la conversación con sus destinatarios.
  const principales = esMio ? original.para : remitente

  let para = principales
  let cc: Direccion[] = []
  if (modo === 'responder-todos') {
    para = esMio ? original.para : [...remitente, ...original.para]
    cc = original.cc
  }

  para = sinRepetir(para, mias)
  if (!para.length) para = sinRepetir(principales)
  cc = sinRepetir(cc, [...mias, ...para.map(clave)])

  const previas = original.referencias.length
    ? original.referencias
    : original.inReplyTo
      ? [original.inReplyTo]
      : []
  const referencias = [...new Set([...previas, ...(original.messageId ? [original.messageId] : [])])]

  return {
    para,
    cc,
    asunto: asuntoCon('Re', original.asunto),
    texto: `\n\nEl ${fechaLarga(original.fecha)}, ${formatearDireccion(original.de)} escribió:\n${citar(original.texto)}\n`,
    inReplyTo: original.messageId,
    referencias
  }
}
