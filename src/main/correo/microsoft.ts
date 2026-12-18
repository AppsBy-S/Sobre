import { createHash, randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { ErrorVisible } from '../servicio'

/**
 * Inicio de sesión con Microsoft (OAuth2 con PKCE). La contraseña se escribe en el navegador, en la
 * página de Microsoft: Sobre solo recibe permiso para leer y enviar el correo.
 */

export const MICROSOFT = 'https://login.microsoftonline.com'
const PERMISOS = 'https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send offline_access'
const PERSONAL = /@(outlook|hotmail|live|msn)\.[a-z.]+$/i
const MAX_ESPERA = 5 * 60_000

/** La sesión ya no vale y hace falta que la persona vuelva a entrar. */
export class ErrorSesion extends ErrorVisible {
  readonly code = 'EAUTH'
}

export interface Aplicacion {
  /** Identificador de la aplicación registrada en Microsoft. No es secreto. */
  cliente: string
  direccion: string
  base?: string
}

export interface Permiso {
  acceso: string
  renovacion: string
  caduca: number
}

const ruta = (a: Aplicacion, paso: string) =>
  `${a.base ?? MICROSOFT}/${PERSONAL.test(a.direccion) ? 'consumers' : 'common'}/oauth2/v2.0/${paso}`

async function pedirPermiso(a: Aplicacion, datos: Record<string, string>, senal?: AbortSignal): Promise<Permiso> {
  const plazo = AbortSignal.timeout(20_000)
  const r = await fetch(ruta(a, 'token'), {
    method: 'POST',
    redirect: 'error',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: a.cliente, scope: PERMISOS, ...datos }).toString(),
    signal: senal ? AbortSignal.any([senal, plazo]) : plazo
  })
  const j = (await r.json().catch(() => ({}))) as Record<string, unknown>
  if (r.ok && typeof j.access_token === 'string') {
    const renovacion = typeof j.refresh_token === 'string' ? j.refresh_token : datos.refresh_token
    if (!renovacion) throw new ErrorVisible('Microsoft no ha dado permiso para mantener la sesión abierta.')
    return { acceso: j.access_token, renovacion, caduca: Date.now() + (Number(j.expires_in) || 3600) * 1000 }
  }
  if (j.error === 'invalid_grant' || j.error === 'interaction_required')
    throw new ErrorSesion('La sesión de Microsoft ha caducado. Edita la cuenta para volver a entrar.')
  if (j.error === 'unauthorized_client' || j.error === 'invalid_client')
    throw new ErrorSesion('Microsoft no acepta el identificador de aplicación. Revisa que sea el correcto y que esté registrado como aplicación de escritorio.')
  // Cualquier otro fallo puede ser pasajero.
  throw new Error(`Microsoft ha respondido ${r.status}`)
}

const PAGINA = (t: string) =>
  `<!doctype html><html lang="es"><meta charset="utf-8"><title>Sobre</title><body style="font:16px system-ui;margin:15vh auto;max-width:30em;padding:0 1em"><p>${t}</p></body></html>`

/** Abre la página de Microsoft y espera la respuesta en una dirección local que solo vive ese rato. */
export async function iniciarSesion(a: Aplicacion, abrir: (url: string) => void, senal: AbortSignal): Promise<Permiso> {
  const verificador = randomBytes(48).toString('base64url')
  const estado = randomBytes(24).toString('base64url')
  const servidores: Server[] = []
  const cancelado = () => new ErrorVisible('Has cancelado el inicio de sesión.')
  let plazo: NodeJS.Timeout | undefined
  let alCancelar = () => {}
  try {
    let puerto = 0
    const codigo = await new Promise<string>((bien, mal) => {
      alCancelar = () => mal(cancelado())
      if (senal.aborted) return alCancelar()
      senal.addEventListener('abort', alCancelar)
      plazo = setTimeout(() => mal(new ErrorVisible('No se ha terminado el inicio de sesión a tiempo. Inténtalo otra vez.')), MAX_ESPERA)
      const nuevo = () => createServer((q, r) => {
        const url = new URL(q.url ?? '/', 'http://localhost')
        const responder = (n: number, t: string) => r.writeHead(n, {
          'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'close',
          'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'"
        }).end(PAGINA(t))
        // Sin el estado de este intento, la petición no viene de la página que se ha abierto.
        if (q.method !== 'GET' || url.pathname !== '/' || url.searchParams.get('state') !== estado) return responder(404, 'Aquí no hay nada.')
        const c = url.searchParams.get('code')
        if (c) {
          responder(200, 'Ya puedes cerrar esta pestaña y volver a Sobre.')
          bien(c)
        } else {
          responder(200, 'No se ha dado permiso. Vuelve a Sobre para intentarlo otra vez.')
          mal(new ErrorVisible('Microsoft no ha dado permiso para entrar en la cuenta.'))
        }
      })
      const escuchar = (host: string, n: number) => new Promise<void>((ok, no) => {
        const s = nuevo()
        s.once('error', no)
        s.listen(n, host, () => {
          servidores.push(s)
          puerto = (s.address() as AddressInfo).port
          ok()
        })
      })
      void (async () => {
        await escuchar('127.0.0.1', 0)
        // «localhost» puede ser también la dirección IPv6.
        await escuchar('::1', puerto).catch(() => {})
        if (senal.aborted) return
        abrir(`${ruta(a, 'authorize')}?${new URLSearchParams({
          client_id: a.cliente, response_type: 'code', response_mode: 'query', redirect_uri: `http://localhost:${puerto}`,
          scope: PERMISOS, state: estado, login_hint: a.direccion,
          code_challenge: createHash('sha256').update(verificador).digest('base64url'), code_challenge_method: 'S256'
        })}`)
      })().catch(mal)
    })
    return await pedirPermiso(a, {
      grant_type: 'authorization_code', code: codigo, redirect_uri: `http://localhost:${puerto}`, code_verifier: verificador
    }, senal)
  } catch (e) {
    if (senal.aborted) throw cancelado()
    if (e instanceof ErrorVisible) throw e
    throw new ErrorVisible('No se ha podido completar el inicio de sesión con Microsoft. Revisa tu conexión a internet.')
  } finally {
    clearTimeout(plazo)
    senal.removeEventListener('abort', alCancelar)
    for (const s of servidores) s.close()
  }
}

/** Da siempre un permiso vigente. Microsoft cambia el de renovación cada vez, así que hay que guardarlo. */
export class SesionMicrosoft {
  private enCurso: Promise<string> | null = null
  private acceso = ''
  private caduca = 0

  constructor(private app: Aplicacion, private renovacion: string, private guardar: (renovacion: string) => void, permiso?: Permiso) {
    if (permiso) this.poner(permiso)
  }

  private poner(p: Permiso) {
    this.acceso = p.acceso
    this.caduca = p.caduca
    this.renovacion = p.renovacion
  }

  obtener(): Promise<string> {
    if (this.acceso && Date.now() < this.caduca - 5 * 60_000) return Promise.resolve(this.acceso)
    return (this.enCurso ??= pedirPermiso(this.app, { grant_type: 'refresh_token', refresh_token: this.renovacion })
      .then((p) => {
        const cambia = p.renovacion !== this.renovacion
        this.poner(p)
        if (cambia) this.guardar(p.renovacion)
        return p.acceso
      })
      .finally(() => (this.enCurso = null)))
  }

  olvidar() {
    this.acceso = ''
  }
}
