import MailComposer from 'nodemailer/lib/mail-composer'
import type {
  ConsultaLista, Cuenta, EstadoCuenta, FormularioCuenta, PaginaMensajes, ResultadoPrueba, Servidores, Simulacion
} from '../../compartido/tipos'
import type { Almacen, BorradorCompleto } from '../almacen'
import { analizarDestinatarios } from '../direcciones'
import { contenidoBorrador } from '../componer'
import { interpretar } from '../interpretar'
import { ErrorVisible, type Avisar, type ServicioCorreo } from '../servicio'
import { CORREO_NUEVO, CORREOS_DEMO, correosDeRelleno, CUENTAS_DEMO, type CorreoDemo } from './correos'

const espera = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const DIA = 86_400_000

/** Imita un servidor: correo ficticio, esperas y fallos a petición. No abre ninguna conexión. */
export class ServicioDemo implements ServicioCorreo {
  readonly demo = true
  private lista = structuredClone(CUENTAS_DEMO)
  private simulaciones = new Set<Simulacion>()
  /** Fecha hasta la que ya se ha «bajado» correo, por carpeta y cuenta. */
  private bajado = new Map<string, number>()

  constructor(private almacen: Almacen, private avisar: Avisar) {}

  get conectado() {
    return !this.simulaciones.has('sin-conexion')
  }

  async preparar() {
    const ahora = Date.now()
    // Los mensajes se rehacen en cada arranque. Los borradores se conservan.
    const todos = [...CORREOS_DEMO, ...correosDeRelleno(170)]
    const listos = await Promise.all(todos.map(async (c) => [c, await this.componer(c, ahora)] as const))
    this.almacen.transaccion(() => {
      this.almacen.vaciarMensajes()
      for (const [c, m] of listos)
        this.almacen.insertar(c.cuenta, c.carpeta ?? 'recibidos', m, { leido: !!c.leido, descargado: c.descargado !== false })
    })
  }

  /** Pasa por MIME de verdad, para que la demo use el mismo intérprete que el correo real. */
  private async componer(c: CorreoDemo, ahora: number) {
    const { cuenta: _c, carpeta: _f, hace, leido: _l, descargado: _d, ...correo } = c
    const crudo = await new MailComposer({ ...correo, date: new Date(ahora - hace * 60_000) }).compile().build()
    return interpretar(crudo)
  }

  cuentas(): Cuenta[] {
    return this.lista.map((c, i) => {
      let estado: EstadoCuenta = { tipo: 'al-dia' }
      if (!this.conectado) estado = { tipo: 'sin-conexion' }
      else if (this.simulaciones.has('error-cuenta') && i === 1)
        estado = { tipo: 'error', mensaje: 'El servidor ha rechazado la contraseña. Vuelve a escribirla en Cuentas.' }
      return { ...c, estado, sinLeer: this.simulaciones.has('bandeja-vacia') ? 0 : this.almacen.sinLeer(c.id) }
    })
  }

  async listar(c: ConsultaLista): Promise<PaginaMensajes> {
    if (this.simulaciones.has('bandeja-vacia')) return { mensajes: [], hayMas: false, faltaConexion: false, sincronizando: false }
    const clave = `${c.carpeta}|${c.cuentaId ?? ''}`
    const limite = this.bajado.get(clave) ?? Date.now() - 20 * DIA
    const filas = this.almacen.listar({ ...c, limite: c.limite + 1 }, limite)
    if (filas.length > c.limite) return { mensajes: filas.slice(0, c.limite), hayMas: true, faltaConexion: false, sincronizando: false }

    const quedan = this.almacen.listar({ ...c, limite: c.limite + 1 })
    if (quedan.length === filas.length) return { mensajes: filas, hayMas: false, faltaConexion: false, sincronizando: false }
    if (!this.conectado) return { mensajes: filas, hayMas: true, faltaConexion: true, sincronizando: false }
    if (c.desde) {
      await espera(900)
      this.bajado.set(clave, quedan[Math.min(quedan.length, c.limite) - 1]!.fecha)
      return { mensajes: quedan.slice(0, c.limite), hayMas: quedan.length > c.limite, faltaConexion: false, sincronizando: false }
    }
    return { mensajes: filas, hayMas: true, faltaConexion: false, sincronizando: false }
  }

