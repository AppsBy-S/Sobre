import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { formatearLista, prepararRespuesta } from '../src/compartido/responder'
import type { Carpeta, Cursor, FormularioCuenta, ResumenMensaje } from '../src/compartido/tipos'
import { Almacen } from '../src/main/almacen'
import { leerAutoconfig } from '../src/main/correo/deteccion'
import { ServicioImap, type Boveda, type OpcionesServicio } from '../src/main/correo/servicio'
import { contenidoBorrador, prepararHtmlReenvio } from '../src/main/componer'
import { interpretar } from '../src/main/interpretar'
import { textoAviso } from '../src/main/textoAviso'
import { certificado, confiar, correo, hasta, servidorCorreo } from './apoyo/servidor'

type Servidor = Awaited<ReturnType<typeof servidorCorreo>>
let cred: { key: string; cert: string }
const limpiar: (() => void)[] = []

// Sustituye a safeStorage, que solo existe dentro de Electron.
const boveda: Boveda = {
  cifrar: (t) => Buffer.from(t).map((b) => b ^ 0x5a),
  descifrar: (d) => Buffer.from(d).map((b) => b ^ 0x5a).toString()
}

beforeAll(async () => {
  cred = await certificado()
  confiar(cred.cert)
})
afterEach(() => {
  while (limpiar.length) limpiar.pop()!()
})

const formulario = (s: Servidor, x: Partial<FormularioCuenta> = {}): FormularioCuenta => ({
  tipo: 'dominio', nombre: 'Yo Misma', direccion: 'yo@mio.example', usuario: 'yo', contrasena: 'clave-secreta-1', servidores: s.servidores, idAplicacion: '', ...x
})

async function servidor(o: Partial<Parameters<typeof servidorCorreo>[0]> = {}) {
  const s = await servidorCorreo({ credenciales: cred, ...o })
  limpiar.push(() => s.cerrar())
  return s
}

function app(ruta = ':memory:', op: OpcionesServicio = {}) {
  const a = new Almacen(ruta)
  const llegados: string[] = []
  const svc = new ServicioImap(a, boveda, () => {}, {
    esperaCopia: 50, esperaReconexion: 30, alLlegar: (l) => llegados.push(...l.map((m) => m.asunto)), ...op
  })
  limpiar.push(() => svc.cerrar())
  return { a, svc, llegados }
}

async function conectada(s: Servidor, x: Partial<FormularioCuenta> = {}, ruta?: string) {
  const { a, svc, llegados } = app(ruta)
  const r = await svc.probarYGuardarCuenta(formulario(s, x))
  expect(r).toMatchObject({ guardada: true })
  await hasta(() => svc.cuentas().every((c) => c.estado.tipo === 'al-dia'), 'cuenta al día')
  return { a, svc, llegados, id: svc.cuentas().at(-1)!.id }
}

const ver = async (svc: ServicioImap, carpeta: Carpeta = 'recibidos', limite = 200) =>
  (await svc.listar({ cuentaId: null, carpeta, desde: null, limite })).mensajes

const borrador = (a: Almacen, cuentaId: string, x: Partial<Parameters<Almacen['crearBorrador']>[0]> = {}) =>
  a.borrador(a.crearBorrador({
    cuentaId, modo: 'nuevo', origenId: null, inReplyTo: null, referencias: [], para: 'ana@fuera.example', cc: '', cco: '',
    asunto: 'Hola', texto: 'Texto con eñe', ...x
  }))!

describe('añadir cuentas', () => {
  it('prueba IMAP y SMTP, guarda y no deja la contraseña a la vista', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sobre-'))
    const s = await servidor()
    const { svc } = await conectada(s, {}, join(dir, 'x.sqlite'))
    expect(JSON.stringify(svc.cuentas())).not.toContain('clave-secreta')
    for (const f of readdirSync(dir)) expect(readFileSync(join(dir, f)).includes('clave-secreta')).toBe(false)
  })
  it('funciona con STARTTLS', async () => {
    const s = await servidor({ starttls: true, inbox: [{ raw: correo(1) }] })
    const { svc } = await conectada(s)
    expect(await ver(svc)).toHaveLength(1)
  })
  it('explica una contraseña incorrecta y no guarda', async () => {
    const s = await servidor()
    const { svc } = app()
    const r = await svc.probarYGuardarCuenta(formulario(s, { contrasena: 'mala' }))
    expect(r.guardada).toBe(false)
    expect(r.imap.mensaje).toBe('El servidor no acepta el usuario o la contraseña.')
    expect(r.smtp.mensaje).toBe('El servidor no acepta el usuario o la contraseña.')
    expect(svc.cuentas()).toEqual([])
  })
  it('rechaza un certificado que no es de confianza', async () => {
    const s = await servidor({ credenciales: await certificado() })
    const r = await app().svc.probarYGuardarCuenta(formulario(s))
    expect([r.imap.ok, r.smtp.ok]).toEqual([false, false])
    expect(r.imap.mensaje).toContain('certificado')
    expect(r.smtp.mensaje).toContain('certificado')
  })
  it('rechaza un certificado de otro nombre', async () => {
    const otro = await certificado('otro.example')
    confiar(otro.cert)
    const r = await app().svc.probarYGuardarCuenta(formulario(await servidor({ credenciales: otro })))
    expect(r.imap.mensaje).toContain('no corresponde')
    expect(r.smtp.mensaje).toContain('no corresponde')
  })
  it('no sigue sin cifrar si falta STARTTLS, y avisa si la seguridad es otra', async () => {
    const con = await servidor({ starttls: true })
    const tls = structuredClone(con.servidores)
    tls.imap.seguridad = tls.smtp.seguridad = 'tls'
    const r = await app().svc.probarYGuardarCuenta(formulario(con, { servidores: tls }))
    expect(r.imap.mensaje).toContain('STARTTLS')
    expect(r.smtp.mensaje).toContain('STARTTLS')
  })
  it('explica un puerto cerrado', async () => {
    const s = await servidor()
    s.cerrar()
    const r = await app().svc.probarYGuardarCuenta(formulario(s))
    expect(r.smtp.mensaje).toContain('rechaza la conexión en el puerto')
  })
  it('no manda la contraseña guardada a un servidor nuevo', async () => {
    const s = await servidor()
    const { svc, id } = await conectada(s)
    const otros = structuredClone(s.servidores)
    otros.imap.host = 'malo.example'
    await expect(svc.probarYGuardarCuenta(formulario(s, { id, contrasena: '', servidores: otros }))).rejects.toThrow('escribe otra vez')
    expect((await svc.probarYGuardarCuenta(formulario(s, { id, contrasena: '', nombre: 'Otro' }))).guardada).toBe(true)
    expect(svc.cuentas()[0]!.nombre).toBe('Otro')
  })
  it('lee la autoconfiguración y descarta lo que no va cifrado', () => {
    const xml = (t: string) => `<clientConfig><incomingServer type="pop3"><hostname>pop.a.example</hostname><port>995</port><socketType>SSL</socketType></incomingServer>
      <incomingServer type="imap"><hostname>imap.%EMAILDOMAIN%</hostname><port>993</port><socketType>${t}</socketType></incomingServer>
      <outgoingServer type="smtp"><hostname>smtp.a.example</hostname><port>587</port><socketType>STARTTLS</socketType></outgoingServer></clientConfig>`
    expect(leerAutoconfig(xml('SSL'), 'a.example')).toEqual({
      imap: { host: 'imap.a.example', puerto: 993, seguridad: 'tls' }, smtp: { host: 'smtp.a.example', puerto: 587, seguridad: 'starttls' }
    })
    expect(leerAutoconfig(xml('plain'), 'a.example')).toBeNull()
  })
})

