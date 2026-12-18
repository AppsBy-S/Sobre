import { Notification, type BrowserWindow } from 'electron'
import type { Evento, ResumenMensaje } from '../compartido/tipos'
import { textoAviso } from './textoAviso'

const vivos = new Set<Notification>()

/** Avisa del correo nuevo, salvo que la persona ya esté mirando Sobre. */
export function crearAvisos(ventana: () => BrowserWindow | null, emitir: (e: Evento) => void) {
  let cola: ResumenMensaje[] = []
  let espera: NodeJS.Timeout | null = null

  const enviar = () => {
    espera = null
    const nuevos = cola
    cola = []
    if (!nuevos.length || ventana()?.isFocused() || !Notification.isSupported()) return
    const n = new Notification(textoAviso(nuevos))
    // Sin una referencia, el aviso se recoge de la memoria y el clic deja de funcionar.
    vivos.add(n)
    n.on('close', () => vivos.delete(n))
    n.on('click', () => {
      vivos.delete(n)
      const v = ventana()
      if (v?.isMinimized()) v.restore()
      v?.show()
      v?.focus()
      emitir({ tipo: 'abrir', id: nuevos.length === 1 ? nuevos[0]!.id : null })
    })
    n.show()
  }

  return (nuevos: ResumenMensaje[]) => {
    cola.push(...nuevos)
    // Lo que llega a la vez, de una o de varias cuentas, va en un solo aviso.
    espera ??= setTimeout(enviar, 800)
  }
}
