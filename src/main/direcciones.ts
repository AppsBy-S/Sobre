import addressparser from 'nodemailer/lib/addressparser'
import type { Direccion } from '../compartido/tipos'

const VALIDA = /^[^\s@<>(),;:"\\[\]]+@(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+[\p{L}\p{N}-]{2,}$/u

export const direccionValida = (d: string) => d.length <= 254 && VALIDA.test(d)

/** Interpreta lo escrito en Para, CC o CCO. Acepta comas, puntos y coma y saltos de línea. */
export function analizarDestinatarios(texto: string): { validas: Direccion[]; invalidas: string[] } {
  const validas: Direccion[] = []
  const invalidas: string[] = []
  for (const d of addressparser(texto.replace(/[\r\n]+/g, ','), { flatten: true })) {
    if (d.address && direccionValida(d.address)) validas.push({ nombre: d.name ?? '', direccion: d.address })
    else if (d.address || d.name) invalidas.push(d.address || d.name)
  }
  return { validas, invalidas }
}