describe('recibir', () => {
  const muchos = (n: number) => Array.from({ length: n }, (_, i) => {
    const fecha = new Date(Date.now() - (n - i) * 3_600_000)
    return { raw: correo(i + 1, { fecha }), internaldate: fecha as never, flags: ['\\Seen'] }
  })

  it('baja primero los recientes y los antiguos al pedirlos, sin huecos ni repetidos', async () => {
    const s = await servidor({ inbox: muchos(130) })
    const { svc, a, id } = await conectada(s)
    expect(a.uids(id, 'recibidos').size).toBe(50)
    const todos: ResumenMensaje[] = []
    let desde: Cursor | null = null
    for (let hay = true; hay;) {
      const p = await svc.listar({ cuentaId: null, carpeta: 'recibidos', desde, limite: 40 })
      todos.push(...p.mensajes)
      hay = p.hayMas
      const u = todos.at(-1)!
      desde = { fecha: u.fecha, id: u.id }
    }
    expect(todos.map((m) => m.asunto)).toEqual(Array.from({ length: 130 }, (_, i) => `Asunto ${130 - i}`))
    await hasta(() => a.porDescargar(id, 1e9).length === 0, 'contenido descargado', 15000)
  })

  it('mezcla cuentas por fecha aunque una tenga mucho más correo', async () => {
    const s1 = await servidor({ inbox: muchos(120) })
    const viejo = new Date(Date.now() - 100.5 * 3_600_000)
    const s2 = await servidor({ inbox: [{ raw: correo('viejo', { fecha: viejo }), internaldate: viejo as never }] })
    const { svc } = await conectada(s1)
    await svc.probarYGuardarCuenta(formulario(s2, { direccion: 'dos@mio.example' }))
    await hasta(() => svc.cuentas().every((c) => c.estado.tipo === 'al-dia'))
    const p1 = await svc.listar({ cuentaId: null, carpeta: 'recibidos', desde: null, limite: 50 })
    expect(p1.mensajes.some((m) => m.asunto === 'Asunto viejo')).toBe(false)
    const u = p1.mensajes.at(-1)!
    const p2 = await svc.listar({ cuentaId: null, carpeta: 'recibidos', desde: { fecha: u.fecha, id: u.id }, limite: 100 })
    const fechas = [...p1.mensajes, ...p2.mensajes].map((m) => m.fecha)
    expect(fechas).toEqual([...fechas].sort((x, y) => y - x))
    expect(p2.mensajes.map((m) => m.asunto)).toContain('Asunto viejo')
  })

  it('recibe los nuevos al momento con IDLE', async () => {
    const s = await servidor()
    const { svc } = await conectada(s)
    await hasta(() => s.imap.connections.size >= 2, 'segunda conexión')
    s.entra(correo('nuevo'))
    await hasta(async () => (await ver(svc))[0]?.extracto === 'Cuerpo nuevo', 'correo nuevo', 5000)
    expect(svc.cuentas()[0]!.sinLeer).toBe(1)
    // Con la vigilancia ya en marcha, sin ninguna sincronización pendiente.
    await new Promise((r) => setTimeout(r, 1000))
    s.entra(correo('segundo'))
    await hasta(async () => (await ver(svc)).some((m) => m.extracto === 'Cuerpo segundo'), 'segundo correo', 3000)
  })

  it('refleja lo que se lee o se borra desde otro programa', async () => {
    const s = await servidor({ inbox: [{ raw: correo(1) }, { raw: correo(2) }] })
    const { svc } = await conectada(s)
    const { ImapFlow } = await import('imapflow')
    const otro = new ImapFlow({ host: 'localhost', port: s.servidores.imap.puerto, secure: true, auth: { user: 'yo', pass: 'clave-secreta-1' }, logger: false })
    await otro.connect()
    limpiar.push(() => otro.close())
    await otro.mailboxOpen('INBOX')
    await otro.messageFlagsAdd('1', ['\\Seen'])
    await hasta(async () => (await ver(svc)).find((m) => m.asunto === 'Asunto 1')?.leido, 'leído en otro sitio')
    await otro.messageDelete('2')
    await hasta(async () => (await ver(svc)).length === 1, 'borrado en otro sitio')
  })

  it('marca como leído en el servidor, también lo leído sin conexión', async () => {
    const s = await servidor({ inbox: [{ raw: correo(1) }, { raw: correo(2) }] })
    const { svc, a, id } = await conectada(s)
    const [dos, uno] = (await ver(svc)).sort((x, y) => y.asunto.localeCompare(x.asunto))
    await svc.marcarLeido(uno!.id)
    expect(s.carpeta('INBOX').messages[0]!.flags).toContain('\\Seen')
    await hasta(() => a.porDescargar(id, 1e9).length === 0)

    s.puerta.cortar()
    await hasta(() => !svc.conectado, 'sin conexión')
    await svc.marcarLeido(dos!.id)
    expect((await ver(svc)).every((m) => m.leido)).toBe(true)
    expect(a.cuerpo(dos!.id)!.texto).toContain('Cuerpo 2')
    s.entra(correo('mientras'))

    s.puerta.cortada = false
    await hasta(() => s.carpeta('INBOX').messages[1]!.flags.includes('\\Seen'), 'leído enviado al volver')
    await hasta(async () => (await ver(svc)).some((m) => m.asunto === 'Asunto mientras'), 'lo llegado durante el corte')
    expect((await ver(svc)).find((m) => m.id === dos!.id)!.leido).toBe(true)
  })

  it('arranca sin conexión con lo ya descargado', async () => {
    const ruta = join(mkdtempSync(join(tmpdir(), 'sobre-')), 'x.sqlite')
    const s = await servidor({ inbox: muchos(60) })
    const uno = await conectada(s, {}, ruta)
    await hasta(() => uno.a.porDescargar(uno.id, 1e9).length === 0)
    uno.svc.cerrar()
    uno.a.cerrar()
    s.puerta.cortar()
    const { svc, a } = app(ruta)
    svc.arrancar()
    await hasta(() => !svc.conectado)
    const p = await svc.listar({ cuentaId: null, carpeta: 'recibidos', desde: null, limite: 100 })
    expect(p).toMatchObject({ hayMas: true, faltaConexion: true })
    expect(p.mensajes).toHaveLength(50)
    expect(a.cuerpo(p.mensajes[0]!.id)!.texto).toContain('Cuerpo 60')
  })

  it('empieza de cero si el servidor renumera la carpeta', async () => {
    const s = await servidor({ inbox: [{ raw: correo(1) }, { raw: correo(2) }] })
    const { svc, a, id } = await conectada(s)
    const antes = a.carpeta(id, 'recibidos')!
    a.guardarCarpeta(id, 'recibidos', { ...antes, validez: '999' })
    svc.reconectar()
    await hasta(() => a.carpeta(id, 'recibidos')?.validez === antes.validez, 'nueva validez')
    expect(await ver(svc)).toHaveLength(2)
  })

  it('no baja solo un mensaje enorme, pero lo baja al abrirlo', async () => {
    const grande = correo('grande', {
      cabeceras: ['MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary=z'],
      cuerpo: ['--z', 'Content-Type: text/plain', '', 'Va adjunto', '--z', 'Content-Type: application/zip; name=g.zip', 'Content-Disposition: attachment; filename=g.zip',
        'Content-Transfer-Encoding: base64', '', ('A'.repeat(76) + '\r\n').repeat(75_000), '--z--'].join('\r\n')
    })
    const s = await servidor({ inbox: [{ raw: grande }, { raw: correo(2) }] })
    const { svc, a } = await conectada(s)
    await hasta(async () => (await ver(svc)).some((m) => m.extracto === 'Cuerpo 2'))
    const m = (await ver(svc)).find((x) => x.asunto === 'Asunto grande')!
    expect(m).toMatchObject({ descargado: false, conAdjuntos: true })
    await svc.descargar(m.id)
    expect(a.mensaje(m.id)).toMatchObject({ descargado: true, adjuntos: [{ nombre: 'g.zip' }] })
  })

  it('no deja que una fecha futura suba un correo a lo alto de la lista', async () => {
    const s = await servidor({ inbox: [{ raw: correo('futuro', { fecha: new Date(Date.now() + 1e11) }), internaldate: new Date(Date.now() - 1e8) as never }, { raw: correo(2) }] })
    const { svc } = await conectada(s)
    expect((await ver(svc))[0]!.asunto).toBe('Asunto 2')
  })
})

