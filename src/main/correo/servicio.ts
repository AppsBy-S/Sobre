import { randomUUID } from 'node:crypto'
import MailComposer from 'nodemailer/lib/mail-composer'
import { GMAIL, outlook, PROTON } from '../../compartido/proveedores'
import type {
  ConsultaBusqueda, ConsultaLista, Cuenta, FormularioCuenta, HallazgosServidor, PaginaMensajes, ResultadoPrueba, Servidor, Servidores
} from '../../compartido/tipos'
import type { Almacen, BorradorCompleto, CuentaGuardada } from '../almacen'
import { contenidoBorrador } from '../componer'
import { analizarDestinatarios } from '../direcciones'
import { ErrorVisible, type Avisar, type ServicioCorreo } from '../servicio'
import { leerCertificado } from './bridge'
import { Buzon, type OpcionesBuzon } from './buzon'
import { explicar, fijo, probarImap, probarSmtp, transporteSmtp, type DatosConexion, type Secreto } from './conexiones'
import { detectarServidores } from './deteccion'
import { iniciarSesion, SesionMicrosoft, type Aplicacion, type Permiso } from './microsoft'

/** Cifra y descifra contraseñas con el sistema operativo. */
export interface Boveda {
  cifrar(texto: string): Uint8Array
  descifrar(datos: Uint8Array): string
}

export interface OpcionesServicio extends OpcionesBuzon {
  abrirNavegador?(url: string): void
  /** Solo en las pruebas, para no usar los servidores reales. */
  microsoft?: { base: string; servidores: Servidores }
}

const conexionDe = (c: CuentaGuardada): DatosConexion => ({
  tipo: c.tipo, servidores: c.servidores, autenticacion: c.autenticacion
})

export class ServicioImap implements ServicioCorreo {
  readonly demo = false
  private buzones = new Map<string, Buzon>()
  private sesiones = new Map<string, Secreto>()
  private prueba: AbortController | null = null
  private pendiente: NodeJS.Timeout | null = null

  constructor(private almacen: Almacen, private boveda: Boveda, private avisar: Avisar, private op: OpcionesServicio = {}) {}

  arrancar() {
    for (const c of this.almacen.cuentas()) this.abrir(c)
  }

  private abrir(c: CuentaGuardada, permiso?: Permiso) {
    this.buzones.get(c.id)?.cerrar()
    this.sesiones.delete(c.id)
    let secreto: Secreto
    const avisar: Avisar = (que) => (que === 'mensajes' ? this.avisarMensajes() : this.avisar(que))
    try {
      secreto = this.secretoDe(c, permiso)
    } catch (e) {
      const b = new Buzon(c.id, conexionDe(c), fijo(''), this.almacen, avisar, this.op)
      b.estado = { tipo: 'error', mensaje: (e as Error).message }
      this.buzones.set(c.id, b)
      return
    }
    const b = new Buzon(c.id, conexionDe(c), secreto, this.almacen, avisar, this.op)
    this.buzones.set(c.id, b)
    void b.conectar()
  }

  /** Al descargar muchos mensajes seguidos, la lista se refresca a un ritmo razonable. */
  private avisarMensajes() {
    this.pendiente ??= setTimeout(() => {
      this.pendiente = null
      this.avisar('mensajes')
    }, 200)
  }

  reconectar() {
    for (const b of this.buzones.values()) b.reconectarYa()
  }

  cerrar() {
    this.cancelarPrueba()
    if (this.pendiente) clearTimeout(this.pendiente)
    for (const b of this.buzones.values()) b.cerrar()
    this.buzones.clear()
  }

  get conectado() {
    const b = [...this.buzones.values()]
    return !b.length || b.some((x) => x.estado.tipo !== 'sin-conexion')
  }

  cuentas(): Cuenta[] {
    return this.almacen.cuentas().map((c) => ({
      id: c.id, tipo: c.tipo, nombre: c.nombre, direccion: c.direccion, usuario: c.autenticacion.usuario,
      servidores: c.servidores, idAplicacion: c.autenticacion.metodo === 'oauth' ? c.autenticacion.cliente : '',
      estado: this.buzones.get(c.id)?.estado ?? { tipo: 'sin-conexion' },
      sinLeer: this.almacen.sinLeer(c.id)
    }))
  }

  // ---- Lista

