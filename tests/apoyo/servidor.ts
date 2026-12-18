import { createServer, connect, type AddressInfo, type Server, type Socket } from 'node:net'
import * as tls from 'node:tls'
import hoodiecrow from 'hoodiecrow-imap'
import { generate } from 'selfsigned'
import { SMTPServer } from 'smtp-server'

/** Servidor IMAP y SMTP local, en memoria y con TLS. Nada sale del equipo. */

export async function certificado(nombre = 'localhost') {
  const c = await generate([{ name: 'commonName', value: nombre }], {
    keySize: 2048,
    extensions: [
      { name: 'basicConstraints', cA: true },
      { name: 'subjectAltName', altNames: [{ type: 2, value: nombre }] }
    ]
  } as never)
  return { key: c.private, cert: c.cert }
}

/** La app no tiene forma de saltarse el certificado: en las pruebas se añade como autoridad de confianza. */
export function confiar(cert: string) {
  tls.setDefaultCACertificates([...tls.getCACertificates('default'), cert])
}

export async function hasta(cond: () => unknown, que = 'la condición', ms = 8000) {
  const fin = Date.now() + ms
  while (!(await cond())) {
    if (Date.now() > fin) throw new Error(`No se ha cumplido a tiempo: ${que}`)
    await new Promise((r) => setTimeout(r, 20))
  }
}

/** Intermediario TCP, para cortar y devolver la conexión a voluntad. */
class Puerta {
  private abiertos = new Set<Socket>()
  private servidor!: Server
  puerto = 0
  cortada = false
  async abrir(destino: number) {
    this.servidor = createServer((s) => {
      if (this.cortada) return s.destroy()
      const d = connect(destino, '127.0.0.1')
      for (const x of [s, d]) {
        this.abiertos.add(x)
        x.on('error', () => {})
        x.on('close', () => {
          this.abiertos.delete(x)
          s.destroy()
          d.destroy()
        })
      }
      s.pipe(d).pipe(s)
    })
    await new Promise<void>((r) => this.servidor.listen(0, '127.0.0.1', r))
    this.puerto = (this.servidor.address() as AddressInfo).port
  }
  cortar() {
    this.cortada = true
    for (const s of this.abiertos) s.destroy()
  }
  cerrar() {
    this.cortar()
    this.servidor.close()
  }
}

export interface Recibido {
  de: string
  para: string[]
  crudo: string
}

interface Opciones {
  credenciales: { key: string; cert: string }
  plugins?: string[]
  inbox?: { raw: string; flags?: string[]; internaldate?: string }[]
  starttls?: boolean
  /** Como Gmail: al aceptar un envío, el propio servidor lo guarda en Enviados. */
  guardaEnviados?: boolean
  sinPapelera?: boolean
  spam?: { raw: string; flags?: string[] }[]
  usuario?: string
  /** Permiso OAuth2 que se acepta. Se puede cambiar en `control`. */
  token?: string
}