describe('enviar', () => {
  it('responde conservando el hilo, con adjuntos, y guarda una sola copia en Enviados', async () => {
    const s = await servidor({ inbox: [{ raw: correo(7, { cabeceras: ['References: <5@fuera.example> <6@fuera.example>', 'Content-Type: text/plain'] }) }] })
    const { svc, a, id } = await conectada(s)
    await hasta(() => a.porDescargar(id, 1e9).length === 0)
    const m = (await ver(svc))[0]!
    const r = prepararRespuesta(a.original(m.id)!, 'responder', ['yo@mio.example'])
    const b = borrador(a, id, { modo: 'responder', para: formatearLista(r.para), cco: 'oculta@fuera.example', asunto: r.asunto, inReplyTo: r.inReplyTo, referencias: r.referencias })
    const binario = Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 256))
    a.adjuntar(b.id, 'informe año.bin', binario)
    expect(await svc.enviar(b)).toBeNull()

    expect(s.recibidos).toHaveLength(1)
    const { para, crudo } = s.recibidos[0]!
    expect(para).toEqual(['p7@fuera.example', 'oculta@fuera.example'])
    expect(crudo).not.toMatch(/oculta@|^bcc/im)
    const x = await interpretar(Buffer.from(crudo, 'binary'))
    expect(x).toMatchObject({ inReplyTo: '<7@fuera.example>', referencias: ['<5@fuera.example>', '<6@fuera.example>', '<7@fuera.example>'], asunto: 'Re: Asunto 7' })
    expect(x.adjuntos[0]!.nombre).toBe('informe año.bin')
    expect(x.adjuntos[0]!.contenido.equals(binario)).toBe(true)

    await hasta(async () => (await ver(svc, 'enviados'))[0]?.conAdjuntos, 'copia en Enviados')
    const enviados = s.carpeta('Enviados').messages
    expect(enviados).toHaveLength(1)
    expect(enviados[0]!.flags).toContain('\\Seen')
    expect(enviados[0]!.raw).toMatch(/^bcc: oculta@/im)
    expect(a.copias(id)).toEqual([])
    svc.reconectar()
    await hasta(() => svc.cuentas()[0]!.estado.tipo === 'al-dia')
    expect(await ver(svc, 'enviados')).toHaveLength(1)
  })

  it.each([
    ['Gmail, que guarda la copia', ['UIDPLUS', 'MOVE', 'X-GM-EXT-1']],
    ['un dominio cuyo servidor ya la guarda', ['UIDPLUS', 'MOVE']]
  ])('no duplica la copia con %s', async (_n, plugins) => {
    const s = await servidor({ guardaEnviados: true, plugins })
    const { svc, a, id } = await conectada(s)
    await svc.enviar(borrador(a, id))
    await hasta(async () => (await ver(svc, 'enviados')).length > 0 && !a.copias(id).length, 'Enviados')
    expect(s.carpeta('Enviados').messages).toHaveLength(1)
  })

  it('con Gmail nunca sube una copia propia', async () => {
    const s = await servidor({ plugins: ['UIDPLUS', 'X-GM-EXT-1'] })
    const { svc, a, id } = await conectada(s)
    await svc.enviar(borrador(a, id))
    await hasta(() => !a.copias(id).length)
    expect(s.carpeta('Enviados').messages).toHaveLength(0)
  })

  it('si la copia no se puede guardar, el envío vale y la copia se guarda después', async () => {
    const s = await servidor()
    const { svc, a, id } = await conectada(s)
    s.puerta.cortar()
    await hasta(() => !svc.conectado)
    expect(await svc.enviar(borrador(a, id))).toBeNull()
    expect(a.copias(id)).toHaveLength(1)
    s.puerta.cortada = false
    await hasta(() => s.carpeta('Enviados').messages.length === 1 && !a.copias(id).length, 'copia tardía')
  })

  it('un envío rechazado se explica y no guarda copia', async () => {
    const s = await servidor()
    const { svc, a, id } = await conectada(s)
    s.control.rechazarMensaje = true
    const b = borrador(a, id)
    await expect(svc.enviar(b)).rejects.toThrow('el texto está a salvo')
    await expect(svc.enviar(borrador(a, id, { para: 'noexiste@fuera.example' }))).rejects.toThrow('no acepta a noexiste@fuera.example')
    expect(a.copias(id)).toEqual([])
    expect(a.borrador(b.id)!.texto).toBe('Texto con eñe')
  })

  it('avisa si solo falla algún destinatario', async () => {
    const s = await servidor()
    const { svc, a, id } = await conectada(s)
    expect(await svc.enviar(borrador(a, id, { para: 'ana@fuera.example, noexiste@fuera.example' }))).toContain('ha rechazado a noexiste@')
    expect(s.recibidos[0]!.para).toEqual(['ana@fuera.example'])
  })
})

