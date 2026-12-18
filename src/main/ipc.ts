import { BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent, type WebFrameMain } from 'electron'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { z } from 'zod'
import { formatearLista, prepararRespuesta } from '../compartido/responder'
import type { Borrador, EstadoApp, Mensaje } from '../compartido/tipos'
import { esPeligroso, nombreSeguro, tipoReal } from './adjuntos'
import type { Almacen, BorradorCompleto } from './almacen'
import { analizarDestinatarios, direccionValida } from './direcciones'
import { prepararHtmlReenvio } from './componer'
import { sanearHtml } from './sanear'
import { ErrorVisible, type ServicioCorreo } from './servicio'

const MAX_ADJUNTOS = 25 * 1024 * 1024

const id = z.int().positive()
const carpeta = z.enum(['recibidos', 'enviados', 'spam', 'papelera'])
const linea = (max: number) => z.string().max(max).transform((t) => t.replace(/[\r\n]+/g, ' ').trim())
const cuentaId = z.string().min(1).max(80)
const servidor = z.object({
  host: z.string().trim().min(1).max(253).regex(/^[\p{L}\p{N}.-]+$/u),
  puerto: z.int().min(1).max(65535),
  seguridad: z.enum(['tls', 'starttls'])
})
const servidores = z.object({ imap: servidor, smtp: servidor })
const simulacion = z.enum(['sin-conexion', 'error-cuenta', 'bandeja-vacia', 'fallo-envio', 'fallo-prueba'])