  /**
   * Cada cuenta puede tener descargado hasta una fecha distinta. Para no enseñar huecos, la lista llega
   * hasta la más reciente de esas fechas y, si hace falta más, se pide a esa cuenta.
   */
  async listar(c: ConsultaLista): Promise<PaginaMensajes> {
    const ids = this.almacen.cuentas().map((x) => x.id).filter((id) => !c.cuentaId || id === c.cuentaId)
    const fallidas = new Set<string>()
    for (;;) {
      const parciales = ids.map((id) => ({ id, f: this.almacen.carpeta(id, c.carpeta) })).filter((x) => x.f && !x.f.completa)
      const alcanzables = parciales.filter((x) => this.buzones.get(x.id)?.conectado && !fallidas.has(x.id))
      const freno = alcanzables.sort((a, b) => b.f!.limite - a.f!.limite)[0]
      const filas = this.almacen.listar({ ...c, limite: c.limite + 1 }, freno?.f!.limite ?? -8.64e15)
      if (filas.length > c.limite) return { mensajes: filas.slice(0, c.limite), hayMas: true, faltaConexion: false, sincronizando: false }
      if (!freno || (!c.desde && filas.length)) {
        const primeraVez = ids.some((id) => this.buzones.get(id)?.porCargar(c.carpeta))
        return { mensajes: filas, hayMas: !!freno || parciales.length > 0, faltaConexion: !freno && parciales.length > 0, sincronizando: primeraVez }
      }
      await this.buzones.get(freno.id)!.cargarAntiguos(c.carpeta).catch(() => fallidas.add(freno.id))
    }
  }

  async buscarEnServidor(c: ConsultaBusqueda): Promise<HallazgosServidor> {
    const ids = this.almacen.cuentas().map((x) => x.id).filter((id) => !c.cuentaId || id === c.cuentaId)
    const r = await Promise.allSettled(ids.map(async (id) => this.buzones.get(id)!.buscar(c.carpeta, c.texto)))
    return {
      ids: r.flatMap((x) => (x.status === 'fulfilled' ? x.value : [])),
      incompleta: r.some((x) => x.status === 'rejected')
    }
  }

  private buzonDe(id: number): Buzon {
    const m = this.almacen.enServidor(id)
    const b = m && this.buzones.get(m.cuentaId)
    if (!b) throw new ErrorVisible('Este correo ya no está en Sobre.')
    return b
  }

  async descargar(id: number) {
    const b = this.buzonDe(id)
    if (!b.conectado) throw new ErrorVisible('Este correo todavía no está descargado y ahora no hay conexión.')
    await b.descargar(id)
  }

  async marcarLeido(id: number) {
    const m = this.almacen.enServidor(id)
    if (!m || !this.almacen.marcarLeido(id)) return
    this.avisar('estado')
    this.avisarMensajes()
    // Si no hay conexión, queda apuntado y se envía al recuperarla.
    await this.buzones.get(m.cuentaId)?.marcarLeidos(m.carpeta).catch(() => {})
  }

  async mover(id: number, destino: 'papelera' | 'recibidos') {
    const b = this.buzonDe(id)
    if (!b.conectado) throw new ErrorVisible('No hay conexión. El correo sigue en su sitio.')
    await b.mover(id, destino)
  }

  // ---- Enviar