describe('eliminar', () => {
  it.each([
    ['con MOVE', ['UIDPLUS', 'MOVE']], ['solo con UIDPLUS', ['UIDPLUS']], ['sin ninguno de los dos', []]
  ])('mueve a la papelera %s y no toca lo demás', async (_n, plugins) => {
    const s = await servidor({ plugins, inbox: [{ raw: correo(1) }, { raw: correo(2), flags: ['\\Deleted'] }, { raw: correo(3) }] })
    const { svc } = await conectada(s)
    await svc.mover((await ver(svc)).find((m) => m.asunto === 'Asunto 1')!.id, 'papelera')
    expect(s.carpeta('Papelera').messages.map((m) => /<p\d@/.exec(m.raw)![0])).toEqual(['<p1@'])
    expect((await ver(svc)).map((m) => m.asunto)).toEqual(['Asunto 3'])
    // Lo que otro programa tenía marcado sigue en el servidor.
    expect(s.carpeta('INBOX').messages.some((m) => m.raw.includes('<p2@'))).toBe(true)
    svc.reconectar()
    await hasta(() => svc.cuentas()[0]!.estado.tipo === 'al-dia')
    expect((await ver(svc)).map((m) => m.asunto)).toEqual(['Asunto 3'])
  })
  it('crea la papelera si el servidor no tiene', async () => {
    const s = await servidor({ sinPapelera: true, inbox: [{ raw: correo(1) }] })
    const { svc } = await conectada(s)
    await svc.mover((await ver(svc))[0]!.id, 'papelera')
    expect(s.carpeta('Trash').messages).toHaveLength(1)
  })
  it.each([['con MOVE', ['UIDPLUS', 'MOVE']], ['sin MOVE ni UIDPLUS', []]])('se ve en la papelera y se puede devolver a Recibidos %s', async (_n, plugins) => {
    const s = await servidor({ plugins, inbox: [{ raw: correo(1) }] })
    const { svc } = await conectada(s)
    await svc.mover((await ver(svc))[0]!.id, 'papelera')
    await hasta(async () => (await ver(svc, 'papelera'))[0]?.extracto === 'Cuerpo 1', 'correo en la papelera')
    expect(await ver(svc)).toEqual([])
    await svc.mover((await ver(svc, 'papelera'))[0]!.id, 'recibidos')
    await hasta(async () => (await ver(svc)).length === 1, 'correo de vuelta')
    expect(await ver(svc, 'papelera')).toEqual([])
  })
  it('eliminar algo que ya está en la papelera no lo borra', async () => {
    const s = await servidor({ inbox: [{ raw: correo(1) }] })
    const { svc } = await conectada(s)
    await svc.mover((await ver(svc))[0]!.id, 'papelera')
    await hasta(async () => (await ver(svc, 'papelera')).length === 1)
    await svc.mover((await ver(svc, 'papelera'))[0]!.id, 'papelera')
    expect(await ver(svc, 'papelera')).toHaveLength(1)
    expect(s.carpeta('Papelera').messages).toHaveLength(1)
  })
  it('enseña el spam aparte, sin contarlo, y lo rescata', async () => {
    const s = await servidor({ spam: [{ raw: correo(9) }] })
    const { svc } = await conectada(s)
    await hasta(async () => (await ver(svc, 'spam')).length === 1, 'spam')
    expect(await ver(svc)).toEqual([])
    expect(svc.cuentas()[0]!.sinLeer).toBe(0)
    await svc.mover((await ver(svc, 'spam'))[0]!.id, 'recibidos')
    expect(s.carpeta('Correo no deseado').messages).toHaveLength(0)
    await hasta(async () => (await ver(svc)).length === 1, 'rescatado')
    expect(svc.cuentas()[0]!.sinLeer).toBe(1)
  })
  it('sin conexión no elimina nada', async () => {
    const s = await servidor({ inbox: [{ raw: correo(1) }] })
    const { svc } = await conectada(s)
    s.puerta.cortar()
    await hasta(() => !svc.conectado)
    await expect(svc.mover((await ver(svc))[0]!.id, 'papelera')).rejects.toThrow('sigue en su sitio')
    expect(await ver(svc)).toHaveLength(1)
  })
  it('quitar una cuenta borra su copia local', async () => {
    const s = await servidor({ inbox: [{ raw: correo(1) }] })
    const { svc, a, id } = await conectada(s)
    await svc.eliminarCuenta(id)
    expect(a.cuentas()).toEqual([])
    expect(a.uids(id, 'recibidos').size).toBe(0)
    expect(s.carpeta('INBOX').messages).toHaveLength(1)
  })
})

