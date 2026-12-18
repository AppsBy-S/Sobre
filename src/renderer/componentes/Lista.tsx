import { useCallback, useEffect, useImperativeHandle, useRef, useState, type KeyboardEvent, type Ref } from 'react'
import type { Borrador, Carpeta, EstadoApp, PaginaMensajes, ResumenMensaje } from '../../compartido/tipos'
import { direccionDe, fechaCorta, nombreDe, textoError } from '../util'

const PAGINA = 40

const INCOMPLETA = 'No se ha podido buscar en todos los servidores. Esto es lo que hay en tu equipo.'

const TEXTOS: Record<Carpeta, [titulo: string, vacia: string]> = {
  recibidos: ['Recibidos', 'No hay correos recibidos.'],
  enviados: ['Enviados', 'Todavía no has enviado ningún correo.'],
  spam: ['Spam', 'No hay correos en Spam.'],
  papelera: ['Papelera', 'La papelera está vacía.']
}

export interface ControlLista {
  mover(paso: 1 | -1): void
  vecino(id: number): ResumenMensaje | null
  buscar(): void
}

interface Props {
  estado: EstadoApp
  carpeta: Carpeta
  cuentaId: string | null
  abierto: number | null
  alAbrir(m: ResumenMensaje): void
  alCuentas(id: string): void
  ref: Ref<ControlLista>
}

