import type { FetchMessageObject, FetchQueryObject, ImapFlow, ListResponse, MessageStructureObject, SearchObject } from 'imapflow'
import type { Carpeta, Direccion, EstadoCuenta, ResumenMensaje } from '../../compartido/tipos'
import type { Almacen } from '../almacen'
import { interpretar, type MensajeInterpretado } from '../interpretar'
import { ErrorVisible } from '../servicio'
import { clienteImap, esFalloDeCertificado, esFalloDeClave, explicar, type DatosConexion, type Secreto } from './conexiones'

const LOTE = 50
const MAX_HALLAZGOS = 100
/** Los mensajes más grandes solo se descargan al abrirlos. */
const MAX_AUTOMATICO = 5 * 1024 * 1024
const CADA_CONSULTA = 3 * 60_000
const PRINCIPALES: Carpeta[] = ['recibidos', 'enviados']
const SECUNDARIAS: Carpeta[] = ['spam', 'papelera']

const CABECERAS: FetchQueryObject = {
  uid: true, flags: true, envelope: true, internalDate: true, size: true, bodyStructure: true, headers: ['references']
}

const direcciones = (l: { name?: string; address?: string }[] | undefined): Direccion[] =>
  (l ?? []).filter((d) => d.address).map((d) => ({ nombre: d.name ?? '', direccion: d.address! }))