  async enviar(b: BorradorCompleto): Promise<string | null> {
    const cuenta = this.almacen.cuentas().find((c) => c.id === b.cuentaId)
    if (!cuenta) throw new ErrorVisible('Elige una cuenta remitente.')
    const [para, cc, cco] = [b.para, b.cc, b.cco].map((t) => analizarDestinatarios(t).validas)
    const campo = (l: typeof para) => l!.map((d) => ({ name: d.nombre, address: d.direccion }))
    const fecha = new Date()
    const messageId = `<${b.messageId}@${cuenta.direccion.split('@')[1]}>`
    const contenido = contenidoBorrador(b, this.almacen)
    const componer = (conCco: boolean) => {
      const nodo = new MailComposer({
        from: { name: cuenta.nombre, address: cuenta.direccion },
        to: campo(para), cc: campo(cc), bcc: campo(cco),
        subject: b.asunto, date: fecha, messageId,
        ...(b.inReplyTo ? { inReplyTo: b.inReplyTo } : {}),
        ...(b.referencias.length ? { references: b.referencias } : {}),
        ...contenido,
        disableFileAccess: true, disableUrlAccess: true
      }).compile()
      // Los destinatarios en copia oculta solo figuran en la copia propia.
      ;(nodo as unknown as { keepBcc: boolean }).keepBcc = conCco
      return nodo.build()
    }

    const secreto = this.secretoDe(cuenta)
    let transporte: ReturnType<typeof transporteSmtp> | undefined
    let rechazados: string[]
    try {
      transporte = transporteSmtp(conexionDe(cuenta), await secreto.obtener())
      const destinos = [...new Set([...para!, ...cc!, ...cco!].map((d) => d.direccion))]
      const r = await transporte.sendMail({ envelope: { from: cuenta.direccion, to: destinos }, raw: await componer(false) })
      rechazados = (r.rejected ?? []).map(String)
    } catch (e) {
      if ((e as { code?: string }).code === 'EAUTH') secreto.olvidar()
      throw new ErrorVisible(this.motivo(e, cuenta))
    } finally {
      transporte?.close()
    }

    // A partir de aquí el mensaje ya ha salido: ningún fallo posterior debe parecer un fallo de envío.
    this.almacen.guardarCopia(cuenta.id, messageId, fecha.getTime(), await componer(true))
    void this.buzones.get(cuenta.id)?.trasEnviar().catch(() => {})
    return rechazados.length ? `Enviado, pero el servidor ha rechazado a ${rechazados.join(', ')}.` : null
  }

  private motivo(e: unknown, cuenta: CuentaGuardada): string {
    const x = e as { code?: string; command?: string; responseCode?: number; rejected?: string[] }
    if (x.command === 'DATA' && !x.responseCode)
      return 'La conexión se ha cortado al terminar y no se sabe si el mensaje ha salido. Mira en Enviados antes de reintentar.'
    if (x.code === 'EENVELOPE')
      return `El servidor no acepta ${x.rejected?.length ? `a ${x.rejected.join(', ')}` : 'el remitente o los destinatarios'}. No se ha enviado nada.`
    if (x.responseCode === 552) return 'El mensaje es demasiado grande para el servidor. Quita algún adjunto.'
    if (x.code === 'EMESSAGE' || (x.responseCode ?? 0) >= 500 && x.code !== 'EAUTH')
      return 'El servidor de salida ha rechazado el mensaje. No se ha enviado nada y el texto está a salvo.'
    return `${explicar(e, cuenta.servidores.smtp, cuenta.tipo)} No se ha enviado nada.`
  }

  /** La misma sesión sirve para recibir y enviar: así no se renueva dos veces a la vez. */
  private secretoDe(c: CuentaGuardada, permiso?: Permiso): Secreto {
    const a = c.autenticacion
    if (a.metodo === 'contrasena') return fijo(this.clave(c))
    let s = this.sesiones.get(c.id)
    if (!s) {
      const app = { cliente: a.cliente, direccion: a.usuario, base: this.op.microsoft?.base }
      const sesion: Secreto = new SesionMicrosoft(app, this.clave(c), (renovacion) => {
        // Si entretanto se ha vuelto a entrar, la sesión guardada es otra.
        if (this.sesiones.get(c.id) === sesion) this.almacen.guardarSecreto(c.id, this.boveda.cifrar(renovacion))
      }, permiso)
      this.sesiones.set(c.id, (s = sesion))
    }
    return s
  }

  private clave(c: CuentaGuardada): string {
    try {
      return this.boveda.descifrar(c.secreto)
    } catch {
      throw new ErrorVisible(c.tipo === 'outlook'
        ? 'No se ha podido leer la sesión guardada. Edita la cuenta para volver a entrar.'
        : 'No se ha podido leer la contraseña guardada. Vuelve a escribirla en Cuentas.')
    }
  }

  // ---- Cuentas

  detectarServidores(direccion: string): Promise<Servidores | null> {
    return detectarServidores(direccion)
  }

  cancelarPrueba() {
    this.prueba?.abort()
    this.prueba = null
  }