describe('buscar', () => {
  const antiguos = (n: number) => Array.from({ length: n }, (_, i) => {
    const fecha = new Date(Date.now() - (n - i) * 3_600_000)
    return { raw: correo(i + 1, { fecha, cuerpo: i === 4 ? 'La factura del camión azul' : `Cuerpo ${i + 1}` }), internaldate: fecha as never }
  })
  const buscar = async (svc: ServicioImap, a: Almacen, texto: string) => {
    const c = { cuentaId: null, carpeta: 'recibidos' as const, texto }
    const { ids, incompleta } = await svc.buscarEnServidor(c)
    return { incompleta, asuntos: a.buscar({ ...c, ids }).mensajes.map((m) => m.asunto), local: a.buscar({ ...c, ids: [] }).mensajes.length }
  }

  it.each([['un dominio', ['UIDPLUS', 'MOVE']], ['Gmail', ['UIDPLUS', 'MOVE', 'X-GM-EXT-1']]])('encuentra en %s lo que aún no está descargado, sin alterar la lista', async (_n, plugins) => {
    const s = await servidor({ plugins, inbox: antiguos(120) })
    const { svc, a, id } = await conectada(s)
    const sinLeer = svc.cuentas()[0]!.sinLeer
    expect(a.buscar({ cuentaId: null, carpeta: 'recibidos', texto: 'factura', ids: [] }).mensajes).toEqual([])
    const r = await buscar(svc, a, 'factura azul')
    expect(r).toMatchObject({ incompleta: false, asuntos: ['Asunto 5'] })
    expect(svc.cuentas()[0]!.sinLeer).toBe(sinLeer)
    expect((await svc.listar({ cuentaId: null, carpeta: 'recibidos', desde: null, limite: 50 })).mensajes.at(-1)!.asunto).toBe('Asunto 71')
    // Ya descargado, se encuentra sin servidor y sin acentos.
    await hasta(() => a.buscar({ cuentaId: null, carpeta: 'recibidos', texto: 'CAMION', ids: [] }).mensajes.length === 1, 'hallazgo descargado')
    // Al llegar a él desplazándose no se repite, y una sincronización no lo quita.
    svc.reconectar()
    await hasta(() => svc.cuentas()[0]!.estado.tipo === 'al-dia')
    expect(a.uids(id, 'recibidos').has(5)).toBe(true)
    const todos = await ver(svc)
    const u = todos.at(-1)!
    todos.push(...(await svc.listar({ cuentaId: null, carpeta: 'recibidos', desde: { fecha: u.fecha, id: u.id }, limite: 200 })).mensajes)
    expect(todos.map((m) => m.asunto)).toEqual(Array.from({ length: 120 }, (_, i) => `Asunto ${120 - i}`))
  })
  it('avisa si no puede buscar en el servidor', async () => {
    const s = await servidor({ inbox: antiguos(60) })
    const { svc, a } = await conectada(s)
    s.puerta.cortar()
    await hasta(() => !svc.conectado)
    expect((await buscar(svc, a, 'factura')).incompleta).toBe(true)
  })
  it('busca por remitente y trata los comodines como texto', async () => {
    const s = await servidor({ inbox: antiguos(3) })
    const { svc, a } = await conectada(s)
    expect((await buscar(svc, a, 'persona 2')).asuntos).toEqual(['Asunto 2'])
    expect((await buscar(svc, a, '%')).asuntos).toEqual([])
  })
  it('al actualizar desde una versión anterior conserva todo y permite buscar', async () => {
    const ruta = join(mkdtempSync(join(tmpdir(), 'sobre-')), 'x.sqlite')
    const uno = new Almacen(ruta)
    uno.insertar('c', 'recibidos', await interpretar(Buffer.from(correo('antiguo'), 'latin1')), { leido: true })
    const b = borrador(uno, 'c')
    uno.cerrar()
    const { DatabaseSync } = await import('node:sqlite')
    const db = new DatabaseSync(ruta)
    for (const [tabla, c] of [['mensajes', 'buscable'], ['borradores', 'html'], ['borradores', 'cita'], ['adjuntos_borrador', 'cid'], ['adjuntos_borrador', 'tipo']])
      db.exec(`ALTER TABLE ${tabla} DROP COLUMN ${c}`)
    db.close()
    const dos = new Almacen(ruta)
    expect(dos.buscar({ cuentaId: null, carpeta: 'recibidos', texto: 'cuerpo antiguo', ids: [] }).mensajes).toHaveLength(1)
    expect(dos.borrador(b.id)).toMatchObject({ texto: 'Texto con eñe', conDiseno: false })
    dos.cerrar()
  })
})