export async function servidorCorreo(o: Opciones) {
  const usuario = o.usuario ?? 'yo'
  const oauth = { accessToken: o.token ?? '' }
  const imap = hoodiecrow({
    plugins: ['ID', 'IDLE', 'SPECIAL-USE', ...(o.token ? ['XOAUTH2', 'SASL-IR'] : ['AUTH-PLAIN']), ...(o.starttls ? ['STARTTLS'] : []), ...(o.plugins ?? ['UIDPLUS', 'MOVE'])],
    secureConnection: !o.starttls,
    credentials: o.credenciales,
    users: { [usuario]: { password: 'clave-secreta-1', xoauth2: oauth } },
    storage: {
      INBOX: { messages: o.inbox ?? [] },
      '': {
        separator: '/',
        folders: {
          Enviados: { 'special-use': '\\Sent' },
          'Correo no deseado': { 'special-use': '\\Junk', messages: o.spam ?? [] },
          ...(o.sinPapelera ? {} : { Papelera: { 'special-use': '\\Trash' } })
        }
      }
    }
  })
  // Copia las opciones: se vuelve a enlazar para poder cambiar el permiso sobre la marcha.
  imap.getUser(usuario).xoauth2 = oauth
  await new Promise<void>((r) => imap.listen(0, r))
  const puerta = new Puerta()
  await puerta.abrir(imap.server.address().port)

  const recibidos: Recibido[] = []
  const control = { rechazarMensaje: false, smtpDesactivado: false, oauth }
  const smtp = new SMTPServer({
    secure: !o.starttls,
    ...o.credenciales,
    authOptional: false,
    ...(o.token ? { authMethods: ['XOAUTH2'] } : {}),
    onAuth: (a, _s, fin) =>
      control.smtpDesactivado ? fin(Object.assign(new Error('5.7.139 Authentication unsuccessful, SmtpClientAuthentication is disabled for the Mailbox.'), { responseCode: 535 }))
      : a.username === usuario && (o.token ? a.accessToken === oauth.accessToken : a.password === 'clave-secreta-1') ? fin(null, { user: 'yo' }) : fin(new Error('Invalid login')),
    onRcptTo: (d, _s, fin) => fin(d.address.startsWith('noexiste') ? Object.assign(new Error('No such user'), { responseCode: 550 }) : null),
    onData: (flujo, s, fin) => {
      const trozos: Buffer[] = []
      flujo.on('data', (b: Buffer) => trozos.push(b))
      flujo.on('end', () => {
        if (control.rechazarMensaje) return fin(Object.assign(new Error('Rejected'), { responseCode: 554 }))
        const crudo = Buffer.concat(trozos).toString('binary')
        recibidos.push({ de: s.envelope.mailFrom ? s.envelope.mailFrom.address : '', para: s.envelope.rcptTo.map((r) => r.address), crudo })
        if (o.guardaEnviados) imap.appendMessage('Enviados', ['\\Seen'], new Date(), crudo)
        fin()
      })
    }
  })
  smtp.on('error', () => {})
  await new Promise<void>((r) => smtp.listen(0, '127.0.0.1', () => r()))

  const seguridad = o.starttls ? ('starttls' as const) : ('tls' as const)
  return {
    imap, recibidos, puerta, control,
    carpeta: (n: string): { messages: { flags: string[]; raw: string; uid: number }[]; uidvalidity: number; UIDVALIDITY?: number } => imap.getMailbox(n),
    entra: (raw: string, flags: string[] = []) => imap.appendMessage('INBOX', flags, new Date(), raw),
    servidores: {
      imap: { host: 'localhost', puerto: puerta.puerto, seguridad },
      smtp: { host: 'localhost', puerto: (smtp.server.address() as AddressInfo).port, seguridad }
    },
    cerrar() {
      puerta.cerrar()
      imap.close()
      smtp.close()
    }
  }
}

export function correo(n: number | string, op: { fecha?: Date; cuerpo?: string; cabeceras?: string[] } = {}) {
  // El servidor de pruebas guarda cada byte como un carácter.
  const bytes = (t: string) => Buffer.from(t).toString('latin1')
  const codificado = (t: string) => `=?utf-8?B?${Buffer.from(t).toString('base64')}?=`
  const id = String(n).normalize('NFD').replace(/[^\w]/g, '')
  return [
    `From: ${codificado(`Persona ${n}`)} <p${id}@fuera.example>`, 'To: yo@mio.example', `Subject: ${codificado(`Asunto ${n}`)}`, `Message-ID: <${id}@fuera.example>`,
    `Date: ${(op.fecha ?? new Date()).toUTCString().replace('GMT', '+0000')}`, ...(op.cabeceras ?? ['Content-Type: text/plain; charset=utf-8']),
    '', bytes(op.cuerpo ?? `Cuerpo ${n}`)
  ].join('\r\n')
}
