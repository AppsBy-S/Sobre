import { X509Certificate } from 'node:crypto'
import { connect as conectarTcp } from 'node:net'
import { connect as conectarTls } from 'node:tls'
import type { Servidor } from '../../compartido/tipos'

const LOCAL = new Set(['127.0.0.1', '::1', 'localhost'])

/**
 * Proton Mail Bridge funciona en este mismo equipo con un certificado propio, que ninguna autoridad
 * avala. Al añadir la cuenta se lee ese certificado y, desde entonces, solo se acepta ese. Aquí no se
 * envía ningún dato: la contraseña va después, por una conexión que ya lo comprueba.
 */
export function leerCertificado(s: Servidor): Promise<string> {
  if (!LOCAL.has(s.host)) return Promise.reject(new Error('Solo para servidores de este equipo'))
  return new Promise((bien, mal) => {
    const z = conectarTcp({ host: s.host, port: s.puerto })
    z.setTimeout(8000, () => z.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })))
    z.on('error', mal)
    z.on('close', () => mal(Object.assign(new Error('closed'), { code: 'ECONNREFUSED' })))
    const cifrar = () => {
      const t = conectarTls({ socket: z, rejectUnauthorized: false }, () => {
        const c = t.getPeerCertificate()
        t.destroy()
        z.destroy()
        if (c?.raw) bien(new X509Certificate(c.raw).toString())
        else mal(new Error('Sin certificado'))
      })
      t.on('error', mal)
    }
    if (s.seguridad === 'tls') return void z.once('connect', cifrar)
    let leido = ''
    let pedido = false
    const leer = (d: Buffer) => {
      leido += d.toString('latin1')
      if (!leido.endsWith('\n') || leido.length > 10_000) return
      if (!pedido) {
        pedido = true
        leido = ''
        z.write('a STARTTLS\r\n')
      } else if (/^a /im.test(leido)) {
        z.off('data', leer)
        if (/^a OK/im.test(leido)) cifrar()
        else mal(new Error('STARTTLS'))
      }
    }
    z.on('data', leer)
  })
}
