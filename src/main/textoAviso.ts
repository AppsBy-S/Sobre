import type { ResumenMensaje } from '../compartido/tipos'

// El remitente escribe estos textos: fuera controles, cambios de dirección y marcas.
const plano = (t: string) =>
  // eslint-disable-next-line no-control-regex
  t.replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').replace(/</g, '‹').replace(/>/g, '›').trim().slice(0, 140)

const quien = (m: ResumenMensaje) => plano(m.de.nombre) || plano(m.de.direccion) || 'Remitente desconocido'

export function textoAviso(nuevos: ResumenMensaje[]): { title: string; body: string } {
  if (nuevos.length === 1) return { title: quien(nuevos[0]!), body: plano(nuevos[0]!.asunto) || 'Sin asunto' }
  const nombres = [...new Set(nuevos.map(quien))]
  return {
    title: `${nuevos.length} correos nuevos`,
    body: nombres.length > 3 ? `${nombres.slice(0, 3).join(', ')} y más` : nombres.join(', ')
  }
}
