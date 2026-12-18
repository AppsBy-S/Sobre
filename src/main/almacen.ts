import { randomUUID } from 'node:crypto'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import type {
  AdjuntoBorrador, Borrador, CamposBorrador, Carpeta, ConsultaBusqueda, ConsultaLista, Direccion, Mensaje, ModoRedaccion, ResultadoBusqueda, ResumenMensaje,
  Servidores, TipoCuenta
} from '../compartido/tipos'
import type { Original } from '../compartido/responder'
import { esPeligroso, tipoReal } from './adjuntos'
import type { Autenticacion } from './correo/conexiones'
import type { MensajeInterpretado } from './interpretar'

const ESQUEMA = `
CREATE TABLE IF NOT EXISTS mensajes (
  id INTEGER PRIMARY KEY,
  cuenta TEXT NOT NULL,
  carpeta TEXT NOT NULL,
  uid INTEGER,
  message_id TEXT,
  in_reply_to TEXT,
  referencias TEXT NOT NULL,
  fecha INTEGER NOT NULL,
  de TEXT NOT NULL,
  para TEXT NOT NULL,
  cc TEXT NOT NULL,
  responder_a TEXT NOT NULL,
  asunto TEXT NOT NULL,
  extracto TEXT NOT NULL,
  texto TEXT NOT NULL,
  html TEXT,
  leido INTEGER NOT NULL,
  -- Leído aquí, pero el servidor todavía no lo sabe.
  leido_pendiente INTEGER NOT NULL DEFAULT 0,
  descargado INTEGER NOT NULL,
  tamano INTEGER NOT NULL DEFAULT 0,
  adjuntos_previstos INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS mensajes_uid ON mensajes (cuenta, carpeta, uid) WHERE uid IS NOT NULL;
CREATE TABLE IF NOT EXISTS cuentas (
  id TEXT PRIMARY KEY,
  orden INTEGER NOT NULL,
  tipo TEXT NOT NULL,
  nombre TEXT NOT NULL,
  direccion TEXT NOT NULL,
  servidores TEXT NOT NULL,
  autenticacion TEXT NOT NULL,
  secreto BLOB NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS carpetas (
  cuenta TEXT NOT NULL,
  carpeta TEXT NOT NULL,
  ruta TEXT NOT NULL,
  validez TEXT NOT NULL,
  uid_min INTEGER NOT NULL,
  uid_max INTEGER NOT NULL,
  limite INTEGER NOT NULL,
  completa INTEGER NOT NULL,
  PRIMARY KEY (cuenta, carpeta)
) STRICT;
CREATE TABLE IF NOT EXISTS copias (
  id INTEGER PRIMARY KEY,
  cuenta TEXT NOT NULL,
  message_id TEXT NOT NULL,
  fecha INTEGER NOT NULL,
  crudo BLOB NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS mensajes_orden ON mensajes (carpeta, fecha DESC, id DESC);
CREATE INDEX IF NOT EXISTS mensajes_cuenta ON mensajes (cuenta, carpeta, fecha DESC, id DESC);
CREATE TABLE IF NOT EXISTS adjuntos (
  mensaje INTEGER NOT NULL REFERENCES mensajes(id) ON DELETE CASCADE,
  indice INTEGER NOT NULL,
  nombre TEXT NOT NULL,
  tipo TEXT NOT NULL,
  cid TEXT,
  en_linea INTEGER NOT NULL,
  tamano INTEGER NOT NULL,
  contenido BLOB NOT NULL,
  PRIMARY KEY (mensaje, indice)
) STRICT;
CREATE TABLE IF NOT EXISTS borradores (
  id INTEGER PRIMARY KEY,
  cuenta TEXT NOT NULL,
  modo TEXT NOT NULL,
  origen INTEGER,
  in_reply_to TEXT,
  referencias TEXT NOT NULL,
  para TEXT NOT NULL,
  cc TEXT NOT NULL,
  cco TEXT NOT NULL,
  asunto TEXT NOT NULL,
  texto TEXT NOT NULL,
  error TEXT,
  actualizado INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS adjuntos_borrador (
  id INTEGER PRIMARY KEY,
  borrador INTEGER NOT NULL REFERENCES borradores(id) ON DELETE CASCADE,
  nombre TEXT NOT NULL,
  tamano INTEGER NOT NULL,
  contenido BLOB NOT NULL
) STRICT;
`

