import type { Almacen, BorradorCompleto } from './almacen'
import { escapar, sanearHtml } from './sanear'

const conSaltos = (t: string) => escapar(t).replace(/\r?\n/g, '<br>\n')

/**
 * Prepara el original para reenviarlo con su diseño. Se guarda ya saneado: lo que no es seguro
 * para quien lo recibe aquí tampoco se manda a otros.
 */
export function prepararHtmlReenvio(cabecera: string, html: string, cids: Map<string, number>) {
  const usados = new Map<string, number>()
  const limpio = sanearHtml(html, {
    permitirRemotas: true,
    senalarEnganos: false,
    resolverCid: (cid) => {
      const indice = cids.get(cid.toLowerCase())
      if (indice === undefined) return null
      usados.set(cid.toLowerCase(), indice)
      return `cid:${encodeURI(cid.toLowerCase())}`
    }
  }).html
  return { html: `<div>${conSaltos(cabecera)}</div>\n<br>\n${limpio}`, usados }
}

/** Texto, HTML y adjuntos de un borrador, tal como los espera nodemailer. */
export function contenidoBorrador(b: BorradorCompleto, almacen: Almacen) {
  const attachments = almacen.contenidoAdjuntos(b.id).map((a) => ({
    filename: a.nombre,
    content: Buffer.from(a.contenido),
    ...(a.cid ? { cid: a.cid, contentDisposition: 'inline' as const } : {}),
    ...(a.tipo ? { contentType: a.tipo } : {})
  }))
  if (!b.html) return { text: b.texto, attachments }
  const nota = b.texto.trimEnd()
  return {
    text: `${nota}\n\n${b.cita ?? ''}`,
    html: `${nota ? `<div>${conSaltos(nota)}</div>\n<br>\n` : ''}${b.html}`,
    attachments
  }
}