export function registrarIpc(
  ventana: () => BrowserWindow | null,
  almacen: Almacen,
  servicio: ServicioCorreo,
  esInterfaz: (marco: WebFrameMain | null) => boolean,
  avisarEstado: () => void,
  cambiarModo: (demo: boolean) => void
) {
  /** Cada canal comprueba quién llama y valida los datos antes de hacer nada. */
  function canal<E extends z.ZodTuple>(nombre: string, esquema: E, fn: (...args: z.output<E>) => unknown) {
    ipcMain.handle(`sobre:${nombre}`, async (evento: IpcMainInvokeEvent, ...args: unknown[]) => {
      if (!esInterfaz(evento.senderFrame)) return { error: 'Petición rechazada.' }
      const datos = esquema.safeParse(args)
      if (!datos.success) return { error: 'Algún dato no es válido. Revísalo.' }
      try {
        return { valor: await fn(...(datos.data as z.output<E>)) }
      } catch (e) {
        if (e instanceof ErrorVisible) return { error: e.message }
        console.error(`Error en ${nombre}:`, e instanceof Error ? e.message : 'desconocido')
        return { error: 'Ha ocurrido un error inesperado.' }
      }
    })
  }

  const publico = ({ inReplyTo: _i, referencias: _r, messageId: _m, html: _h, cita: _c, ...b }: BorradorCompleto): Borrador => b
  const borrador = (n: number) => {
    const b = almacen.borrador(n)
    if (!b) throw new ErrorVisible('Este borrador ya no existe.')
    return b
  }
  const mensaje = (n: number): Mensaje => {
    const m = almacen.mensaje(n)
    if (!m) throw new ErrorVisible('Este correo ya no está en Sobre.')
    const html = m.descargado ? almacen.cuerpo(n)?.html : null
    return { ...m, imagenesRemotas: html ? sanearHtml(html).imagenesRemotas : false }
  }

  canal('estado', z.tuple([]), (): EstadoApp => ({
    demo: servicio.demo,
    conectado: servicio.conectado,
    simulaciones: servicio.simulador?.activas() ?? [],
    cuentas: servicio.cuentas(),
    borradores: almacen.borradores().map(publico)
  }))

  canal('listar', z.tuple([z.object({
    cuentaId: cuentaId.nullable(),
    carpeta,
    desde: z.object({ fecha: z.int(), id }).nullable(),
    limite: z.int().min(1).max(2000)
  })]), (c) => servicio.listar(c))

  const busqueda = { cuentaId: cuentaId.nullable(), carpeta, texto: linea(200).pipe(z.string().min(1)) }
  canal('buscar', z.tuple([z.object({ ...busqueda, ids: z.array(id).max(5000) })]), (c) => almacen.buscar(c))
  canal('buscarEnServidor', z.tuple([z.object(busqueda)]), (c) => servicio.buscarEnServidor(c))

  canal('abrir', z.tuple([id]), mensaje)
  canal('descargar', z.tuple([id]), async (n) => {
    await servicio.descargar(n)
    return mensaje(n)
  })
  canal('marcarLeido', z.tuple([id]), (n) => servicio.marcarLeido(n))
  canal('eliminar', z.tuple([id]), (n) => servicio.mover(n, 'papelera'))
  canal('moverARecibidos', z.tuple([id]), (n) => servicio.mover(n, 'recibidos'))

  canal('guardarAdjunto', z.tuple([id, z.int().min(0)]), async (n, indice) => {
    const v = ventana()
    const a = almacen.adjunto(n, indice)
    if (!v || !a) throw new ErrorVisible('Este adjunto ya no está disponible.')
    const nombre = nombreSeguro(a.nombre)
    if (esPeligroso(nombre)) {
      const { response } = await dialog.showMessageBox(v, {
        type: 'warning',
        title: 'Archivo peligroso',
        message: `«${nombre}» puede ejecutar programas en tu equipo.`,
        detail: 'Guárdalo solo si conoces a quien lo envía y esperabas recibirlo.',
        buttons: ['Cancelar', 'Guardar de todos modos'],
        defaultId: 0,
        cancelId: 0,
        noLink: true
      })
      if (response !== 1) return false
    }
    const { filePath, canceled } = await dialog.showSaveDialog(v, { title: 'Guardar adjunto', defaultPath: nombre })
    if (canceled || !filePath) return false
    try {
      await writeFile(filePath, a.contenido)
    } catch {
      throw new ErrorVisible('No se ha podido guardar el archivo en esa carpeta.')
    }
    // Marca de internet: Windows avisará antes de abrir el archivo.
    if (process.platform === 'win32')
      await writeFile(`${filePath}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n').catch(() => {})
    return true
  })

  canal('leerPdf', z.tuple([id, z.int().min(0)]), (n, indice) => {
    const a = almacen.adjunto(n, indice)
    if (!a || tipoReal(a.contenido)?.previsualizacion !== 'pdf') throw new ErrorVisible('Este adjunto no es un PDF.')
    return a.contenido
  })

  canal('crearBorrador', z.tuple([z.object({
    modo: z.enum(['nuevo', 'responder', 'responder-todos', 'reenviar']),
    origenId: id.optional(),
    cuentaId: cuentaId.optional(),
    para: linea(5000).optional(),
    asunto: linea(1000).optional(),
    texto: z.string().max(1_000_000).optional()
  })]), (d) => {
    const cuentas = servicio.cuentas()
    if (!cuentas.length) throw new ErrorVisible('Añade una cuenta antes de escribir.')
    let n: number
    if (d.modo === 'nuevo' || !d.origenId) {
      const cuenta = cuentas.find((c) => c.id === d.cuentaId) ?? cuentas[0]!
      n = almacen.crearBorrador({
        cuentaId: cuenta.id, modo: 'nuevo', origenId: null, inReplyTo: null, referencias: [],
        para: d.para ?? '', cc: '', cco: '', asunto: d.asunto ?? '', texto: d.texto ?? ''
      })
    } else {
      const { origenId, modo } = d
      const origen = almacen.mensaje(origenId)
      const original = almacen.original(origenId)
      if (!origen || !original) throw new ErrorVisible('Este correo ya no está en Sobre.')
      if (!origen.descargado) throw new ErrorVisible('Espera a que el correo termine de descargarse.')
      const r = prepararRespuesta(original, modo, cuentas.map((c) => c.direccion))
      const cuerpo = modo === 'reenviar' ? almacen.cuerpo(origenId) : null
      const diseno = cuerpo?.html ? prepararHtmlReenvio(r.cabecera!, cuerpo.html, cuerpo.cids) : null
      n = almacen.transaccion(() => {
        const nuevo = almacen.crearBorrador({
          cuentaId: origen.cuentaId, modo, origenId, inReplyTo: r.inReplyTo, referencias: r.referencias,
          para: formatearLista(r.para), cc: formatearLista(r.cc), cco: '', asunto: r.asunto,
          ...(diseno ? { texto: '', html: diseno.html, cita: r.texto.trimStart() } : { texto: r.texto })
        })
        for (const [cid, indice] of diseno?.usados ?? []) {
          const a = almacen.adjunto(origenId, indice)!
          almacen.adjuntar(nuevo, a.nombre, a.contenido, cid, tipoReal(a.contenido)?.tipo ?? null)
        }
        if (modo === 'reenviar')
          for (const a of origen.adjuntos) almacen.adjuntar(nuevo, a.nombre, almacen.adjunto(origenId, a.indice)!.contenido)
        return nuevo
      })
    }
    avisarEstado()
    return publico(borrador(n))
  })

  canal('guardarBorrador', z.tuple([z.object({
    id, cuentaId,
    para: z.string().max(20_000), cc: z.string().max(20_000), cco: z.string().max(20_000),
    asunto: linea(1000), texto: z.string().max(2_000_000)
  })]), (c) => {
    if (!servicio.cuentas().some((x) => x.id === c.cuentaId)) throw new ErrorVisible('Elige una cuenta remitente.')
    almacen.guardarBorrador(c)
  })

  canal('descartarBorrador', z.tuple([id]), (n) => {
    almacen.descartarBorrador(n)
    avisarEstado()
  })

  canal('citarComoTexto', z.tuple([id]), (n) => {
    almacen.citarComoTexto(n)
    avisarEstado()
    return publico(borrador(n))
  })

  async function adjuntar(n: number, rutas: string[]) {
    let total = borrador(n).adjuntos.reduce((s, a) => s + a.tamano, 0)
    for (const ruta of rutas) {
      const nombre = basename(ruta)
      const info = await stat(ruta).catch(() => null)
      if (!info?.isFile()) throw new ErrorVisible(`«${nombre}» no es un archivo que se pueda adjuntar.`)
      total += info.size
      if (total > MAX_ADJUNTOS) throw new ErrorVisible(`«${nombre}» no cabe: los adjuntos no pueden pasar de 25 MB en total.`)
      const contenido = await readFile(ruta).catch(() => {
        throw new ErrorVisible(`No se ha podido leer «${nombre}».`)
      })
      almacen.adjuntar(n, nombreSeguro(nombre), contenido)
    }
    avisarEstado()
    return publico(borrador(n))
  }

  canal('elegirAdjuntos', z.tuple([id]), async (n) => {
    const { filePaths } = await dialog.showOpenDialog(ventana()!, {
      title: 'Adjuntar archivos', buttonLabel: 'Adjuntar', properties: ['openFile', 'multiSelections']
    })
    return adjuntar(n, filePaths)
  })
  // Las rutas las obtiene el preload a partir de archivos soltados de verdad en la ventana.
  canal('soltarAdjuntos', z.tuple([id, z.array(z.string().min(1).max(4096)).max(100)]), adjuntar)
  canal('quitarAdjunto', z.tuple([id, id]), (n, a) => {
    almacen.quitarAdjunto(n, a)
    avisarEstado()
    return publico(borrador(n))
  })

  const enviando = new Set<number>()
  canal('enviar', z.tuple([id]), async (n) => {
    if (enviando.has(n)) throw new ErrorVisible('Este mensaje ya se está enviando.')
    const b = borrador(n)
    if (!servicio.cuentas().some((c) => c.id === b.cuentaId)) throw new ErrorVisible('Elige una cuenta remitente.')
    const campos = [b.para, b.cc, b.cco].map(analizarDestinatarios)
    const malas = campos.flatMap((c) => c.invalidas)
    if (malas.length) throw new ErrorVisible(`Revisa esta dirección: ${malas[0]}`)
    if (!campos.some((c) => c.validas.length)) throw new ErrorVisible('Escribe al menos un destinatario.')
    enviando.add(n)
    try {
      const aviso = await servicio.enviar(b)
      almacen.descartarBorrador(n)
      return aviso
    } catch (e) {
      almacen.errorBorrador(n, e instanceof ErrorVisible ? e.message : 'No se ha podido enviar.')
      throw e
    } finally {
      enviando.delete(n)
      avisarEstado()
    }
  })

  const direccion = z.string().trim().refine(direccionValida)
  canal('detectarServidores', z.tuple([direccion]), (d) => servicio.detectarServidores(d))
  canal('probarYGuardarCuenta', z.tuple([z.object({
    id: cuentaId.optional(),
    tipo: z.enum(['gmail', 'outlook', 'proton', 'dominio']),
    nombre: linea(120),
    direccion,
    usuario: linea(254).pipe(z.string().min(1)),
    contrasena: z.string().max(500),
    servidores,
    idAplicacion: z.string().trim().max(100)
  })]), (f) => {
    if (f.tipo === 'outlook' && !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(f.idAplicacion))
      throw new ErrorVisible('El identificador de aplicación no es válido. Tiene 36 caracteres, con números, letras y guiones.')
    const existente = servicio.cuentas().find((c) => c.id === f.id)
    if (existente && existente.tipo !== f.tipo) throw new ErrorVisible('No se puede cambiar el tipo de una cuenta.')
    if (f.id && !existente) throw new ErrorVisible('Esta cuenta ya no existe.')
    if (!f.id && !f.contrasena && f.tipo !== 'outlook') throw new ErrorVisible('Escribe la contraseña.')
    if (servicio.cuentas().some((c) => c.id !== f.id && c.direccion.toLowerCase() === f.direccion.toLowerCase()))
      throw new ErrorVisible('Ya tienes esta cuenta en Sobre.')
    return servicio.probarYGuardarCuenta(f)
  })
  canal('cancelarPrueba', z.tuple([]), () => servicio.cancelarPrueba())
  canal('eliminarCuenta', z.tuple([cuentaId]), (c) => servicio.eliminarCuenta(c))

  canal('cambiarModo', z.tuple([z.boolean()]), (demo) => cambiarModo(demo))

  if (servicio.simulador) {
    const s = servicio.simulador
    canal('simular', z.tuple([simulacion, z.boolean()]), (que, activa) => s.simular(que, activa))
    canal('simularCorreoNuevo', z.tuple([]), () => s.correoNuevo())
  }
}
