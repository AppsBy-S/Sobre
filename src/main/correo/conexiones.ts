import { X509Certificate } from 'node:crypto'
import { ImapFlow } from 'imapflow'
import { createTransport } from 'nodemailer'
import { ErrorVisible } from '../servicio'
import type { Servidor, Servidores, TipoCuenta } from '../../compartido/tipos'

/** Cómo se identifica una cuenta. La sincronización y el envío no distinguen un método de otro. */
export type Autenticacion =
  /** `certificado` es el de Proton Mail Bridge: con él, no se acepta ningún otro. */
  | { metodo: 'contrasena'; usuario: string; certificado?: string }
  | { metodo: 'oauth'; usuario: string; cliente: string }

/** Da la contraseña, o un permiso de acceso vigente si la cuenta usa OAuth2. */
export interface Secreto {
  obtener(): Promise<string>
  /** El servidor ha rechazado el último: el siguiente tiene que ser nuevo. */
  olvidar(): void
}
export const fijo = (valor: string): Secreto => ({ obtener: () => Promise.resolve(valor), olvidar: () => {} })

export interface DatosConexion {
  tipo: TipoCuenta
  servidores: Servidores
  autenticacion: Autenticacion
}

// Nunca se relaja: un certificado no válido corta la conexión.
const TLS = { rejectUnauthorized: true, minVersion: 'TLSv1.2' } as const
const huella = (pem: string) => new X509Certificate(pem).fingerprint256
const tlsDe = (a: Autenticacion) => {
  const propio = a.metodo === 'contrasena' ? a.certificado : undefined
  if (!propio) return TLS
  return {
    ...TLS,
    ca: [propio],
    checkServerIdentity: (_h: string, c: { fingerprint256: string }) =>
      c.fingerprint256 === huella(propio) ? undefined : Object.assign(new Error('Otro certificado'), { code: 'CERT_CAMBIADO' })
  }
}

export function clienteImap(d: DatosConexion, secreto: string): ImapFlow {
  const { host, puerto, seguridad } = d.servidores.imap
  const c = new ImapFlow({
    host,
    port: puerto,
    secure: seguridad === 'tls',
    // Con STARTTLS, si el servidor no lo ofrece se falla en vez de seguir sin cifrar.
    ...(seguridad === 'starttls' ? { doSTARTTLS: true } : {}),
    auth: { user: d.autenticacion.usuario, ...(d.autenticacion.metodo === 'oauth' ? { accessToken: secreto } : { pass: secreto }) },
    tls: tlsDe(d.autenticacion),
    logger: false,
    connectionTimeout: 20_000,
    greetingTimeout: 15_000,
    maxIdleTime: 9 * 60_000
  })
  // Sin escucha, un error de red tumbaría el proceso. El cierre se trata en «close».
  c.on('error', () => {})
  return c
}

export function transporteSmtp(d: DatosConexion, secreto: string) {
  const { host, puerto, seguridad } = d.servidores.smtp
  return createTransport({
    host,
    port: puerto,
    secure: seguridad === 'tls',
    requireTLS: seguridad === 'starttls',
    auth: d.autenticacion.metodo === 'oauth'
      ? { type: 'OAuth2', user: d.autenticacion.usuario, accessToken: secreto }
      : { user: d.autenticacion.usuario, pass: secreto },
    tls: tlsDe(d.autenticacion),
    logger: false,
    connectionTimeout: 20_000,
    greetingTimeout: 15_000,
    socketTimeout: 90_000,
    disableFileAccess: true,
    disableUrlAccess: true
  })
}

interface ErrorRed {
  code?: string
  originalCode?: string
  message?: string
  response?: string
  authenticationFailed?: boolean
  serverResponseCode?: string
  responseCode?: number
  cause?: unknown
}

export const esFalloDeClave = (e: unknown) => {
  const x = e as ErrorRed
  return x?.code === 'EAUTH' || (x?.authenticationFailed === true && x.serverResponseCode !== 'UNAVAILABLE')
}