  async buscarEnServidor() {
    await espera(600)
    // En la demo ya está todo en el equipo.
    return { ids: [], incompleta: !this.conectado }
  }

  async descargar(id: number) {
    if (!this.conectado) throw new ErrorVisible('Este correo todavía no está descargado y ahora no hay conexión.')
    await espera(1200)
    this.almacen.marcarDescargado(id)
  }

  async marcarLeido(id: number) {
    if (this.almacen.marcarLeido(id)) {
      this.avisar('mensajes')
      this.avisar('estado')
    }
  }

  async mover(id: number, destino: 'papelera' | 'recibidos') {
    if (!this.conectado) throw new ErrorVisible('No hay conexión. El correo sigue en su sitio.')
    this.almacen.cambiarCarpeta(id, destino)
    this.avisar('mensajes')
    this.avisar('estado')
  }

  async enviar(b: BorradorCompleto) {
    await espera(900)
    if (!this.conectado) throw new ErrorVisible('No hay conexión. El mensaje sigue en Borradores.')
    if (this.simulaciones.has('fallo-envio'))
      throw new ErrorVisible('El servidor de salida ha rechazado el mensaje. No se ha enviado nada y el texto está a salvo.')
    const cuenta = this.lista.find((c) => c.id === b.cuentaId)!
    const aTexto = (t: string) => analizarDestinatarios(t).validas.map((d) => ({ name: d.nombre, address: d.direccion }))
    const crudo = await new MailComposer({
      from: { name: cuenta.nombre, address: cuenta.direccion },
      to: aTexto(b.para), cc: aTexto(b.cc), subject: b.asunto,
      inReplyTo: b.inReplyTo ?? undefined, references: b.referencias,
      ...contenidoBorrador(b, this.almacen)
    }).compile().build()
    this.almacen.insertar(cuenta.id, 'enviados', await interpretar(crudo), { leido: true })
    this.avisar('mensajes')
    return null
  }

  async detectarServidores(direccion: string): Promise<Servidores | null> {
    await espera(900)
    const dominio = direccion.split('@')[1]
    if (!dominio || !this.conectado || this.simulaciones.has('fallo-prueba')) return null
    return {
      imap: { host: `imap.${dominio}`, puerto: 993, seguridad: 'tls' },
      smtp: { host: `smtp.${dominio}`, puerto: 587, seguridad: 'starttls' }
    }
  }

  async probarYGuardarCuenta(f: FormularioCuenta): Promise<ResultadoPrueba> {
    await espera(1400)
    if (!this.conectado || this.simulaciones.has('fallo-prueba'))
      return {
        imap: { ok: true, mensaje: 'Conexión correcta.' },
        smtp: { ok: false, mensaje: `No responde ${f.servidores.smtp.host} en el puerto ${f.servidores.smtp.puerto}. Revisa el servidor, el puerto y la seguridad.` },
        guardada: false
      }
    const { contrasena: _, id, ...datos } = f
    const existente = this.lista.find((c) => c.id === id)
    if (existente) Object.assign(existente, datos)
    else this.lista.push({ ...datos, id: `demo-${Date.now()}` })
    this.avisar('estado')
    return { imap: { ok: true, mensaje: 'Conexión correcta.' }, smtp: { ok: true, mensaje: 'Conexión correcta.' }, guardada: true }
  }

  cancelarPrueba() {}

  async eliminarCuenta(id: string) {
    this.lista = this.lista.filter((c) => c.id !== id)
    this.almacen.eliminarDeCuenta(id)
    this.avisar('mensajes')
    this.avisar('estado')
  }

  simulador = {
    activas: () => [...this.simulaciones],
    simular: (que: Simulacion, activa: boolean) => {
      if (activa) this.simulaciones.add(que)
      else this.simulaciones.delete(que)
      this.avisar('mensajes')
      this.avisar('estado')
    },
    correoNuevo: async () => {
      const cuenta = this.lista.find((c) => c.id === CORREO_NUEVO.cuenta)
      if (!cuenta || !this.conectado) throw new ErrorVisible('Para recibir correo hace falta conexión y la cuenta de Gmail de la demo.')
      this.almacen.insertar(cuenta.id, 'recibidos', await this.componer(CORREO_NUEVO, Date.now()), { leido: false })
      this.avisar('mensajes')
      this.avisar('estado')
    }
  }
}
