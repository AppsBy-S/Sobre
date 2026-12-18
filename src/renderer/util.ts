import type { Cuenta, Direccion } from '../compartido/tipos'

const hora = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit' })
const diaMes = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short' })
const conAno = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric' })
const completa = new Intl.DateTimeFormat('es-ES', { dateStyle: 'full', timeStyle: 'short' })

const medianoche = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()

export function fechaCorta(ms: number): string {
  const d = new Date(ms)
  const dias = Math.round((medianoche(new Date()) - medianoche(d)) / 86_400_000)
  if (dias <= 0) return hora.format(d)
  if (dias === 1) return 'ayer'
  return (d.getFullYear() === new Date().getFullYear() ? diaMes : conAno).format(d)
}
export const fechaCompleta = (ms: number) => completa.format(ms)

export const nombreDe = (d: Direccion) => d.nombre || d.direccion || 'Remitente desconocido'

export function tamano(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const [v, u] = bytes < 1024 * 1024 ? [bytes / 1024, 'KB'] : [bytes / 1048576, 'MB']
  return `${v.toLocaleString('es-ES', { maximumFractionDigits: v < 10 ? 1 : 0 })} ${u}`
}

export const textoError = (e: unknown) => (e instanceof Error ? e.message : 'Ha ocurrido un error inesperado.')

export const direccionDe = (cuentas: Cuenta[], id: string) => cuentas.find((c) => c.id === id)?.direccion ?? ''
