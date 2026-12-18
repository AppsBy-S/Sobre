import { useCallback, useEffect, useRef, useState } from 'react'
import type { Borrador, Carpeta, EstadoApp, NuevoBorrador, ResumenMensaje } from '../compartido/tipos'
import { Atajos } from './componentes/Atajos'
import { Barra } from './componentes/Barra'
import { Cuentas } from './componentes/Cuentas'
import { Lector } from './componentes/Lector'
import { ListaBorradores, ListaCorreos, type ControlLista } from './componentes/Lista'
import { Redaccion, type ControlRedaccion } from './componentes/Redaccion'
import { textoError } from './util'

export interface Vista {
  carpeta: Carpeta | 'borradores'
  cuentaId: string | null
}

export function App() {
  const [estado, setEstado] = useState<EstadoApp | null>(null)
  const [vista, setVista] = useState<Vista>({ carpeta: 'recibidos', cuentaId: null })
  const [abierto, setAbierto] = useState<ResumenMensaje | null>(null)
  const [borrador, setBorrador] = useState<Borrador | null>(null)
  const [enCuentas, setEnCuentas] = useState<string | 'nueva' | null | false>(false)
  const [verAtajos, setVerAtajos] = useState(false)
  const [enlace, setEnlace] = useState('')
  const [aviso, setAviso] = useState<{ texto: string; error: boolean } | null>(null)
  const lista = useRef<ControlLista>(null)
  const redaccion = useRef<ControlRedaccion>(null)

  const avisar = useCallback((texto: string, error = false) => setAviso({ texto, error }), [])
  const fallar = useCallback((e: unknown) => setAviso({ texto: textoError(e), error: true }), [])

  useEffect(() => {
    if (!aviso) return
    const t = setTimeout(() => setAviso(null), aviso.error ? 8000 : 3500)
    return () => clearTimeout(t)
  }, [aviso])

  const recargar = useCallback(() => window.sobre.estado().then(setEstado, fallar), [fallar])
  useEffect(() => {
    void recargar()
  }, [recargar])

  const abrirBorrador = useCallback(async (b: Borrador) => {
    await redaccion.current?.cerrar()
    setEnCuentas(false)
    setBorrador(b)
  }, [])

  const redactar = useCallback(
    async (datos: NuevoBorrador) => {
      try {
        // Lo que se estuviera escribiendo se guarda antes de abrir otro mensaje.
        await redaccion.current?.cerrar()
        const b = await window.sobre.crearBorrador(datos)
        if (datos.modo === 'nuevo') setAbierto(null)
        setEnCuentas(false)
        setBorrador(b)
      } catch (e) {
        fallar(e)
      }
    },
    [fallar]
  )
  const nuevo = useCallback(
    () => redactar({ modo: 'nuevo', ...(vista.cuentaId ? { cuentaId: vista.cuentaId } : {}) }),
    [redactar, vista.cuentaId]
  )

  const mover = useCallback(async (destino: 'papelera' | 'recibidos') => {
    if (!abierto || abierto.carpeta === destino) return
    try {
      const siguiente = lista.current?.vecino(abierto.id) ?? null
      await (destino === 'papelera' ? window.sobre.eliminar(abierto.id) : window.sobre.moverARecibidos(abierto.id))
      setAbierto(siguiente)
      avisar(destino === 'papelera' ? 'Movido a la papelera' : 'Movido a Recibidos')
    } catch (e) {
      fallar(e)
    }
  }, [abierto, avisar, fallar])

  const teclas = useCallback(
    (tecla: string): boolean => {
      const responder = (modo: 'responder' | 'responder-todos' | 'reenviar') => {
        if (!abierto) return false
        void redactar({ modo, origenId: abierto.id })
        return true
      }
      switch (tecla) {
        case 'n': void nuevo(); return true
        case 'r': return responder('responder')
        case 't': return responder('responder-todos')
        case 'f': return responder('reenviar')
        case 'j': lista.current?.mover(1); return true
        case 'k': lista.current?.mover(-1); return true
        case 'Delete': if (!abierto || abierto.carpeta === 'papelera') return false; void mover('papelera'); return true
        case '/': lista.current?.buscar(); return true
        case '?': setVerAtajos(true); return true
        default: return false
      }
    },
    [abierto, mover, nuevo, redactar]
  )

  useEffect(() => {
    const alPulsar = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        void nuevo()
        return
      }
      if (e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented || document.querySelector('dialog[open]')) return
      if ((e.target as HTMLElement).closest('input, textarea, select')) return
      if (teclas(e.key.length === 1 ? e.key.toLowerCase() : e.key)) e.preventDefault()
    }
    window.addEventListener('keydown', alPulsar)
    const soltar = window.sobre.alOcurrir((e) => {
      if (e.tipo === 'estado') void recargar()
      if (e.tipo === 'enlace') setEnlace(e.url)
      if (e.tipo === 'tecla') teclas(e.tecla.length === 1 ? e.tecla.toLowerCase() : e.tecla)
      if (e.tipo === 'abrir') {
        setVista({ carpeta: 'recibidos', cuentaId: null })
        setEnCuentas(false)
        if (e.id) window.sobre.abrir(e.id).then(setAbierto, fallar)
        else setAbierto(null)
      }
      if (e.tipo === 'mailto') void redactar({ modo: 'nuevo', para: e.para, asunto: e.asunto, texto: e.texto })
    })
    return () => {
      window.removeEventListener('keydown', alPulsar)
      soltar()
    }
  }, [fallar, nuevo, recargar, redactar, teclas])

  if (!estado) return <div className="arranque" aria-busy="true" />

  const sinCuentas = estado.cuentas.length === 0
  // Sin borradores el apartado desaparece, así que se vuelve a la bandeja.
  const vistaReal: Vista =
    vista.carpeta === 'borradores' && !estado.borradores.length ? { carpeta: 'recibidos', cuentaId: null } : vista

  const cambiarVista = (v: Vista) => {
    setVista(v)
    setEnCuentas(false)
    setAbierto(null)
  }

  return (
    <div className="app">
      <Barra
        estado={estado}
        vista={vistaReal}
        enCuentas={enCuentas !== false}
        alCambiar={cambiarVista}
        alRedactar={nuevo}
        alCuentas={(id) => setEnCuentas(id)}
        alAtajos={() => setVerAtajos(true)}
        alFallar={fallar}
      />
      {vistaReal.carpeta === 'borradores' ? (
        <ListaBorradores borradores={estado.borradores} abierto={borrador?.id ?? null} alAbrir={abrirBorrador} />
      ) : (
        <ListaCorreos
          key={`${vistaReal.carpeta}|${vistaReal.cuentaId}`}
          ref={lista}
          estado={estado}
          carpeta={vistaReal.carpeta}
          cuentaId={vistaReal.cuentaId}
          abierto={abierto?.id ?? null}
          alAbrir={(m) => {
            setEnCuentas(false)
            setAbierto(m)
          }}
          alCuentas={(id) => setEnCuentas(id)}
        />
      )}
      <main className="zona">
        {enCuentas !== false || sinCuentas ? (
          <Cuentas
            estado={estado}
            inicial={sinCuentas ? 'nueva' : enCuentas || null}
            alCerrar={sinCuentas ? null : () => setEnCuentas(false)}
            avisar={avisar}
            fallar={fallar}
          />
        ) : null}
        {/* La redacción sigue montada aunque se abra Cuentas, para no perder el foco de trabajo. */}
        <div className="trabajo" hidden={enCuentas !== false || sinCuentas} data-doble={!!(abierto && borrador)}>
          {abierto || !borrador ? (
            <Lector
              resumen={abierto}
              cuentas={estado.cuentas}
              enlace={enlace}
              conectado={estado.conectado}
              vacio={vistaReal.carpeta === 'borradores' ? 'Elige un borrador para seguir escribiendo.' : 'Elige un correo para leerlo.'}
              alRedactar={(modo) => abierto && redactar({ modo, origenId: abierto.id })}
              alMover={mover}
              avisar={avisar}
              fallar={fallar}
            />
          ) : null}
          {borrador ? (
            <Redaccion
              key={borrador.id}
              ref={redaccion}
              inicial={borrador}
              cuentas={estado.cuentas}
              alCerrar={() => setBorrador(null)}
              avisar={avisar}
              fallar={fallar}
            />
          ) : null}
        </div>
      </main>
      <Atajos abierto={verAtajos} alCerrar={() => setVerAtajos(false)} />
      <div className="aviso" role="status" data-error={aviso?.error} data-visible={!!aviso}>
        {aviso?.texto}
      </div>
    </div>
  )
}