describe('avisos', () => {
  it('avisa solo de lo nuevo y sin leer', async () => {
    const s = await servidor({ inbox: [{ raw: correo(1) }] })
    const { svc, llegados } = await conectada(s)
    s.entra(correo('visto'), ['\\Seen'])
    s.entra(correo('nuevo'))
    await hasta(async () => (await ver(svc)).length === 3)
    expect(llegados).toEqual(['Asunto nuevo'])
  })
  it('resume varios y limpia lo que escribe el remitente', () => {
    const m = (nombre: string, asunto: string) => ({ de: { nombre, direccion: 'a@b.example' }, asunto }) as ResumenMensaje
    expect(textoAviso([m('Ana\u202e <b>', 'Hola\nadiós')])).toEqual({ title: 'Ana  ‹b›', body: 'Hola adiós' })
    expect(textoAviso([m('', '')])).toEqual({ title: 'a@b.example', body: 'Sin asunto' })
    expect(textoAviso([m('Ana', ''), m('Ana', ''), m('Luis', '')])).toEqual({ title: '3 correos nuevos', body: 'Ana, Luis' })
  })
})

describe('reenviar con diseño', () => {
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
  const html = '<table bgcolor="#eee"><tr><td><h1 style="color:red">Oferta</h1><img src="cid:Logo@x"><img src="https://fuera.example/a.png" width="300"><script>malo()</script><a href="javascript:x()">no</a></td></tr></table>'
  const preparar = () => {
    const a = new Almacen(':memory:')
    const d = prepararHtmlReenvio('De: Ana <ana@x.example>', html, new Map([['logo@x', 0], ['otra@x', 1]]))
    const b = borrador(a, 'c', { modo: 'reenviar', texto: 'Mira <esto>', html: d.html, cita: 'De: Ana\n\nOferta' })
    for (const cid of d.usados.keys()) a.adjuntar(b.id, 'logo.png', PNG, cid, 'image/png')
    a.adjuntar(b.id, 'otro.txt', Buffer.from('hola'))
    return { a, id: b.id, d }
  }
  it('manda el original saneado, con sus imágenes y la nota encima', async () => {
    const s = await servidor()
    const { svc, a, id } = await conectada(s)
    const { a: origen, id: previo, d } = preparar()
    expect([...d.usados]).toEqual([['logo@x', 0]])
    const p = origen.borrador(previo)!
    expect(p.adjuntos.map((x) => x.nombre)).toEqual(['otro.txt'])
    const b = borrador(a, id, { modo: 'reenviar', texto: p.texto, html: p.html, cita: p.cita })
    a.adjuntar(b.id, 'logo.png', PNG, 'logo@x', 'image/png')
    a.adjuntar(b.id, 'otro.txt', Buffer.from('hola'))
    await svc.enviar(b)
    const x = await interpretar(Buffer.from(s.recibidos[0]!.crudo, 'binary'))
    expect(x.html).toContain('Mira &lt;esto&gt;')
    expect(x.html).toContain('De: Ana &lt;ana@x.example&gt;')
    expect(x.html).toMatch(/<h1 style="color:red">Oferta<\/h1>/)
    expect(x.html).toContain('src="cid:logo@x"')
    expect(x.html).toContain('https://fuera.example/a.png')
    expect(x.html).not.toMatch(/script|malo|javascript/)
    expect(x.texto).toContain('Mira <esto>')
    expect(x.adjuntos.map((y) => [y.nombre, y.cid, y.enLinea])).toEqual(expect.arrayContaining([['logo.png', 'logo@x', true], ['otro.txt', null, false]]))
  })
  it('se puede pasar a texto sin perder la nota ni los adjuntos', () => {
    const { a, id } = preparar()
    a.citarComoTexto(id)
    a.citarComoTexto(id)
    const b = a.borrador(id)!
    expect(b).toMatchObject({ texto: 'Mira <esto>\n\nDe: Ana\n\nOferta', html: null, conDiseno: false })
    expect(contenidoBorrador(b, a).attachments.map((x) => x.filename)).toEqual(['otro.txt'])
  })
})

