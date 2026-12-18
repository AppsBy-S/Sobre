import { convert } from 'html-to-text'
import { simpleParser, type AddressObject } from 'mailparser'
import type { Direccion } from '../compartido/tipos'
import { nombreSeguro, tipoReal } from './adjuntos'

export interface AdjuntoInterpretado {
  nombre: string
  tipo: string
  cid: string | null
  /** Se ve dentro del cuerpo, así que no se lista como adjunto. */
  enLinea: boolean
  contenido: Buffer
}

export interface MensajeInterpretado {
  messageId: string | null
  inReplyTo: string | null
  referencias: string[]
  fecha: number
  de: Direccion
  para: Direccion[]
  cc: Direccion[]
  responderA: Direccion[]
  asunto: string
  texto: string
  html: string | null
  extracto: string
  adjuntos: AdjuntoInterpretado[]
}

const limpio = (t: string) => t.replace(/[\u0000-\u001f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').trim()

function direcciones(campo: AddressObject | AddressObject[] | undefined): Direccion[] {
  const salida: Direccion[] = []
  for (const obj of campo ? [campo].flat() : []) {
    for (const v of obj.value) {
      for (const d of v.group ?? [v]) {
        if (d.address) salida.push({ nombre: limpio(d.name ?? ''), direccion: limpio(d.address) })
      }
    }
  }
  return salida
}

const aTexto = (html: string) =>
  convert(html, {
    wordwrap: false,
    limits: { maxInputLength: 2_000_000 },
    selectors: [
      { selector: 'img', format: 'skip' },
      { selector: 'a', options: { hideLinkHrefIfSameAsText: true } },
      ...['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map((selector) => ({ selector, options: { uppercase: false } }))
    ]
  })

const normalizarCid = (cid: string) => cid.trim().replace(/^<|>$/g, '').toLowerCase()

export async function interpretar(crudo: Buffer | string, fechaRespaldo = Date.now()): Promise<MensajeInterpretado> {
  const m = await simpleParser(crudo, {
    skipImageLinks: true,
    skipTextToHtml: true,
    skipHtmlToText: true,
    maxHtmlLengthToParse: 5_000_000
  })
  const html = typeof m.html === 'string' && m.html.trim() ? m.html : null
  // Si el correo solo trae HTML, el texto se deduce para la lista, las citas y los reenvíos.
  const texto = m.text?.trim() ? m.text : html ? aTexto(html) : ''
  const citados = new Set(
    [...(html ?? '').matchAll(/cid:([^"'\s>)]+)/gi)].map((c) => {
      try {
        return normalizarCid(decodeURIComponent(c[1]!))
      } catch {
        return normalizarCid(c[1]!)
      }
    })
  )

  const adjuntos = m.attachments.map((a, i): AdjuntoInterpretado => {
    const cid = a.cid ? normalizarCid(a.cid) : null
    const real = tipoReal(a.content)
    return {
      nombre: nombreSeguro(a.filename, `adjunto-${i + 1}`),
      tipo: real?.tipo ?? (a.contentType || 'application/octet-stream').toLowerCase(),
      cid,
      enLinea: cid !== null && citados.has(cid) && real?.previsualizacion === 'imagen',
      contenido: a.content
    }
  })

  const de = direcciones(m.from)[0] ?? { nombre: '', direccion: '' }
  return {
    messageId: m.messageId ?? null,
    inReplyTo: m.inReplyTo ?? null,
    referencias: m.references ? [m.references].flat() : [],
    fecha: m.date && !Number.isNaN(m.date.getTime()) ? m.date.getTime() : fechaRespaldo,
    de,
    para: direcciones(m.to),
    cc: direcciones(m.cc),
    responderA: direcciones(m.replyTo),
    asunto: limpio((m.subject ?? '').replace(/\s+/g, ' ')),
    texto,
    html,
    extracto: resumir(texto),
    adjuntos
  }
}

export function resumir(texto: string): string {
  return limpio(
    texto
      .split('\n')
      .filter((l) => !l.startsWith('>'))
      .join(' ')
      .replace(/\[?https?:\/\/\S+\]?/g, '')
      .replace(/[-_=*]{3,}/g, ' ')
      .replace(/\s+/g, ' ')
  ).slice(0, 180)
}
