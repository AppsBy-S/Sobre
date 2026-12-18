// Tipos que comparten el proceso principal y la interfaz.
// Aquí no viaja nunca una contraseña guardada: solo las que se acaban de escribir.

export type Seguridad = 'tls' | 'starttls'

export interface Servidor {
  host: string
  puerto: number
  seguridad: Seguridad
}

export interface Servidores {
  imap: Servidor
  smtp: Servidor
}

export type TipoCuenta = 'gmail' | 'outlook' | 'proton' | 'dominio'
export type Carpeta = 'recibidos' | 'enviados' | 'spam' | 'papelera'

export type EstadoCuenta =
  | { tipo: 'al-dia' }
  | { tipo: 'sincronizando' }
  | { tipo: 'sin-conexion'; mensaje?: string }
  | { tipo: 'error'; mensaje: string }

export interface Cuenta {
  id: string
  tipo: TipoCuenta
  /** Nombre que ven los destinatarios. Puede estar vacío. */
  nombre: string
  direccion: string
  usuario: string
  servidores: Servidores
  /** Solo en Outlook: aplicación registrada en Microsoft con la que se entra. */
  idAplicacion: string
  estado: EstadoCuenta
  sinLeer: number
}

export interface FormularioCuenta {
  /** Presente al editar. */
  id?: string
  tipo: TipoCuenta
  nombre: string
  direccion: string
  usuario: string
  /** Vacía al editar significa «conservar la guardada». */
  contrasena: string
  servidores: Servidores
  idAplicacion: string
}

export interface ResultadoPrueba {
  imap: { ok: boolean; mensaje: string }
  smtp: { ok: boolean; mensaje: string }
  /** La cuenta solo se guarda si ambas pruebas salen bien. */
  guardada: boolean
}

export interface Direccion {
  nombre: string
  direccion: string
}

export interface ResumenMensaje {
  id: number
  cuentaId: string
  carpeta: Carpeta
  fecha: number
  de: Direccion
  para: Direccion[]
  asunto: string
  extracto: string
  leido: boolean
  /** Falso si solo está la cabecera y aún no se ha bajado el contenido. */
  descargado: boolean
  conAdjuntos: boolean
}

export type Previsualizacion = 'imagen' | 'pdf' | null

export interface Adjunto {
  indice: number
  nombre: string
  tipo: string
  tamano: number
  previsualizacion: Previsualizacion
  peligroso: boolean
}

export interface Mensaje extends ResumenMensaje {
  cc: Direccion[]
  responderA: Direccion[]
  vacio: boolean
  imagenesRemotas: boolean
  adjuntos: Adjunto[]
}

export interface Cursor {
  fecha: number
  id: number
}

export interface ConsultaLista {
  cuentaId: string | null
  carpeta: Carpeta
  desde: Cursor | null
  limite: number
}

export interface PaginaMensajes {
  mensajes: ResumenMensaje[]
  hayMas: boolean
  /** Hay más en el servidor, pero ahora no se puede llegar a él. */
  faltaConexion: boolean
  /** Primera descarga en curso: una lista vacía todavía no significa nada. */
  sincronizando: boolean
}

export interface ConsultaBusqueda {
  cuentaId: string | null
  carpeta: Carpeta
  texto: string
}

export interface ResultadoBusqueda {
  mensajes: ResumenMensaje[]
  /** Hay más coincidencias de las que se enseñan. */
  cortada: boolean
}

export interface HallazgosServidor {
  /** Mensajes que el servidor da por buenos, aunque aquí solo esté su cabecera. */
  ids: number[]
  /** Alguna cuenta no ha podido buscar en su servidor. */
  incompleta: boolean
}

export type ModoRedaccion = 'nuevo' | 'responder' | 'responder-todos' | 'reenviar'

export interface AdjuntoBorrador {
  id: number
  nombre: string
  tamano: number
}

export interface CamposBorrador {
  id: number
  cuentaId: string
  para: string
  cc: string
  cco: string
  asunto: string
  texto: string
}

export interface Borrador extends CamposBorrador {
  modo: ModoRedaccion
  origenId: number | null
  adjuntos: AdjuntoBorrador[]
  /** Reenvía el original con su diseño, debajo del texto. */
  conDiseno: boolean
  actualizado: number
  /** Motivo del último envío fallido. */
  error: string | null
}

export interface NuevoBorrador {
  modo: ModoRedaccion
  origenId?: number
  cuentaId?: string
  para?: string
  asunto?: string
  texto?: string
}

export type Simulacion =
  | 'sin-conexion'
  | 'error-cuenta'
  | 'bandeja-vacia'
  | 'fallo-envio'
  | 'fallo-prueba'

export interface EstadoApp {
  demo: boolean
  conectado: boolean
  simulaciones: Simulacion[]
  cuentas: Cuenta[]
  borradores: Borrador[]
}

export type Evento =
  | { tipo: 'estado' }
  | { tipo: 'mensajes' }
  | { tipo: 'enlace'; url: string }
  | { tipo: 'mailto'; para: string; asunto: string; texto: string }
  | { tipo: 'tecla'; tecla: string }
  /** Se ha pulsado un aviso. Sin id, lleva a Recibidos. */
  | { tipo: 'abrir'; id: number | null }

export interface ApiSobre {
  estado(): Promise<EstadoApp>
  listar(consulta: ConsultaLista): Promise<PaginaMensajes>
  /** Busca en lo descargado. `ids` añade lo que haya encontrado el servidor. */
  buscar(consulta: ConsultaBusqueda & { ids: number[] }): Promise<ResultadoBusqueda>
  buscarEnServidor(consulta: ConsultaBusqueda): Promise<HallazgosServidor>
  abrir(id: number): Promise<Mensaje>
  descargar(id: number): Promise<Mensaje>
  marcarLeido(id: number): Promise<void>
  eliminar(id: number): Promise<void>
  /** Saca un correo de Spam o de la Papelera. */
  moverARecibidos(id: number): Promise<void>
  guardarAdjunto(id: number, indice: number): Promise<boolean>
  leerPdf(id: number, indice: number): Promise<Uint8Array>
  crearBorrador(datos: NuevoBorrador): Promise<Borrador>
  guardarBorrador(campos: CamposBorrador): Promise<void>
  descartarBorrador(id: number): Promise<void>
  elegirAdjuntos(id: number): Promise<Borrador>
  soltarAdjuntos(id: number, archivos: File[]): Promise<Borrador>
  quitarAdjunto(id: number, adjuntoId: number): Promise<Borrador>
  /** Cambia el original con diseño por su texto, para poder editarlo. */
  citarComoTexto(id: number): Promise<Borrador>
  /** Devuelve un aviso si el mensaje ha salido pero algún destinatario fue rechazado. */
  enviar(id: number): Promise<string | null>
  detectarServidores(direccion: string): Promise<Servidores | null>
  probarYGuardarCuenta(formulario: FormularioCuenta): Promise<ResultadoPrueba>
  /** Deja sin efecto la cuenta que se está probando, también si espera al navegador. */
  cancelarPrueba(): Promise<void>
  eliminarCuenta(id: string): Promise<void>
  /** Reinicia la app dentro o fuera del modo demo. */
  cambiarModo(demo: boolean): Promise<void>
  simular(que: Simulacion, activa: boolean): Promise<void>
  simularCorreoNuevo(): Promise<void>
  alOcurrir(escucha: (evento: Evento) => void): () => void
}