describe('Proton mediante Bridge', () => {
  // Certificado que el sistema no reconoce, como el de Bridge.
  const bridge = async (o = {}) => servidor({ credenciales: await certificado('127.0.0.1'), starttls: true, usuario: 'yo@proton.example', ...o })
  const proton = (s: Servidor, x: Partial<FormularioCuenta> = {}) => formulario(s, { tipo: 'proton', direccion: 'yo@proton.example', usuario: 'otro', ...x })

  it.each([['STARTTLS', true], ['TLS', false]])('se conecta con %s, envía y no duplica la copia', async (_n, starttls) => {
    const s = await bridge({ starttls, inbox: [{ raw: correo(1) }], guardaEnviados: true })
    const { svc, a } = app()
    expect(await svc.probarYGuardarCuenta(proton(s))).toMatchObject({ guardada: true })
    await hasta(async () => (await ver(svc)).length === 1)
    const id = svc.cuentas()[0]!.id
    expect(svc.cuentas()[0]).toMatchObject({ usuario: 'yo@proton.example', servidores: { imap: { host: '127.0.0.1' } } })
    expect(await svc.enviar(borrador(a, id))).toBeNull()
    await hasta(() => !a.copias(id).length)
    await hasta(async () => (await ver(svc, 'enviados')).length === 1)
    expect(s.carpeta('Enviados').messages).toHaveLength(1)
  })
  it('después solo acepta ese certificado, y no manda la contraseña a otro', async () => {
    const s = await bridge()
    const { svc, a } = app()
    await svc.probarYGuardarCuenta(proton(s))
    await hasta(() => svc.cuentas()[0]!.estado.tipo === 'al-dia')
    const c = a.cuentas()[0]!
    svc.cerrar()
    const otro = await bridge()
    a.guardarCuenta({ ...c, servidores: { imap: { ...otro.servidores.imap, host: '127.0.0.1' }, smtp: { ...otro.servidores.smtp, host: '127.0.0.1' } } })
    const dos = new ServicioImap(a, boveda, () => {}, { esperaReconexion: 30 })
    limpiar.push(() => dos.cerrar())
    dos.arrancar()
    await hasta(() => dos.cuentas()[0]!.estado.tipo === 'error')
    expect(dos.cuentas()[0]!.estado).toMatchObject({ mensaje: expect.stringContaining('certificado de Proton Mail Bridge ha cambiado') })
    await expect(dos.enviar(borrador(a, c.id))).rejects.toThrow('certificado de Proton Mail Bridge ha cambiado')
    expect((await dos.probarYGuardarCuenta(proton(otro, { id: c.id, contrasena: '' }))).guardada).toBe(false)
    expect((await dos.probarYGuardarCuenta(proton(otro, { id: c.id }))).guardada).toBe(true)
  })
  it('explica que Bridge está cerrado o que la contraseña no es la suya', async () => {
    const s = await bridge()
    const { svc } = app()
    expect((await svc.probarYGuardarCuenta(proton(s, { contrasena: 'mala' }))).imap.mensaje).toContain('Bridge no acepta la contraseña')
    await svc.probarYGuardarCuenta(proton(s))
    await hasta(() => svc.cuentas()[0]!.estado.tipo === 'al-dia')
    s.cerrar()
    await hasta(() => JSON.stringify(svc.cuentas()[0]!.estado).includes('Proton Mail Bridge no responde'))
    expect(svc.cuentas()[0]!.estado.tipo).toBe('sin-conexion')
    await expect(app().svc.probarYGuardarCuenta(proton(s))).rejects.toThrow('Proton Mail Bridge no responde')
  })
})