const CLAVE_RECHAZADA: Record<TipoCuenta, string> = {
  gmail: 'Gmail no acepta la contraseña. Usa una contraseña de aplicación de 16 letras, no la normal de Google.',
  outlook: 'Microsoft no deja entrar. Comprueba que has iniciado sesión con esta misma dirección y que IMAP está activado en los ajustes de Outlook.',
  proton: 'Bridge no acepta la contraseña. Copia la que muestra Proton Mail Bridge para esta dirección, no la de Proton.',
  dominio: 'El servidor no acepta el usuario o la contraseña.'
}

const codigosDe = (x: ErrorRed) => [x.code, x.originalCode, (x.cause as ErrorRed | undefined)?.code, x.message].filter(Boolean).join(' ')
const CERTIFICADO = /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER|ALTNAME/i

export const esFalloDeCertificado = (e: unknown) => CERTIFICADO.test(codigosDe((e ?? {}) as ErrorRed))

/** Traduce un fallo técnico a una frase que diga qué mirar. */
export function explicar(e: unknown, s: Servidor, tipo: TipoCuenta): string {
  const x = (e ?? {}) as ErrorRed
  const codigos = codigosDe(x)
  if (e instanceof ErrorVisible) return e.message
  if (tipo === 'outlook' && /5\.7\.139|SmtpClientAuthentication/i.test(`${x.response} ${x.message}`))
    return 'Microsoft tiene desactivado el envío desde otros programas (SMTP) en esta cuenta, así que Sobre no puede usarla.'
  if (esFalloDeClave(e)) return CLAVE_RECHAZADA[tipo]
  if (tipo === 'proton') {
    if (/ECONNREFUSED/.test(codigos)) return `Proton Mail Bridge no responde en el puerto ${s.puerto}. Ábrelo y comprueba el puerto en sus ajustes.`
    if (CERTIFICADO.test(codigos)) return 'El certificado de Proton Mail Bridge ha cambiado. Si lo has reinstalado, edita la cuenta y escribe la contraseña nueva de Bridge.'
  }
  if (/ENOTFOUND|EAI_AGAIN|EDNS/.test(codigos)) return `No se encuentra el servidor ${s.host}. Revisa el nombre y tu conexión a internet.`
  if (/ERR_TLS_CERT_ALTNAME_INVALID|altnames/i.test(codigos)) return `El certificado no corresponde a ${s.host}. Pregunta a tu proveedor el nombre exacto del servidor.`
  if (/EXPIRED/.test(codigos)) return `El certificado de ${s.host} está caducado, así que la conexión no es segura.`
  if (CERTIFICADO.test(codigos)) return `No se puede comprobar el certificado de ${s.host}, así que la conexión no es segura.`
  if (/WRONG_VERSION|wrong version|SSL routines|EPROTO|packet length/i.test(codigos))
    return `${s.host} no usa ${s.seguridad === 'tls' ? 'TLS' : 'STARTTLS'} en el puerto ${s.puerto}. Prueba con ${s.seguridad === 'tls' ? 'STARTTLS' : 'TLS'}.`
  if (/STARTTLS/i.test(codigos)) return `${s.host} no ofrece STARTTLS en el puerto ${s.puerto}. Prueba con TLS.`
  if (/ECONNREFUSED/.test(codigos)) return `${s.host} rechaza la conexión en el puerto ${s.puerto}. Revisa el puerto.`
  if (/TIMEOUT|TIMEDOUT|timed out|GreetingTimeout/i.test(codigos))
    return `${s.host} no responde en el puerto ${s.puerto}. Revisa el servidor, el puerto y la seguridad.`
  return `No se ha podido conectar con ${s.host} en el puerto ${s.puerto}.`
}

export async function probarImap(d: DatosConexion, secreto: string) {
  const c = clienteImap(d, secreto)
  try {
    await c.connect()
    return { ok: true, mensaje: 'Conexión correcta.' }
  } catch (e) {
    return { ok: false, mensaje: explicar(e, d.servidores.imap, d.tipo) }
  } finally {
    c.close()
  }
}

export async function probarSmtp(d: DatosConexion, secreto: string) {
  const t = transporteSmtp(d, secreto)
  try {
    await t.verify()
    return { ok: true, mensaje: 'Conexión correcta.' }
  } catch (e) {
    return { ok: false, mensaje: explicar(e, d.servidores.smtp, d.tipo) }
  } finally {
    t.close()
  }
}
