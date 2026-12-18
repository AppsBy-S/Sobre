import type {
  Carpeta, ConsultaBusqueda, ConsultaLista, Cuenta, FormularioCuenta, HallazgosServidor, PaginaMensajes, ResultadoPrueba, Servidores, Simulacion
} from '../compartido/tipos'
import type { BorradorCompleto } from './almacen'

/** Error cuyo texto se puede enseñar tal cual a la persona. */
export class ErrorVisible extends Error {}

/**
 * Todo lo que depende del servidor de correo. La interfaz y el IPC solo conocen este contrato;
 * ahora lo cumple el modo demo y después lo cumplirá el servicio IMAP/SMTP.
 */
export interface ServicioCorreo {
  readonly demo: boolean
  readonly conectado: boolean
  cuentas(): Cuenta[]
  listar(consulta: ConsultaLista): Promise<PaginaMensajes>
  /** Busca en el servidor y deja aquí la cabecera de lo que encuentre. */
  buscarEnServidor(consulta: ConsultaBusqueda): Promise<HallazgosServidor>
  descargar(id: number): Promise<void>
  marcarLeido(id: number): Promise<void>
  mover(id: number, destino: 'papelera' | 'recibidos'): Promise<void>
  enviar(borrador: BorradorCompleto): Promise<string | null>
  detectarServidores(direccion: string): Promise<Servidores | null>
  probarYGuardarCuenta(formulario: FormularioCuenta): Promise<ResultadoPrueba>
  cancelarPrueba(): void
  eliminarCuenta(id: string): Promise<void>
  /** Solo en el modo demo. */
  simulador?: {
    activas(): Simulacion[]
    simular(que: Simulacion, activa: boolean): void
    correoNuevo(): Promise<void>
  }
}

export type Avisar = (que: 'estado' | 'mensajes') => void
export type { Carpeta }