describe('Outlook', () => {
  const CLIENTE = '11111111-2222-3333-4444-555555555555'
  const DIR = 'yo@outlook.example'

  /** Hace de Microsoft y de navegador. */
  async function montar(o: { navegador?: (url: URL) => void; duracion?: number } = {}) {
    const s = await servidor({ usuario: DIR, token: 'acceso-0', inbox: [{ raw: correo(1) }], guardaEnviados: true })
    const ms = { entradas: 0, renovaciones: 0, vale: '', fallo: null as null | number, reto: '', vuelta: '' }
    const web = createServer((q, r) => {
      let t = ''
      q.on('data', (x) => (t += x)).on('end', () => {
        const c = new URLSearchParams(t)
        const json = (n: number, x: object) => r.writeHead(n, { 'Content-Type': 'application/json' }).end(JSON.stringify(x))
        if (ms.fallo) return json(ms.fallo, {})
        const bien = c.get('client_id') === CLIENTE && (c.get('grant_type') === 'authorization_code'
          ? c.get('code') === 'codigo' && c.get('redirect_uri') === ms.vuelta && createHash('sha256').update(c.get('code_verifier')!).digest('base64url') === ms.reto
          : c.get('refresh_token') === ms.vale)
        if (!bien) return json(400, { error: 'invalid_grant' })
        if (c.get('grant_type') === 'refresh_token') ms.renovaciones++
        const n = ms.entradas + ms.renovaciones
        s.control.oauth.accessToken = `acceso-${n}`
        ms.vale = `renovacion-${n}`
        json(200, { access_token: `acceso-${n}`, refresh_token: ms.vale, expires_in: o.duracion ?? 3600 })
      })
    })
    await new Promise<void>((r) => web.listen(0, '127.0.0.1', r))
    limpiar.push(() => web.close())
    const navegador = o.navegador ?? ((u: URL) => void fetch(`${ms.vuelta}/?code=codigo&state=${u.searchParams.get('state')}`))
    const op: OpcionesServicio = {
      microsoft: { base: `http://127.0.0.1:${(web.address() as AddressInfo).port}`, servidores: s.servidores },
      abrirNavegador: (t) => {
        const u = new URL(t)
        ms.entradas++
        ms.reto = u.searchParams.get('code_challenge')!
        ms.vuelta = u.searchParams.get('redirect_uri')!
        navegador(u)
      }
    }
    const f = formulario(s, { tipo: 'outlook', direccion: DIR, usuario: DIR, contrasena: '', idAplicacion: CLIENTE })
    return { s, ms, op, f, ...app(':memory:', op) }
  }

  it('entra desde el navegador, recibe, envía sin duplicar y no guarda nada legible', async () => {
    const { svc, f, a, s, ms } = await montar()
    expect(await svc.probarYGuardarCuenta(f)).toMatchObject({ guardada: true })
    await hasta(async () => (await ver(svc)).length === 1)
    const c = a.cuentas()[0]!
    expect(Buffer.from(c.secreto).toString()).not.toContain('renovacion')
    expect(boveda.descifrar(c.secreto)).toBe(ms.vale)
    expect(JSON.stringify(svc.cuentas())).not.toMatch(/acceso-|renovacion-/)
    expect(await svc.enviar(borrador(a, c.id))).toBeNull()
    await hasta(() => !a.copias(c.id).length)
    expect(s.carpeta('Enviados').messages).toHaveLength(1)
    // Cambiar el nombre no obliga a entrar otra vez.
    await svc.probarYGuardarCuenta({ ...f, id: c.id, nombre: 'Otro' })
    expect(ms.entradas).toBe(1)
  })
  it('renueva el permiso, guarda el nuevo y sigue tras reiniciar', async () => {
    const { svc, f, a, ms, op } = await montar()
    await svc.probarYGuardarCuenta(f)
    await hasta(() => svc.cuentas()[0]!.estado.tipo === 'al-dia')
    svc.cerrar()
    const dos = new ServicioImap(a, boveda, () => {}, { ...op, esperaReconexion: 30 })
    limpiar.push(() => dos.cerrar())
    dos.arrancar()
    await hasta(() => dos.cuentas()[0]!.estado.tipo === 'al-dia')
    expect(ms.renovaciones).toBe(1)
    expect(boveda.descifrar(a.cuentas()[0]!.secreto)).toBe(ms.vale)
  })
  it('pide un permiso nuevo si el servidor rechaza el actual antes de tiempo', async () => {
    const { svc, f, ms, s } = await montar()
    await svc.probarYGuardarCuenta(f)
    await hasta(() => svc.cuentas()[0]!.estado.tipo === 'al-dia')
    s.control.oauth.accessToken = 'ya-no-vale'
    svc.reconectar()
    await hasta(() => ms.renovaciones === 1 && svc.cuentas()[0]!.estado.tipo === 'al-dia')
  })
  it('distingue una sesión caducada de un fallo pasajero', async () => {
    const { svc, f, ms } = await montar({ duracion: 1 })
    await svc.probarYGuardarCuenta(f)
    await hasta(() => svc.cuentas()[0]!.estado.tipo === 'al-dia')
    ms.fallo = 503
    svc.reconectar()
    await hasta(() => svc.cuentas()[0]!.estado.tipo === 'sin-conexion')
    ms.fallo = null
    await hasta(() => svc.cuentas()[0]!.estado.tipo === 'al-dia')
    ms.vale = 'revocada'
    svc.reconectar()
    await hasta(() => svc.cuentas()[0]!.estado.tipo === 'error')
    expect(svc.cuentas()[0]!.estado).toMatchObject({ mensaje: expect.stringContaining('ha caducado') })
    // Al editarla se vuelve a entrar.
    expect((await svc.probarYGuardarCuenta({ ...f, id: svc.cuentas()[0]!.id })).guardada).toBe(true)
    expect(ms.entradas).toBe(2)
  })
  it('no acepta una respuesta ajena, y se puede cancelar', async () => {
    let ajena = 0
    const m = await montar({ navegador: () => void fetch(`${m.ms.vuelta}/?code=codigo&state=otro`).then((r) => (ajena = r.status)) })
    const p = m.svc.probarYGuardarCuenta(m.f)
    p.catch(() => {})
    await hasta(() => ajena === 404)
    m.svc.cancelarPrueba()
    await expect(p).rejects.toThrow('cancelado')
    expect(m.svc.cuentas()).toEqual([])
    await expect(fetch(m.ms.vuelta)).rejects.toThrow()
  })
  it('explica que no se ha dado permiso y que el envío está desactivado', async () => {
    const no = await montar({ navegador: (u) => void fetch(`${no.ms.vuelta}/?error=access_denied&state=${u.searchParams.get('state')}`) })
    await expect(no.svc.probarYGuardarCuenta(no.f)).rejects.toThrow('no ha dado permiso')
    const { svc, f, s } = await montar()
    s.control.smtpDesactivado = true
    expect(await svc.probarYGuardarCuenta(f)).toMatchObject({ guardada: false, imap: { ok: true }, smtp: { mensaje: expect.stringContaining('tiene desactivado el envío') } })
  })
})
