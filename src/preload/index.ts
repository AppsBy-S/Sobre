import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { ApiSobre, Evento } from '../compartido/tipos'

async function llamar(canal: string, ...args: unknown[]): Promise<any> {
  const r = await ipcRenderer.invoke(`sobre:${canal}`, ...args)
  if (r.error) throw new Error(r.error)
  return r.valor
}

const api: ApiSobre = {
  estado: () => llamar('estado'),
  listar: (c) => llamar('listar', c),
  abrir: (id) => llamar('abrir', id),
  descargar: (id) => llamar('descargar', id),
  marcarLeido: (id) => llamar('marcarLeido', id),
  buscar: (c) => llamar('buscar', c),
  buscarEnServidor: (c) => llamar('buscarEnServidor', c),
  citarComoTexto: (id) => llamar('citarComoTexto', id),
  eliminar: (id) => llamar('eliminar', id),
  moverARecibidos: (id) => llamar('moverARecibidos', id),
  guardarAdjunto: (id, i) => llamar('guardarAdjunto', id, i),
  leerPdf: (id, i) => llamar('leerPdf', id, i),
  crearBorrador: (d) => llamar('crearBorrador', d),
  guardarBorrador: (c) => llamar('guardarBorrador', c),
  descartarBorrador: (id) => llamar('descartarBorrador', id),
  elegirAdjuntos: (id) => llamar('elegirAdjuntos', id),
  // Solo se aceptan archivos que la persona ha soltado: la interfaz no puede inventar rutas.
  soltarAdjuntos: (id, archivos) =>
    llamar('soltarAdjuntos', id, archivos.map((a) => webUtils.getPathForFile(a)).filter(Boolean)),
  quitarAdjunto: (id, a) => llamar('quitarAdjunto', id, a),
  enviar: (id) => llamar('enviar', id),
  detectarServidores: (d) => llamar('detectarServidores', d),
  probarYGuardarCuenta: (f) => llamar('probarYGuardarCuenta', f),
  cancelarPrueba: () => llamar('cancelarPrueba'),
  eliminarCuenta: (id) => llamar('eliminarCuenta', id),
  cambiarModo: (d) => llamar('cambiarModo', d),
  simular: (q, a) => llamar('simular', q, a),
  simularCorreoNuevo: () => llamar('simularCorreoNuevo'),
  alOcurrir: (escucha) => {
    const f = (_: unknown, e: Evento) => escucha(e)
    ipcRenderer.on('sobre:evento', f)
    return () => ipcRenderer.removeListener('sobre:evento', f)
  }
}

contextBridge.exposeInMainWorld('sobre', api)
