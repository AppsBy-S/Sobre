import { promises as dns } from 'node:dns'
import { connect as conectarTcp } from 'node:net'
import { connect as conectarTls } from 'node:tls'
import { GMAIL } from '../../compartido/proveedores'
import type { Servidor, Servidores } from '../../compartido/tipos'

/**
 * Busca los servidores preguntando solo al propio dominio y a su DNS. No se consulta ningún
 * directorio de terceros ni se envía la dirección completa.
 */

const HOST = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9-]{2,}$/i
const limpio = (h: string) => h.trim().toLowerCase().replace(/\.$/, '')

/** Formato de autoconfiguración de Thunderbird, que publican muchos alojamientos. */
export function leerAutoconfig(xml: string, dominio: string): Servidores | null {
  const leer = (etiqueta: string, tipo: string): Servidor | null => {
    for (const [, atributos, dentro] of xml.matchAll(new RegExp(`<${etiqueta}\\b([^>]*)>([\\s\\S]*?)</${etiqueta}>`, 'gi'))) {
      if (!new RegExp(`type\\s*=\\s*["']${tipo}["']`, 'i').test(atributos!)) continue
      const valor = (n: string) => new RegExp(`<${n}>\\s*([^<]*?)\\s*</${n}>`, 'i').exec(dentro!)?.[1] ?? ''
      const host = limpio(valor('hostname').replace(/%EMAILDOMAIN%/gi, dominio))
      const puerto = Number(valor('port'))
      const s = valor('socketType').toUpperCase()
      const seguridad = s === 'SSL' ? 'tls' : s === 'STARTTLS' ? 'starttls' : null
      // Se descarta cualquier servidor que se anuncie sin cifrado.
      if (seguridad && HOST.test(host) && Number.isInteger(puerto) && puerto > 0 && puerto < 65536) return { host, puerto, seguridad }
    }
    return null
  }
  const imap = leer('incomingServer', 'imap')
  const smtp = leer('outgoingServer', 'smtp')
  return imap && smtp ? { imap, smtp } : null
}

async function autoconfig(dominio: string): Promise<Servidores | null> {
  const bajar = async (url: string) => {
    const r = await fetch(url, { signal: AbortSignal.timeout(4000) })
    if (!r.ok || !r.url.startsWith('https:')) throw new Error()
    const s = leerAutoconfig((await r.text()).slice(0, 100_000), dominio)
    if (!s) throw new Error()
    return s
  }
  return Promise.any([
    bajar(`https://autoconfig.${dominio}/mail/config-v1.1.xml`),
    bajar(`https://${dominio}/.well-known/autoconfig/mail/config-v1.1.xml`)
  ]).catch(() => null)
}

async function srv(nombre: string): Promise<{ host: string; puerto: number } | null> {
  const r = await dns.resolveSrv(nombre).catch(() => [])
  const mejor = r.sort((a, b) => a.priority - b.priority || b.weight - a.weight)[0]
  const host = mejor && limpio(mejor.name)
  return host && HOST.test(host) ? { host, puerto: mejor.port } : null
}

/** Comprueba que hay un servidor de correo con certificado válido, sin identificarse. */
function responde(s: Servidor, saludo: RegExp): Promise<Servidor> {
  return new Promise((bien, mal) => {
    const z = s.seguridad === 'tls'
      ? conectarTls({ host: s.host, port: s.puerto, servername: s.host })
      : conectarTcp({ host: s.host, port: s.puerto })
    const fin = (ok: boolean) => {
      z.destroy()
      if (ok) bien(s)
      else mal(new Error())
    }
    z.setTimeout(4000, () => fin(false))
    z.on('error', () => fin(false))
    z.once('data', (d) => fin(saludo.test(d.toString('latin1'))))
  })
}

async function sondear(dominio: string, mx: string[]): Promise<Servidores | null> {
  const primero = async (hosts: string[], opciones: Omit<Servidor, 'host'>[], saludo: RegExp) => {
    const intentos = opciones.flatMap((o) => [...new Set(hosts)].map((host) => ({ host, ...o })))
    const r = await Promise.allSettled(intentos.map((s) => responde(s, saludo)))
    // Todos a la vez, pero gana el primero por orden de preferencia.
    return r.find((x) => x.status === 'fulfilled')?.value ?? null
  }
  const [imap, smtp] = await Promise.all([
    primero([`imap.${dominio}`, `mail.${dominio}`, `correo.${dominio}`, dominio, ...mx], [{ puerto: 993, seguridad: 'tls' }], /^\* (OK|PREAUTH)/),
    primero([`smtp.${dominio}`, `mail.${dominio}`, `correo.${dominio}`, dominio, ...mx],
      [{ puerto: 465, seguridad: 'tls' }, { puerto: 587, seguridad: 'starttls' }], /^220/)
  ])
  return imap && smtp ? { imap, smtp } : null
}

export async function detectarServidores(direccion: string): Promise<Servidores | null> {
  const dominio = limpio(direccion.split('@')[1] ?? '')
  if (!HOST.test(dominio)) return null
  const mx = (await dns.resolveMx(dominio).catch(() => [])).sort((a, b) => a.priority - b.priority).map((m) => limpio(m.exchange)).filter((h) => HOST.test(h))
  if (mx.some((h) => /(^|\.)(google|googlemail)\.com$/.test(h))) return GMAIL

  const [publicado, imap, smtps, smtp] = await Promise.all([
    autoconfig(dominio), srv(`_imaps._tcp.${dominio}`), srv(`_submissions._tcp.${dominio}`), srv(`_submission._tcp.${dominio}`)
  ])
  if (publicado) return publicado
  const salida: Servidor | null = smtps ? { ...smtps, seguridad: 'tls' } : smtp ? { ...smtp, seguridad: 'starttls' } : null
  if (imap && salida) return { imap: { ...imap, seguridad: 'tls' }, smtp: salida }
  return sondear(dominio, mx.slice(0, 2))
}