export function ListaCorreos({ estado, carpeta, cuentaId, abierto, alAbrir, alCuentas, ref }: Props) {
  const [pagina, setPagina] = useState<PaginaMensajes | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [cargandoMas, setCargandoMas] = useState(false)
  const caja = useRef<HTMLDivElement>(null)
  const centinela = useRef<HTMLDivElement>(null)
  const cuantos = useRef(PAGINA)
  const turno = useRef(0)
  const ocupado = useRef(false)
  const mensajes = pagina?.mensajes ?? []
  const campo = useRef<HTMLInputElement>(null)
  const [texto, setTexto] = useState('')
  const [servidor, setServidor] = useState<'quieto' | 'buscando' | 'incompleta'>('quieto')
  const [cortada, setCortada] = useState(false)
  const consulta = useRef('')
  const hallados = useRef<number[]>([])
  const buscando = texto.trim() !== ''

  const recargar = useCallback(async () => {
    const mio = ++turno.current
    try {
      if (consulta.current) {
        const r = await window.sobre.buscar({ carpeta, cuentaId, texto: consulta.current, ids: hallados.current })
        if (mio !== turno.current) return
        setPagina({ mensajes: r.mensajes, hayMas: false, faltaConexion: false, sincronizando: false })
        setCortada(r.cortada)
        setError(null)
        return
      }
      const p = await window.sobre.listar({ carpeta, cuentaId, desde: null, limite: Math.min(2000, cuantos.current) })
      if (mio !== turno.current) return
      setPagina(p)
      setError(null)
    } catch (e) {
      if (mio === turno.current) setError(textoError(e))
    }
  }, [carpeta, cuentaId])

  useEffect(() => {
    void recargar()
    return window.sobre.alOcurrir((e) => {
      if (e.tipo === 'mensajes') void recargar()
    })
  }, [recargar])

  // Primero enseña lo que hay en el equipo y después añade lo que encuentre el servidor.
  useEffect(() => {
    const t = texto.trim()
    if (t === consulta.current) return
    let vigente = true
    setServidor(t ? 'buscando' : 'quieto')
    const local = setTimeout(() => {
      consulta.current = t
      hallados.current = []
      caja.current?.scrollTo(0, 0)
      void recargar()
    }, t ? 200 : 0)
    const remota = t ? setTimeout(async () => {
      const r = await window.sobre.buscarEnServidor({ carpeta, cuentaId, texto: t }).catch(() => ({ ids: [], incompleta: true }))
      if (!vigente) return
      hallados.current = r.ids
      await recargar()
      if (vigente) setServidor(r.incompleta ? 'incompleta' : 'quieto')
    }, 600) : undefined
    return () => {
      vigente = false
      clearTimeout(local)
      clearTimeout(remota)
    }
  }, [texto, carpeta, cuentaId, recargar])

  const cargarMas = useCallback(async () => {
    const ultimo = pagina?.mensajes.at(-1)
    if (!ultimo || ocupado.current) return
    ocupado.current = true
    setCargandoMas(true)
    const mio = turno.current
    try {
      const p = await window.sobre.listar({ carpeta, cuentaId, desde: { fecha: ultimo.fecha, id: ultimo.id }, limite: PAGINA })
      // Si la lista se ha recargado entre tanto, el centinela volverá a pedir la página.
      if (mio === turno.current) {
        setPagina((a) => {
          const todos = [...(a?.mensajes ?? []), ...p.mensajes]
          cuantos.current = Math.max(PAGINA, todos.length)
          return { ...p, mensajes: todos }
        })
      }
    } catch (e) {
      setError(textoError(e))
    } finally {
      ocupado.current = false
      setCargandoMas(false)
    }
  }, [pagina, carpeta, cuentaId])

  useEffect(() => {
    if (!centinela.current || !pagina?.hayMas || pagina.faltaConexion || error) return
    const o = new IntersectionObserver(([x]) => x?.isIntersecting && void cargarMas(), {
      root: caja.current,
      rootMargin: '300px'
    })
    o.observe(centinela.current)
    return () => o.disconnect()
  }, [cargarMas, pagina, error])

  const mover = (paso: 1 | -1) => {
    const i = mensajes.findIndex((m) => m.id === abierto)
    const m = mensajes[i < 0 ? 0 : i + paso]
    if (m) alAbrir(m)
  }
  useImperativeHandle(ref, () => ({
    mover,
    buscar: () => {
      campo.current?.focus()
      campo.current?.select()
    },
    vecino: (id) => {
      const i = mensajes.findIndex((m) => m.id === id)
      return i < 0 ? null : (mensajes[i + 1] ?? mensajes[i - 1] ?? null)
    }
  }))

  useEffect(() => {
    if (abierto) document.getElementById(`m${abierto}`)?.scrollIntoView({ block: 'nearest' })
  }, [abierto])

  const alTeclear = (e: KeyboardEvent) => {
    const destino = { ArrowDown: () => mover(1), ArrowUp: () => mover(-1), Home: () => mensajes[0] && alAbrir(mensajes[0]) }[e.key]
    if (!destino) return
    e.preventDefault()
    destino()
  }

  const cuentas = estado.cuentas.filter((c) => !cuentaId || c.id === cuentaId)
  const conError = cuentas.filter((c) => c.estado.tipo === 'error')
  const [titulo, vacia] = TEXTOS[carpeta]

  return (
    <section className="lista" aria-label={titulo}>
      <header className="cabecera">
        <h1>{titulo}</h1>
        {cuentaId ? <span className="filtro">{direccionDe(estado.cuentas, cuentaId)}</span> : null}
      </header>
      <div className="buscador">
        <input
          ref={campo} type="search" value={texto} maxLength={200} spellCheck={false}
          placeholder={`Buscar en ${titulo}`} aria-label={`Buscar en ${titulo}`}
          onChange={(e) => {
            setTexto(e.target.value)
            if (e.target.value.trim()) setServidor('buscando')
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              if (texto) setTexto('')
              else campo.current?.blur()
            }
            if (e.key === 'ArrowDown' && mensajes.length) {
              e.preventDefault()
              caja.current?.querySelector<HTMLElement>('.filas')?.focus()
              mover(1)
            }
          }}
        />
      </div>
      {!estado.conectado && estado.cuentas.length ? (
        <p className="banda" role="status">Sin conexión. Puedes leer lo que ya está descargado.</p>
      ) : null}
      {conError.map((c) => (
        <div className="banda error" role="alert" key={c.id}>
          <p>
            <strong>{c.direccion}</strong>
            <br />
            {c.estado.tipo === 'error' ? c.estado.mensaje : null}
          </p>
          <button onClick={() => alCuentas(c.id)}>Revisar cuenta</button>
        </div>
      ))}

      <div className="desplazable" ref={caja}>
        {error && !mensajes.length ? (
          <div className="vacio">
            <p>{error}</p>
            <button onClick={recargar}>Reintentar</button>
          </div>
        ) : !pagina || (!mensajes.length && pagina.sincronizando) ? (
          <Esqueleto />
        ) : !mensajes.length ? (
          <div className="vacio">
            <p role={buscando ? 'status' : undefined}>{!buscando ? vacia : servidor === 'buscando' ? 'Buscando en el servidor…' : `No hay resultados para «${texto.trim()}».`}</p>
            {buscando && servidor === 'incompleta' ? <p>{INCOMPLETA}</p> : null}
          </div>
        ) : (
          <div
            className="filas" role="listbox" tabIndex={0} aria-label={titulo}
            aria-activedescendant={abierto ? `m${abierto}` : undefined} onKeyDown={alTeclear}
          >
            {mensajes.map((m) => {
              const quien = carpeta === 'enviados' ? `Para ${m.para.map(nombreDe).join(', ') || 'nadie'}` : nombreDe(m.de)
              return (
                <div
                  key={m.id} id={`m${m.id}`} role="option" className="fila"
                  aria-selected={m.id === abierto} data-nuevo={!m.leido} onClick={() => alAbrir(m)}
                >
                  <div className="linea">
                    <span className="quien">{!m.leido ? <span className="oculto">No leído. </span> : null}{quien}</span>
                    <time dateTime={new Date(m.fecha).toISOString()}>{fechaCorta(m.fecha)}</time>
                  </div>
                  <div className="asunto">{m.asunto || 'Sin asunto'}</div>
                  <div className="extracto">{m.extracto || (m.descargado ? 'Sin texto' : 'Sin descargar')}</div>
                  {!cuentaId || m.conAdjuntos ? (
                    <div className="linea detalle">
                      <span>{!cuentaId ? direccionDe(estado.cuentas, m.cuentaId) : ''}</span>
                      {m.conAdjuntos ? <span>Con adjuntos</span> : null}
                    </div>
                  ) : null}
                </div>
              )
            })}
            <div ref={centinela} />
          </div>
        )}
        {mensajes.length && pagina ? (
          <p className="final" role="status">
            {error ? (
              <>{error} <button onClick={() => { setError(null); void cargarMas() }}>Reintentar</button></>
            ) : buscando ? (servidor === 'buscando' ? 'Buscando en el servidor…' : servidor === 'incompleta' ? INCOMPLETA : cortada ? 'Hay más resultados. Escribe algo más concreto.' : 'No hay más resultados.')
              : cargandoMas ? 'Cargando correos anteriores…'
              : pagina.faltaConexion ? 'Los correos anteriores se cargarán cuando vuelva la conexión.'
              : pagina.hayMas ? '' : 'No hay correos anteriores.'}
          </p>
        ) : null}
      </div>
    </section>
  )
}

function Esqueleto() {
  return (
    <div className="esqueleto" role="status" aria-label="Cargando correos">
      {Array.from({ length: 7 }, (_, i) => (
        <div key={i}><span /><span /><span /></div>
      ))}
    </div>
  )
}

export function ListaBorradores(p: { borradores: Borrador[]; abierto: number | null; alAbrir(b: Borrador): void }) {
  return (
    <section className="lista" aria-label="Borradores">
      <header className="cabecera"><h1>Borradores</h1></header>
      <div className="desplazable">
        <div className="filas">
          {p.borradores.map((b) => (
            <button key={b.id} className="fila" aria-current={b.id === p.abierto || undefined} onClick={() => p.alAbrir(b)}>
              <span className="linea">
                <span className="quien">{b.para || 'Sin destinatario'}</span>
                <time>{fechaCorta(b.actualizado)}</time>
              </span>
              <span className="asunto">{b.asunto || 'Sin asunto'}</span>
              <span className="extracto">{b.texto.trim() || 'Sin texto'}</span>
              {b.error ? <span className="fallo">No se pudo enviar</span> : null}
            </button>
          ))}
        </div>
        <p className="final">Los borradores se guardan solo en este equipo.</p>
      </div>
    </section>
  )
}