const VERSION = 2
const MAX_RESULTADOS = 200

/** Sin mayúsculas ni acentos, para que «camion» encuentre «Camión». */
export const aplanar = (t: string) => t.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase()

const personas = (l: Direccion[]) => l.map((d) => `${d.nombre} ${d.direccion}`).join(' ')
const buscable = (m: Pick<MensajeInterpretado, 'asunto' | 'de' | 'para' | 'cc' | 'texto'> & { adjuntos: { nombre: string }[] }) =>
  aplanar([m.asunto, personas([m.de, ...m.para, ...m.cc]), m.adjuntos.map((a) => a.nombre).join(' '), m.texto.slice(0, 300_000)].join('\n'))

type Fila = Record<string, any>

const RESUMEN = `m.id, m.cuenta, m.carpeta, m.fecha, m.de, m.para, m.asunto, m.extracto, m.leido,
  m.descargado,
  ((m.descargado = 0 AND m.adjuntos_previstos = 1)
    OR EXISTS (SELECT 1 FROM adjuntos a WHERE a.mensaje = m.id AND a.en_linea = 0)) AS con_adjuntos`

const aResumen = (f: Fila): ResumenMensaje => ({
  id: f.id,
  cuentaId: f.cuenta,
  carpeta: f.carpeta,
  fecha: f.fecha,
  de: JSON.parse(f.de),
  para: JSON.parse(f.para),
  asunto: f.asunto,
  extracto: f.extracto,
  leido: f.leido === 1,
  descargado: f.descargado === 1,
  conAdjuntos: f.con_adjuntos === 1
})

export interface BorradorCompleto extends Borrador {
  inReplyTo: string | null
  referencias: string[]
  /** Parte izquierda del Message-ID. Es fija, para que un reintento sea el mismo mensaje. */
  messageId: string
  /** Original saneado que se reenvía debajo del texto, y su versión en texto plano. */
  html: string | null
  cita: string | null
}

export interface CuentaGuardada {
  id: string
  tipo: TipoCuenta
  nombre: string
  direccion: string
  servidores: Servidores
  autenticacion: Autenticacion
  /** Cifrado por el sistema. Nunca sale del proceso principal. */
  secreto: Uint8Array
}

export interface EstadoCarpeta {
  ruta: string
  validez: string
  uidMin: number
  uidMax: number
  limite: number
  completa: boolean
}

export interface DatosBorrador extends Omit<CamposBorrador, 'id'> {
  modo: ModoRedaccion
  origenId: number | null
  inReplyTo: string | null
  referencias: string[]
  html?: string | null
  cita?: string | null
}

export class Almacen {
  private db: DatabaseSync

  constructor(ruta: string) {
    this.db = new DatabaseSync(ruta)
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON;')
    const version = this.una('PRAGMA user_version')!.user_version as number
    if (version < VERSION) {
      // Los mensajes son una copia del servidor y se vuelven a bajar. Los borradores se conservan.
      this.db.exec('DROP TABLE IF EXISTS adjuntos; DROP TABLE IF EXISTS mensajes;')
    }
    this.db.exec(ESQUEMA)
    if (this.columna('borradores', 'message_id', "TEXT NOT NULL DEFAULT ''")) {
      for (const b of this.todas('SELECT id FROM borradores')) this.hacer('UPDATE borradores SET message_id = ? WHERE id = ?', randomUUID(), b.id)
    }
    this.columna('borradores', 'html', 'TEXT')
    this.columna('borradores', 'cita', 'TEXT')
    this.columna('adjuntos_borrador', 'cid', 'TEXT')
    this.columna('adjuntos_borrador', 'tipo', 'TEXT')
    if (this.columna('mensajes', 'buscable', "TEXT NOT NULL DEFAULT ''")) this.transaccion(() => this.rehacerBuscable())
    this.db.exec(`PRAGMA user_version = ${VERSION}`)
  }