  async probarYGuardarCuenta(f: FormularioCuenta): Promise<ResultadoPrueba> {
    this.cancelarPrueba()
    const { signal } = (this.prueba = new AbortController())
    const previa = this.almacen.cuentas().find((c) => c.id === f.id)
    // Si el sistema no puede guardar secretos de forma segura, se dice antes de pedir nada.
    this.boveda.cifrar('prueba')
    const { datos, acceso, guardado, permiso } = f.tipo === 'outlook'
      ? await this.entrarEnMicrosoft(f, previa, signal)
      : await this.conContrasena(f, previa)

    const [imap, smtp] = await Promise.all([probarImap(datos, acceso), probarSmtp(datos, acceso)])
    if (signal.aborted) throw new ErrorVisible('Has cancelado la prueba. No se ha guardado nada.')
    if (!imap.ok || !smtp.ok) return { imap, smtp, guardada: false }

    const cuenta: CuentaGuardada = {
      id: previa?.id ?? randomUUID(), tipo: f.tipo, nombre: f.nombre, direccion: f.direccion,
      servidores: datos.servidores, autenticacion: datos.autenticacion, secreto: this.boveda.cifrar(guardado())
    }
    const otroBuzon = previa && (previa.servidores.imap.host !== cuenta.servidores.imap.host || previa.autenticacion.usuario !== cuenta.autenticacion.usuario)
    this.buzones.get(cuenta.id)?.cerrar()
    this.almacen.transaccion(() => {
      if (otroBuzon) this.almacen.eliminarDeCuenta(cuenta.id)
      this.almacen.guardarCuenta(cuenta)
    })
    this.abrir(cuenta, permiso)
    this.avisar('estado')
    return { imap, smtp, guardada: true }
  }

  private async conContrasena(f: FormularioCuenta, previa?: CuentaGuardada) {
    const proton = f.tipo === 'proton'
    const usuario = f.tipo === 'dominio' ? f.usuario : f.direccion
    const local = (s: Servidor): Servidor => ({ ...s, host: PROTON.imap.host })
    const servidores = f.tipo === 'gmail' ? GMAIL : proton ? { imap: local(f.servidores.imap), smtp: local(f.servidores.smtp) } : f.servidores
    let secreto = f.tipo === 'gmail' ? f.contrasena.replace(/\s+/g, '') : f.contrasena
    let certificado: string | undefined
    if (!secreto) {
      if (!previa) throw new ErrorVisible('Escribe la contraseña.')
      // La contraseña guardada solo se usa donde ya se usaba.
      const igual = (a: Servidores) => JSON.stringify([a.imap.host, a.smtp.host])
      if (igual(previa.servidores) !== igual(servidores) || previa.autenticacion.usuario !== usuario)
        throw new ErrorVisible('Al cambiar el usuario o los servidores, escribe otra vez la contraseña.')
      secreto = this.clave(previa)
      if (previa.autenticacion.metodo === 'contrasena') certificado = previa.autenticacion.certificado
    } else if (proton) {
      try {
        certificado = await leerCertificado(servidores.imap)
      } catch (e) {
        throw new ErrorVisible(explicar(e, servidores.imap, 'proton'))
      }
    }
    const datos: DatosConexion = {
      tipo: f.tipo, servidores, autenticacion: { metodo: 'contrasena', usuario, ...(certificado ? { certificado } : {}) }
    }
    return { datos, acceso: secreto, guardado: () => secreto, permiso: undefined }
  }

  private async entrarEnMicrosoft(f: FormularioCuenta, previa: CuentaGuardada | undefined, senal: AbortSignal) {
    const app: Aplicacion = { cliente: f.idAplicacion, direccion: f.direccion, base: this.op.microsoft?.base }
    const datos: DatosConexion = {
      tipo: 'outlook', servidores: this.op.microsoft?.servidores ?? outlook(f.direccion),
      autenticacion: { metodo: 'oauth', usuario: f.direccion, cliente: f.idAplicacion }
    }
    const a = previa?.autenticacion
    // Para cambiar solo el nombre no hace falta volver a entrar.
    if (previa && a?.metodo === 'oauth' && a.usuario === f.direccion && a.cliente === f.idAplicacion && this.buzones.get(previa.id)?.estado.tipo === 'al-dia') {
      const acceso = await this.secretoDe(previa).obtener().catch(() => null)
      if (acceso) return { datos, acceso, guardado: () => this.clave(this.almacen.cuentas().find((c) => c.id === previa.id)!), permiso: undefined }
    }
    const p = await iniciarSesion(app, (url) => this.op.abrirNavegador?.(url), senal)
    return { datos, acceso: p.acceso, guardado: () => p.renovacion, permiso: p }
  }

  async eliminarCuenta(id: string) {
    this.buzones.get(id)?.cerrar()
    this.buzones.delete(id)
    this.sesiones.delete(id)
    this.almacen.eliminarCuenta(id)
    this.avisar('estado')
    this.avisarMensajes()
  }
}