function llevaAdjuntos(e: MessageStructureObject | undefined): boolean {
  if (!e) return false
  if (e.childNodes?.length) return e.childNodes.some(llevaAdjuntos)
  return e.disposition === 'attachment' || (!e.id && !/^(text|multipart)\//i.test(e.type ?? 'text/plain'))
}

/** La fecha la escribe el remitente: si dice ser del futuro, vale la de llegada. */
function fechaFiable(declarada: number, llegada: number): number {
  return Number.isNaN(declarada) || declarada > llegada + 86_400_000 ? llegada : declarada
}

const llegadaDe = (m: FetchMessageObject) => {
  const t = new Date(m.internalDate ?? Date.now()).getTime()
  return Number.isNaN(t) ? Date.now() : t
}

function soloCabecera(m: FetchMessageObject): MensajeInterpretado {
  const e = m.envelope ?? {}
  const de = direcciones(e.from)
  return {
    messageId: e.messageId ?? null,
    inReplyTo: e.inReplyTo ?? null,
    referencias: m.headers?.toString('utf8').match(/<[^<>\s]+>/g) ?? [],
    fecha: fechaFiable(new Date(e.date ?? NaN).getTime(), llegadaDe(m)),
    de: de[0] ?? { nombre: '', direccion: '' },
    para: direcciones(e.to),
    cc: direcciones(e.cc),
    // Los servidores rellenan Reply-To con el remitente cuando no existe.
    responderA: direcciones(e.replyTo).filter((r) => r.direccion !== de[0]?.direccion),
    asunto: (e.subject ?? '').replace(/\s+/g, ' ').trim(),
    texto: '',
    html: null,
    extracto: '',
    adjuntos: []
  }
}

interface Rutas {
  recibidos: string
  enviados: string | null
  spam: string | null
  papelera: string | null
}

const NOMBRES = {
  enviados: /^(sent|sent (items|messages|mail)|enviados|elementos enviados|mensajes enviados|correo enviado)$/i,
  spam: /^(spam|junk( (mail|e-?mail))?|bulk mail|correo (no deseado|basura)|no deseado)$/i,
  papelera: /^(trash|deleted( (items|messages))?|papelera|elementos eliminados|bin)$/i
}

export function elegirCarpetas(lista: ListResponse[]): Rutas {
  const usable = lista.filter((c) => !c.flags.has('\\Noselect') && !c.flags.has('\\NonExistent'))
  const buscar = (uso: string, nombre: RegExp) =>
    (usable.find((c) => c.specialUse === uso && c.specialUseSource !== 'name') ??
      usable.find((c) => c.specialUse === uso) ??
      usable.find((c) => nombre.test(c.name)))?.path ?? null
  return {
    recibidos: usable.find((c) => c.path.toUpperCase() === 'INBOX')?.path ?? 'INBOX',
    enviados: buscar('\\Sent', NOMBRES.enviados),
    spam: buscar('\\Junk', NOMBRES.spam),
    papelera: buscar('\\Trash', NOMBRES.papelera)
  }
}

export interface OpcionesBuzon {
  /** Margen para que un servidor que guarda Enviados por su cuenta lo haga antes de mirar. */
  esperaCopia?: number
  esperaReconexion?: number
  /** Correo sin leer que acaba de entrar en Recibidos. */
  alLlegar?: (nuevos: ResumenMensaje[]) => void
}

/**
 * Una cuenta conectada. Usa dos conexiones: una vigila la bandeja con IDLE y la otra hace el trabajo,
 * en una cola en la que lo que pide la persona pasa delante de las descargas de fondo.
 */
export class Buzon {
  estado: EstadoCuenta = { tipo: 'sincronizando' }
  private trabajo: ImapFlow | null = null
  private vigia: ImapFlow | null = null
  private rutas: Rutas | null = null
  private cola: { fn: () => Promise<void>; urgente: boolean }[] = []
  private ocupado = false
  private cerrado = false
  private vuelta = 0
  private intentos = 0
  /** Ya se ha probado con un permiso recién pedido y tampoco ha valido. */
  private renovado = false
  private reconexion: NodeJS.Timeout | null = null
  private consulta: NodeJS.Timeout | null = null
  private aviso: NodeJS.Timeout | null = null
  private descargando = false
  private busqueda: ImapFlow | null = null
  private inaccesibles = new Set<Carpeta>()

  constructor(
    readonly id: string,
    private datos: DatosConexion,
    private secreto: Secreto,
    private almacen: Almacen,
    private avisar: (que: 'estado' | 'mensajes') => void,
    private op: OpcionesBuzon = {}
  ) {}

  get conectado() {
    return !!this.trabajo?.usable && !!this.rutas
  }

  // ---- Conexión

  async conectar(): Promise<void> {
    if (this.cerrado) return
    const vuelta = ++this.vuelta
    this.soltar()
    if (this.estado.tipo === 'al-dia') this.ponerEstado({ tipo: 'sincronizando' })
    const vigente = () => !this.cerrado && vuelta === this.vuelta
    const alCerrarse = () => vigente() && this.perdida(null)
    try {
      const clave = await this.secreto.obtener()
      if (!vigente()) return
      const c = (this.trabajo = clienteImap(this.datos, clave))
      c.on('close', alCerrarse)
      await c.connect()
      if (!vigente()) return c.close()
      this.rutas = elegirCarpetas(await c.list())
      for (const carpeta of PRINCIPALES) await this.enCola(() => this.sincronizar(carpeta), true)
      if (!vigente()) return
      this.intentos = 0
      this.renovado = false
      this.ponerEstado({ tipo: 'al-dia' })

      const v = (this.vigia = clienteImap(this.datos, clave))
      v.on('close', alCerrarse)
      for (const suceso of ['exists', 'expunge', 'flags'] as const) v.on(suceso, () => this.prontoSincronizar())
      await v.connect()
      if (!vigente()) return v.close()
      const cerrojo = await v.getMailboxLock(this.rutas.recibidos)
      cerrojo.release()
      void v.idle().catch(() => {})
      // Recoge lo que haya llegado entre la primera sincronización y el inicio de la vigilancia.
      this.prontoSincronizar()

      this.consulta = setInterval(() => this.sincronizarTodo(), CADA_CONSULTA)
      void this.enCola(() => this.guardarCopias()).catch(() => {})
      void this.sincronizarSecundarias().then(() => this.descargarPendientes())
    } catch (e) {
      if (vigente()) this.perdida(e)
    }
  }

  private perdida(e: unknown) {
    this.vuelta++
    this.soltar()
    const { tipo, servidores, autenticacion } = this.datos
    let clave = esFalloDeClave(e) || (tipo === 'proton' && esFalloDeCertificado(e))
    // Un permiso puede caducar antes de lo previsto: se pide otro una vez antes de darlo por perdido.
    if (clave && autenticacion.metodo === 'oauth' && !(e instanceof ErrorVisible) && !this.renovado) {
      this.renovado = true
      this.secreto.olvidar()
      clave = false
    }
    const mensaje = e ? explicar(e, servidores.imap, tipo) : undefined
    this.ponerEstado(clave ? { tipo: 'error', mensaje: mensaje! } : { tipo: 'sin-conexion', ...(tipo === 'proton' && mensaje ? { mensaje } : {}) })
    // Insistir con una clave rechazada puede bloquear la cuenta, así que se espera mucho más.
    const espera = clave ? 30 * 60_000 : Math.min(60_000, (this.op.esperaReconexion ?? 2000) * 2 ** this.intentos++)
    this.reconexion = setTimeout(() => void this.conectar(), espera)
  }

  /** Tras suspender el equipo las conexiones pueden parecer vivas sin estarlo. */
  reconectarYa() {
    if (this.estado.tipo === 'error') return
    this.intentos = 0
    void this.conectar()
  }

  private soltar() {
    for (const t of [this.reconexion, this.consulta, this.aviso]) if (t) clearTimeout(t)
    this.reconexion = this.consulta = this.aviso = null
    const abiertas = [this.trabajo, this.vigia, this.busqueda]
    this.trabajo = this.vigia = this.busqueda = null
    for (const c of abiertas) c?.close()
  }

  cerrar() {
    this.cerrado = true
    this.vuelta++
    this.soltar()
  }

  private ponerEstado(e: EstadoCuenta) {
    this.estado = e
    this.avisar('estado')
    this.avisar('mensajes')
  }

  // ---- Cola

  private enCola<T>(fn: () => Promise<T>, urgente = false): Promise<T> {
    return new Promise<T>((bien, mal) => {
      const tarea = { urgente, fn: () => fn().then(bien, mal) }
      const i = urgente ? this.cola.findIndex((t) => !t.urgente) : -1
      if (i < 0) this.cola.push(tarea)
      else this.cola.splice(i, 0, tarea)
      void this.avanzar()
    })
  }

  private async avanzar() {
    if (this.ocupado) return
    this.ocupado = true
    for (let t = this.cola.shift(); t; t = this.cola.shift()) await t.fn()
    this.ocupado = false
  }

  private async en<T>(ruta: string, fn: (c: ImapFlow) => Promise<T>): Promise<T> {
    const c = this.trabajo
    if (!c?.usable) throw new ErrorVisible('No hay conexión con el servidor de correo.')
    const cerrojo = await c.getMailboxLock(ruta)
    try {
      const r = await fn(c)
      // Al cortarse la conexión algunas órdenes devuelven «nada» en vez de fallar.
      if (!c.usable) throw new ErrorVisible('Se ha perdido la conexión con el servidor de correo.')
      return r
    } finally {
      cerrojo.release()
    }
  }

  // ---- Recibir

  private prontoSincronizar() {
    if (this.aviso) return
    this.aviso = setTimeout(() => {
      this.aviso = null
      void this.enCola(() => this.sincronizar('recibidos'), true).then(() => this.descargarPendientes(), () => {})
    }, 250)
  }

  private sincronizarTodo() {
    void (async () => {
      for (const c of PRINCIPALES) await this.enCola(() => this.sincronizar(c))
      await this.sincronizarSecundarias()
      await this.enCola(() => this.guardarCopias())
      await this.descargarPendientes()
    })().catch(() => {})
  }

  /** Si el servidor no deja abrir Spam o la Papelera, el resto de la cuenta sigue funcionando. */
  private async sincronizarSecundarias() {
    for (const carpeta of SECUNDARIAS) {
      try {
        await this.enCola(() => this.sincronizar(carpeta))
        this.inaccesibles.delete(carpeta)
      } catch {
        this.inaccesibles.add(carpeta)
        this.avisar('mensajes')
      }
    }
  }

  /** Cierto mientras la primera descarga de la carpeta está en camino. */
  porCargar(carpeta: Carpeta): boolean {
    if (this.almacen.carpeta(this.id, carpeta)) return false
    return this.estado.tipo === 'sincronizando' || (this.conectado && !!this.ruta(carpeta) && !this.inaccesibles.has(carpeta))
  }

  private ruta(carpeta: Carpeta) {
    return this.rutas?.[carpeta] ?? null
  }

  private async sincronizar(carpeta: Carpeta): Promise<void> {
    const ruta = this.ruta(carpeta)
    if (!ruta) return
    const cambios = await this.en(ruta, async (c) => {
      // Si la carpeta ya estaba abierta, sus datos son los de entonces: esto los pone al día.
      await c.noop()
      const b = c.mailbox
      if (!b) throw new ErrorVisible('No se ha podido abrir la carpeta en el servidor.')
      const validez = String(b.uidValidity)
      let previo = this.almacen.carpeta(this.id, carpeta)
      if (previo && (previo.validez !== validez || previo.ruta !== ruta)) {
        // El servidor ha renumerado la carpeta: lo guardado ya no se corresponde.
        this.almacen.vaciarCarpeta(this.id, carpeta)
        previo = null
      }

      if (!previo) {
        const desde = Math.max(1, b.exists - LOTE + 1)
        const lista = b.exists ? await c.fetchAll(`${desde}:*`, CABECERAS) : []
        const uids = lista.map((m) => m.uid)
        this.almacen.transaccion(() => {
          this.guardarCabeceras(carpeta, lista)
          this.almacen.guardarCarpeta(this.id, carpeta, {
            ruta, validez, completa: desde === 1,
            uidMin: uids.length ? Math.min(...uids) : b.uidNext,
            uidMax: uids.length ? Math.max(...uids) : b.uidNext - 1,
            limite: this.masAntiguo(lista)
          })
        })
        return true
      }

      const porMarcar = this.almacen.leidosPendientes(this.id, carpeta)
      if (porMarcar.length && (await c.messageFlagsAdd(porMarcar.join(','), ['\\Seen'], { uid: true })))
        this.almacen.leidosEnviados(this.id, carpeta, porMarcar)

      const nuevos = b.exists ? (await c.fetchAll(`${previo.uidMax + 1}:*`, CABECERAS, { uid: true })).filter((m) => m.uid > previo.uidMax) : []
      const conocidos = this.almacen.uids(this.id, carpeta)
      const remotos = new Map<number, Set<string>>()
      // Lo que trajo una búsqueda queda suelto por debajo de lo sincronizado, y también se revisa.
      const sueltos = [...conocidos.keys()].filter((u) => u < previo!.uidMin).sort((x, y) => y - x)
      for (const u of sueltos.splice(500)) conocidos.delete(u)
      if (conocidos.size && b.exists)
        for (const m of await c.fetchAll([`${previo.uidMin}:${previo.uidMax}`, ...sueltos].join(','), { uid: true, flags: true }, { uid: true }))
          remotos.set(m.uid, m.flags ?? new Set())
      if (!c.usable) throw new ErrorVisible('Se ha perdido la conexión con el servidor de correo.')

      let cambios = nuevos.length > 0
      this.almacen.transaccion(() => {
        for (const [uid, local] of conocidos) {
          const marcas = remotos.get(uid)
          if (!marcas || marcas.has('\\Deleted')) {
            this.almacen.eliminar(local.id)
            cambios = true
          } else if (marcas.has('\\Seen') !== local.leido) {
            this.almacen.ponerLeido(local.id, marcas.has('\\Seen'))
            cambios = true
          }
        }
        this.guardarCabeceras(carpeta, nuevos)
        this.almacen.guardarCarpeta(this.id, carpeta, { ...previo, uidMax: Math.max(previo.uidMax, ...nuevos.map((m) => m.uid)) })
      })
      const llegados = nuevos.filter((m) => !m.flags?.has('\\Seen') && !m.flags?.has('\\Deleted')).map((m) => m.uid)
      if (carpeta === 'recibidos' && llegados.length && this.op.alLlegar)
        this.op.alLlegar(this.almacen.idsDe(this.id, carpeta, llegados).map((id) => this.almacen.mensaje(id)!))
      return cambios
    })
    if (cambios) {
      this.avisar('mensajes')
      this.avisar('estado')
    }
  }

  private guardarCabeceras(carpeta: Carpeta, lista: FetchMessageObject[]) {
    const conocidos = this.almacen.uids(this.id, carpeta)
    for (const m of lista) {
      if (m.flags?.has('\\Deleted') || conocidos.has(m.uid)) continue
      this.almacen.insertar(this.id, carpeta, soloCabecera(m), {
        uid: m.uid, leido: !!m.flags?.has('\\Seen'), descargado: false,
        tamano: m.size ?? 0, adjuntosPrevistos: llevaAdjuntos(m.bodyStructure)
      })
    }
  }

  /** Fecha del mensaje con el UID más bajo: hasta ahí se puede enseñar la lista sin huecos. */
  private masAntiguo(lista: FetchMessageObject[]): number {
    const primero = lista.reduce<FetchMessageObject | null>((a, m) => (!a || m.uid < a.uid ? m : a), null)
    return primero ? soloCabecera(primero).fecha : 0
  }

  async cargarAntiguos(carpeta: Carpeta): Promise<void> {
    const ruta = this.ruta(carpeta)
    if (!ruta) return
    await this.enCola(async () => {
      const previo = this.almacen.carpeta(this.id, carpeta)
      if (!previo || previo.completa) return
      await this.en(ruta, async (c) => {
        if (previo.uidMin <= 1) return this.almacen.guardarCarpeta(this.id, carpeta, { ...previo, completa: true })
        const uids = await c.search({ uid: `1:${previo.uidMin - 1}` }, { uid: true })
        if (!uids) throw new ErrorVisible('El servidor no ha devuelto los correos anteriores.')
        const lote = uids.filter((u) => u < previo.uidMin).sort((a, b) => a - b).slice(-LOTE)
        const lista = lote.length ? await c.fetchAll(lote.join(','), CABECERAS, { uid: true }) : []
        if (!c.usable) throw new ErrorVisible('Se ha perdido la conexión con el servidor de correo.')
        this.almacen.transaccion(() => {
          this.guardarCabeceras(carpeta, lista)
          this.almacen.guardarCarpeta(this.id, carpeta, {
            ...previo,
            uidMin: lote[0] ?? previo.uidMin,
            limite: lista.length ? Math.min(previo.limite, this.masAntiguo(lista)) : previo.limite,
            completa: lote.length === uids.length
          })
        })
      })
    }, true)
    void this.descargarPendientes()
  }

  /**
   * Busca también en lo que no está descargado. Va por una conexión propia, para que una búsqueda
   * lenta no retrase el resto, y empezar otra cancela la anterior.
   */
  async buscar(carpeta: Carpeta, texto: string): Promise<number[]> {
    const previo = this.almacen.carpeta(this.id, carpeta)
    if (!previo && this.conectado && !this.ruta(carpeta)) return []
    if (previo?.completa && !this.almacen.porDescargar(this.id, Number.MAX_SAFE_INTEGER).length) return []
    if (!previo || !this.conectado) throw new ErrorVisible('No hay conexión con el servidor de correo.')
    const clave = await this.secreto.obtener()
    if (!this.conectado) throw new ErrorVisible('No hay conexión con el servidor de correo.')
    this.busqueda?.close()
    const c = (this.busqueda = clienteImap(this.datos, clave))
    try {
      await c.connect()
      const cerrojo = await c.getMailboxLock(previo.ruta, { readOnly: true })
      try {
        if (!c.mailbox || String(c.mailbox.uidValidity) !== previo.validez) return []
        const pedir = async (q: SearchObject) => {
          const r = await c.search(q, { uid: true })
          if (!r) throw new ErrorVisible('El servidor no ha podido buscar.')
          return r
        }
        let uids: number[]
        if (c.capabilities.has('X-GM-EXT-1')) uids = await pedir({ gmraw: texto })
        else {
          uids = []
          const palabras = texto.split(/[\s"]+/).filter(Boolean)
          for (const [i, p] of palabras.entries()) {
            const r = await pedir({ or: [{ subject: p }, { from: p }, { to: p }, { cc: p }, { body: p }] })
            uids = i ? uids.filter((u) => r.includes(u)) : r
            if (!uids.length) break
          }
        }
        const elegidos = uids.filter((u) => u <= previo.uidMax).sort((a, b) => b - a).slice(0, MAX_HALLAZGOS)
        const conocidos = this.almacen.uids(this.id, carpeta)
        const faltan = elegidos.filter((u) => !conocidos.has(u))
        const lista = faltan.length ? await c.fetchAll(faltan.join(','), CABECERAS, { uid: true }) : []
        if (this.almacen.carpeta(this.id, carpeta)?.validez !== previo.validez) return []
        this.almacen.transaccion(() => this.guardarCabeceras(carpeta, lista))
        if (lista.length) void this.descargarPendientes()
        return this.almacen.idsDe(this.id, carpeta, elegidos)
      } finally {
        cerrojo.release()
      }
    } finally {
      c.close()
      if (this.busqueda === c) this.busqueda = null
    }
  }

  // ---- Contenido

  async descargar(id: number, urgente = true): Promise<void> {
    await this.enCola(async () => {
      const m = this.almacen.enServidor(id)
      if (!m || m.descargado) return
      const ruta = this.ruta(m.carpeta)
      if (!ruta) throw new ErrorVisible('No hay conexión con el servidor de correo.')
      const r = await this.en(ruta, (c) => c.fetchOne(String(m.uid), { uid: true, source: true, internalDate: true }, { uid: true }))
      if (!r || !r.source) {
        this.almacen.eliminar(id)
        this.avisar('mensajes')
        throw new ErrorVisible('Este correo ya no está en el servidor.')
      }
      const x = await interpretar(r.source, llegadaDe(r))
      this.almacen.completar(id, { ...x, fecha: fechaFiable(x.fecha, llegadaDe(r)) })
      this.avisar('mensajes')
    }, urgente)
  }

  private async descargarPendientes() {
    if (this.descargando) return
    this.descargando = true
    const fallidos = new Set<number>()
    try {
      while (this.conectado) {
        const id = this.almacen.porDescargar(this.id, MAX_AUTOMATICO).find((x) => !fallidos.has(x))
        if (id === undefined) break
        await this.descargar(id, false).catch(() => fallidos.add(id))
      }
    } finally {
      this.descargando = false
    }
  }

  async marcarLeidos(carpeta: Carpeta): Promise<void> {
    const ruta = this.ruta(carpeta)
    if (!ruta) return
    await this.enCola(async () => {
      const uids = this.almacen.leidosPendientes(this.id, carpeta)
      if (!uids.length) return
      if (await this.en(ruta, (c) => c.messageFlagsAdd(uids.join(','), ['\\Seen'], { uid: true })))
        this.almacen.leidosEnviados(this.id, carpeta, uids)
    }, true)
  }

  // ---- Mover

  async mover(id: number, destino: 'papelera' | 'recibidos'): Promise<void> {
    await this.enCola(async () => {
      const m = this.almacen.enServidor(id)
      const ruta = m && this.ruta(m.carpeta)
      if (!m || !ruta || !this.rutas) throw new ErrorVisible('No hay conexión. El correo sigue en su sitio.')
      if (m.carpeta === destino) return
      const hasta = destino === 'recibidos' ? this.rutas.recibidos : (this.rutas.papelera ??= await this.crearCarpeta('Trash'))
      const uid = String(m.uid)
      const bien = await this.en(ruta, async (c) => {
        if (c.capabilities.has('MOVE') || c.capabilities.has('UIDPLUS')) return !!(await c.messageMove(uid, hasta, { uid: true }))
        // Sin MOVE ni UIDPLUS, vaciar la carpeta borraría también lo que otro programa tuviera marcado.
        // Se copia al destino y el original queda marcado como eliminado en su carpeta.
        if (!(await c.messageCopy(uid, hasta, { uid: true }))) return false
        return c.messageFlagsAdd(uid, ['\\Deleted'], { uid: true })
      })
      if (!bien) throw new ErrorVisible('El servidor no ha podido mover el correo. Sigue en su sitio.')
      this.almacen.eliminar(id)
    }, true)
    this.avisar('mensajes')
    this.avisar('estado')
    void this.enCola(() => this.sincronizar(destino), true).then(() => this.descargarPendientes(), () => {})
  }

  private async crearCarpeta(nombre: string): Promise<string> {
    const c = this.trabajo
    if (!c?.usable) throw new ErrorVisible('No hay conexión con el servidor de correo.')
    const r = await c.mailboxCreate([nombre])
    return r.path
  }

  // ---- Copias en Enviados

  async trasEnviar(): Promise<void> {
    await new Promise((r) => setTimeout(r, this.op.esperaCopia ?? 3000))
    await this.enCola(() => this.guardarCopias())
    await this.enCola(() => this.sincronizar('enviados'))
    await this.descargarPendientes()
  }

  private async guardarCopias(): Promise<void> {
    const copias = this.almacen.copias(this.id)
    if (!copias.length || !this.trabajo?.usable || !this.rutas) return
    // Gmail guarda su copia, también en dominios propios alojados en Google. Outlook y Proton hacen lo mismo,
    // y además pueden cambiar el Message-ID, así que buscarla no serviría.
    if (this.trabajo.capabilities.has('X-GM-EXT-1') || this.datos.tipo === 'outlook' || this.datos.tipo === 'proton') return copias.forEach((x) => this.almacen.quitarCopia(x.id))
    const ruta = (this.rutas.enviados ??= await this.crearCarpeta('Sent'))
    for (const x of copias) {
      await this.en(ruta, async (c) => {
        const ya = await c.search({ header: { 'message-id': x.messageId } }, { uid: true })
        if (!ya) throw new ErrorVisible('No se ha podido consultar la carpeta de enviados.')
        if (!ya.length && !(await c.append(ruta, Buffer.from(x.crudo), ['\\Seen'], new Date(x.fecha))))
          throw new ErrorVisible('No se ha podido guardar la copia en Enviados.')
      })
      this.almacen.quitarCopia(x.id)
    }
  }
}