  /** Añade una columna a una base de datos de una versión anterior. Devuelve si hacía falta. */
  private columna(tabla: string, nombre: string, tipo: string): boolean {
    if (this.todas(`PRAGMA table_info(${tabla})`).some((c) => c.name === nombre)) return false
    this.db.exec(`ALTER TABLE ${tabla} ADD COLUMN ${nombre} ${tipo}`)
    return true
  }

  private rehacerBuscable() {
    for (const { id } of this.todas('SELECT id FROM mensajes')) {
      const f = this.una('SELECT asunto, de, para, cc, texto FROM mensajes WHERE id = ?', id)!
      this.hacer('UPDATE mensajes SET buscable = ? WHERE id = ?', buscable({
        asunto: f.asunto, de: JSON.parse(f.de), para: JSON.parse(f.para), cc: JSON.parse(f.cc), texto: f.texto,
        adjuntos: this.todas('SELECT nombre FROM adjuntos WHERE mensaje = ? AND en_linea = 0', id) as { nombre: string }[]
      }), id)
    }
  }

  private todas(sql: string, ...v: SQLInputValue[]): Fila[] {
    return this.db.prepare(sql).all(...v)
  }
  private una(sql: string, ...v: SQLInputValue[]): Fila | undefined {
    return this.db.prepare(sql).get(...v)
  }
  private hacer(sql: string, ...v: SQLInputValue[]) {
    return this.db.prepare(sql).run(...v)
  }

  transaccion<T>(fn: () => T): T {
    this.db.exec('BEGIN')
    try {
      const r = fn()
      this.db.exec('COMMIT')
      return r
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }

  cerrar() {
    this.db.close()
  }

  vaciarMensajes() {
    this.hacer('DELETE FROM mensajes')
  }

  // ---- Mensajes

  insertar(
    cuentaId: string,
    carpeta: Carpeta,
    m: MensajeInterpretado,
    op: { leido: boolean; descargado?: boolean; uid?: number; tamano?: number; adjuntosPrevistos?: boolean }
  ): number {
    const id = Number(
      this.hacer(
        `INSERT INTO mensajes (cuenta, carpeta, uid, message_id, in_reply_to, referencias, fecha, de, para, cc,
          responder_a, asunto, extracto, texto, html, leido, descargado, tamano,
          adjuntos_previstos, buscable) VALUES (${Array(20).fill('?').join(',')})`,
        cuentaId, carpeta, op.uid ?? null, m.messageId, m.inReplyTo, JSON.stringify(m.referencias), m.fecha,
        JSON.stringify(m.de), JSON.stringify(m.para), JSON.stringify(m.cc), JSON.stringify(m.responderA),
        m.asunto, m.extracto, m.texto, m.html, op.leido ? 1 : 0, op.descargado === false ? 0 : 1,
        op.tamano ?? 0, op.adjuntosPrevistos ? 1 : 0, buscable(m)
      ).lastInsertRowid
    )
    this.insertarAdjuntos(id, m)
    return id
  }

  private insertarAdjuntos(id: number, m: MensajeInterpretado) {
    m.adjuntos.forEach((a, i) =>
      this.hacer(
        'INSERT INTO adjuntos VALUES (?,?,?,?,?,?,?,?)',
        id, i, a.nombre, a.tipo, a.cid, a.enLinea ? 1 : 0, a.contenido.length, a.contenido
      )
    )
  }

  /** Añade el contenido a un mensaje del que solo se tenía la cabecera. */
  completar(id: number, m: MensajeInterpretado) {
    this.transaccion(() => {
      const r = this.hacer(
        `UPDATE mensajes SET message_id=?, in_reply_to=?, referencias=?, de=?, para=?, cc=?, responder_a=?,
          asunto=?, extracto=?, texto=?, html=?, buscable=?, descargado=1 WHERE id=? AND descargado=0`,
        m.messageId, m.inReplyTo, JSON.stringify(m.referencias), JSON.stringify(m.de), JSON.stringify(m.para),
        JSON.stringify(m.cc), JSON.stringify(m.responderA), m.asunto, m.extracto, m.texto, m.html, buscable(m), id
      )
      if (r.changes) this.insertarAdjuntos(id, m)
    })
  }

  listar(c: ConsultaLista, antiguedad = 0): ResumenMensaje[] {
    const filtros = ['m.carpeta = ?', 'm.fecha >= ?']
    const v: SQLInputValue[] = [c.carpeta, antiguedad]
    if (c.cuentaId) {
      filtros.push('m.cuenta = ?')
      v.push(c.cuentaId)
    }
    if (c.desde) {
      filtros.push('(m.fecha, m.id) < (?, ?)')
      v.push(c.desde.fecha, c.desde.id)
    }
    return this.todas(
      `SELECT ${RESUMEN} FROM mensajes m WHERE ${filtros.join(' AND ')} ORDER BY m.fecha DESC, m.id DESC LIMIT ?`,
      ...v, c.limite
    ).map(aResumen)
  }

  buscar(c: ConsultaBusqueda & { ids: number[] }): ResultadoBusqueda {
    const palabras = aplanar(c.texto).split(/[\s"]+/).filter(Boolean)
    if (!palabras.length) return { mensajes: [], cortada: false }
    const filas = this.todas(
      `SELECT ${RESUMEN} FROM mensajes m WHERE m.carpeta = ? AND (? IS NULL OR m.cuenta = ?)
        AND ((${palabras.map(() => 'instr(m.buscable, ?) > 0').join(' AND ')}) OR m.id IN (SELECT value FROM json_each(?)))
       ORDER BY m.fecha DESC, m.id DESC LIMIT ?`,
      c.carpeta, c.cuentaId, c.cuentaId, ...palabras, JSON.stringify(c.ids), MAX_RESULTADOS + 1
    ).map(aResumen)
    return { mensajes: filas.slice(0, MAX_RESULTADOS), cortada: filas.length > MAX_RESULTADOS }
  }

  /** No cuenta lo más antiguo que haya traído una búsqueda. */
  sinLeer(cuentaId: string): number {
    return this.una(
      `SELECT count(*) n FROM mensajes WHERE cuenta = ?1 AND carpeta = 'recibidos' AND leido = 0 AND (uid IS NULL OR uid >=
        coalesce((SELECT uid_min FROM carpetas WHERE cuenta = ?1 AND carpeta = 'recibidos'), 0))`, cuentaId
    )!.n
  }

  mensaje(id: number): Omit<Mensaje, 'imagenesRemotas'> | null {
    const f = this.una(`SELECT ${RESUMEN}, m.cc, m.responder_a, m.html IS NULL AND trim(m.texto) = '' AS vacio
      FROM mensajes m WHERE m.id = ?`, id)
    if (!f) return null
    return {
      ...aResumen(f),
      cc: JSON.parse(f.cc),
      responderA: JSON.parse(f.responder_a),
      vacio: f.vacio === 1,
      adjuntos: this.todas(
        'SELECT indice, nombre, tipo, tamano, substr(contenido, 1, 16) AS inicio FROM adjuntos WHERE mensaje = ? AND en_linea = 0 ORDER BY indice',
        id
      ).map((a) => ({
        indice: a.indice,
        nombre: a.nombre,
        tipo: a.tipo,
        tamano: a.tamano,
        previsualizacion: tipoReal(a.inicio)?.previsualizacion ?? null,
        peligroso: esPeligroso(a.nombre)
      }))
    }
  }

  cuerpo(id: number): { texto: string; html: string | null; cids: Map<string, number> } | null {
    const f = this.una('SELECT texto, html FROM mensajes WHERE id = ?', id)
    if (!f) return null
    const cids = new Map<string, number>()
    for (const a of this.todas('SELECT indice, cid FROM adjuntos WHERE mensaje = ? AND cid IS NOT NULL', id)) {
      cids.set(a.cid, a.indice)
    }
    return { texto: f.texto, html: f.html, cids }
  }

  original(id: number): Original | null {
    const f = this.una('SELECT * FROM mensajes WHERE id = ?', id)
    return f
      ? {
          messageId: f.message_id,
          inReplyTo: f.in_reply_to,
          referencias: JSON.parse(f.referencias),
          de: JSON.parse(f.de) as Direccion,
          para: JSON.parse(f.para),
          cc: JSON.parse(f.cc),
          responderA: JSON.parse(f.responder_a),
          asunto: f.asunto,
          fecha: f.fecha,
          texto: f.texto
        }
      : null
  }

  adjunto(id: number, indice: number): { nombre: string; contenido: Uint8Array } | null {
    const f = this.una('SELECT nombre, contenido FROM adjuntos WHERE mensaje = ? AND indice = ?', id, indice)
    return f ? { nombre: f.nombre, contenido: f.contenido } : null
  }

  marcarLeido(id: number): boolean {
    return this.hacer('UPDATE mensajes SET leido = 1, leido_pendiente = 1 WHERE id = ? AND leido = 0', id).changes > 0
  }

  /** Aplica lo que dice el servidor, salvo que haya un cambio local por enviar. */
  ponerLeido(id: number, leido: boolean) {
    this.hacer('UPDATE mensajes SET leido = ? WHERE id = ? AND leido_pendiente = 0', leido ? 1 : 0, id)
  }

  leidosPendientes(cuentaId: string, carpeta: Carpeta): number[] {
    return this.todas(
      'SELECT uid FROM mensajes WHERE cuenta = ? AND carpeta = ? AND leido_pendiente = 1 AND uid IS NOT NULL', cuentaId, carpeta
    ).map((f) => f.uid)
  }

  leidosEnviados(cuentaId: string, carpeta: Carpeta, uids: number[]) {
    for (const uid of uids)
      this.hacer('UPDATE mensajes SET leido_pendiente = 0 WHERE cuenta = ? AND carpeta = ? AND uid = ?', cuentaId, carpeta, uid)
  }

  enServidor(id: number): { cuentaId: string; carpeta: Carpeta; uid: number; descargado: boolean } | null {
    const f = this.una('SELECT cuenta, carpeta, uid, descargado FROM mensajes WHERE id = ?', id)
    return f ? { cuentaId: f.cuenta, carpeta: f.carpeta, uid: f.uid, descargado: f.descargado === 1 } : null
  }

  uids(cuentaId: string, carpeta: Carpeta): Map<number, { id: number; leido: boolean }> {
    return new Map(
      this.todas('SELECT id, uid, leido FROM mensajes WHERE cuenta = ? AND carpeta = ? AND uid IS NOT NULL', cuentaId, carpeta)
        .map((f) => [f.uid, { id: f.id, leido: f.leido === 1 }])
    )
  }

  idsDe(cuentaId: string, carpeta: Carpeta, uids: number[]): number[] {
    return this.todas(
      'SELECT id FROM mensajes WHERE cuenta = ? AND carpeta = ? AND uid IN (SELECT value FROM json_each(?)) ORDER BY uid', cuentaId, carpeta, JSON.stringify(uids)
    ).map((f) => f.id)
  }

  porDescargar(cuentaId: string, maximo: number): number[] {
    return this.todas(
      `SELECT id FROM mensajes WHERE cuenta = ? AND descargado = 0 AND tamano <= ? ORDER BY carpeta IN ('spam', 'papelera'), fecha DESC LIMIT 200`, cuentaId, maximo
    ).map((f) => f.id)
  }

  // ---- Carpetas del servidor

  carpeta(cuentaId: string, carpeta: Carpeta): EstadoCarpeta | null {
    const f = this.una('SELECT * FROM carpetas WHERE cuenta = ? AND carpeta = ?', cuentaId, carpeta)
    return f
      ? { ruta: f.ruta, validez: f.validez, uidMin: f.uid_min, uidMax: f.uid_max, limite: f.limite, completa: f.completa === 1 }
      : null
  }

  guardarCarpeta(cuentaId: string, carpeta: Carpeta, e: EstadoCarpeta) {
    this.hacer(
      'INSERT OR REPLACE INTO carpetas (cuenta, carpeta, ruta, validez, uid_min, uid_max, limite, completa) VALUES (?,?,?,?,?,?,?,?)',
      cuentaId, carpeta, e.ruta, e.validez, e.uidMin, e.uidMax, e.limite, e.completa ? 1 : 0
    )
  }

  vaciarCarpeta(cuentaId: string, carpeta: Carpeta) {
    this.hacer('DELETE FROM mensajes WHERE cuenta = ? AND carpeta = ?', cuentaId, carpeta)
    this.hacer('DELETE FROM carpetas WHERE cuenta = ? AND carpeta = ?', cuentaId, carpeta)
  }

  // ---- Cuentas

  cuentas(): CuentaGuardada[] {
    return this.todas('SELECT * FROM cuentas ORDER BY orden').map((f) => ({
      id: f.id, tipo: f.tipo, nombre: f.nombre, direccion: f.direccion,
      servidores: JSON.parse(f.servidores), autenticacion: JSON.parse(f.autenticacion), secreto: f.secreto
    }))
  }

  guardarCuenta(c: CuentaGuardada) {
    this.hacer(
      `INSERT INTO cuentas (id, orden, tipo, nombre, direccion, servidores, autenticacion, secreto)
       VALUES (?, (SELECT coalesce(max(orden), 0) + 1 FROM cuentas), ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET tipo=excluded.tipo, nombre=excluded.nombre, direccion=excluded.direccion,
         servidores=excluded.servidores, autenticacion=excluded.autenticacion, secreto=excluded.secreto`,
      c.id, c.tipo, c.nombre, c.direccion, JSON.stringify(c.servidores), JSON.stringify(c.autenticacion), c.secreto
    )
  }

  guardarSecreto(id: string, secreto: Uint8Array) {
    this.hacer('UPDATE cuentas SET secreto = ? WHERE id = ?', secreto, id)
  }

  eliminarCuenta(id: string) {
    this.transaccion(() => {
      this.eliminarDeCuenta(id)
      this.hacer('DELETE FROM cuentas WHERE id = ?', id)
    })
  }

  // ---- Copias por guardar en Enviados

  guardarCopia(cuentaId: string, messageId: string, fecha: number, crudo: Uint8Array) {
    this.hacer('INSERT INTO copias (cuenta, message_id, fecha, crudo) VALUES (?,?,?,?)', cuentaId, messageId, fecha, crudo)
  }

  copias(cuentaId: string): { id: number; messageId: string; fecha: number; crudo: Uint8Array }[] {
    return this.todas('SELECT * FROM copias WHERE cuenta = ? ORDER BY id', cuentaId)
      .map((f) => ({ id: f.id, messageId: f.message_id, fecha: f.fecha, crudo: f.crudo }))
  }

  quitarCopia(id: number) {
    this.hacer('DELETE FROM copias WHERE id = ?', id)
  }

  marcarDescargado(id: number) {
    this.hacer('UPDATE mensajes SET descargado = 1 WHERE id = ?', id)
  }

  /** Solo para la demo: con correo real, el cambio llega del servidor. */
  cambiarCarpeta(id: number, carpeta: Carpeta) {
    this.hacer('UPDATE mensajes SET carpeta = ? WHERE id = ?', carpeta, id)
  }

  eliminar(id: number) {
    this.hacer('DELETE FROM mensajes WHERE id = ?', id)
  }

  eliminarDeCuenta(cuentaId: string) {
    for (const t of ['mensajes', 'carpetas', 'copias']) this.hacer(`DELETE FROM ${t} WHERE cuenta = ?`, cuentaId)
  }

  // ---- Borradores

  private aBorrador(f: Fila): BorradorCompleto {
    return {
      id: f.id,
      cuentaId: f.cuenta,
      modo: f.modo,
      origenId: f.origen,
      inReplyTo: f.in_reply_to,
      referencias: JSON.parse(f.referencias),
      messageId: f.message_id,
      para: f.para,
      cc: f.cc,
      cco: f.cco,
      asunto: f.asunto,
      texto: f.texto,
      error: f.error,
      html: f.html,
      cita: f.cita,
      conDiseno: f.html !== null,
      actualizado: f.actualizado,
      adjuntos: this.todas('SELECT id, nombre, tamano FROM adjuntos_borrador WHERE borrador = ? AND cid IS NULL ORDER BY id', f.id) as unknown as AdjuntoBorrador[]
    }
  }

  borradores(): BorradorCompleto[] {
    return this.todas('SELECT * FROM borradores ORDER BY actualizado DESC').map((f) => this.aBorrador(f))
  }

  borrador(id: number): BorradorCompleto | null {
    const f = this.una('SELECT * FROM borradores WHERE id = ?', id)
    return f ? this.aBorrador(f) : null
  }

  crearBorrador(d: DatosBorrador): number {
    return Number(
      this.hacer(
        `INSERT INTO borradores (cuenta, modo, origen, in_reply_to, referencias, para, cc, cco, asunto, texto, actualizado, message_id, html, cita)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        d.cuentaId, d.modo, d.origenId, d.inReplyTo, JSON.stringify(d.referencias), d.para, d.cc, d.cco, d.asunto, d.texto, Date.now(), randomUUID(),
        d.html ?? null, d.cita ?? null
      ).lastInsertRowid
    )
  }

  guardarBorrador(c: CamposBorrador) {
    this.hacer(
      'UPDATE borradores SET cuenta=?, para=?, cc=?, cco=?, asunto=?, texto=?, actualizado=? WHERE id=?',
      c.cuentaId, c.para, c.cc, c.cco, c.asunto, c.texto, Date.now(), c.id
    )
  }

  errorBorrador(id: number, error: string | null) {
    this.hacer('UPDATE borradores SET error = ? WHERE id = ?', error, id)
  }

  descartarBorrador(id: number) {
    this.hacer('DELETE FROM borradores WHERE id = ?', id)
  }

  citarComoTexto(id: number) {
    this.transaccion(() => {
      this.hacer("UPDATE borradores SET texto = rtrim(texto, char(10)) || char(10) || char(10) || coalesce(cita, ''), html = NULL, cita = NULL WHERE id = ? AND html IS NOT NULL", id)
      this.hacer('DELETE FROM adjuntos_borrador WHERE borrador = ? AND cid IS NOT NULL', id)
    })
  }

  incrustada(borradorId: number, id: number): Uint8Array | null {
    return this.una('SELECT contenido FROM adjuntos_borrador WHERE borrador = ? AND id = ?', borradorId, id)?.contenido ?? null
  }

  /** Con `cid`, es una imagen que forma parte del diseño reenviado y no se enseña como adjunto. */
  adjuntar(borradorId: number, nombre: string, contenido: Uint8Array, cid: string | null = null, tipo: string | null = null) {
    this.hacer(
      'INSERT INTO adjuntos_borrador (borrador, nombre, tamano, contenido, cid, tipo) VALUES (?,?,?,?,?,?)',
      borradorId, nombre, contenido.length, contenido, cid, tipo
    )
  }

  quitarAdjunto(borradorId: number, id: number) {
    this.hacer('DELETE FROM adjuntos_borrador WHERE id = ? AND borrador = ?', id, borradorId)
  }

  contenidoAdjuntos(borradorId: number): { id: number; nombre: string; contenido: Uint8Array; cid: string | null; tipo: string | null }[] {
    return this.todas('SELECT id, nombre, contenido, cid, tipo FROM adjuntos_borrador WHERE borrador = ? ORDER BY id', borradorId) as any
  }
}
