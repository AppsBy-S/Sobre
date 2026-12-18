import { useCallback, useEffect, useImperativeHandle, useRef, useState, type DragEvent, type KeyboardEvent, type Ref } from 'react'
import type { Borrador, CamposBorrador, Cuenta } from '../../compartido/tipos'
import { tamano, textoError } from '../util'

export interface ControlRedaccion {
  /** Guarda lo escrito (o descarta el borrador si no se ha tocado) y cierra. */
  cerrar(): Promise<void>
}

interface Props {
  inicial: Borrador
  cuentas: Cuenta[]
  alCerrar(): void
  avisar(t: string): void
  fallar(e: unknown): void
  ref: Ref<ControlRedaccion>
}

const TITULOS = {
  nuevo: 'Mensaje nuevo', responder: 'Respuesta', 'responder-todos': 'Respuesta a todos', reenviar: 'Reenvío'
} as const

const campos = (b: Borrador): CamposBorrador => ({
  id: b.id, cuentaId: b.cuentaId, para: b.para, cc: b.cc, cco: b.cco, asunto: b.asunto, texto: b.texto
})

export function Redaccion({ inicial, cuentas, alCerrar, avisar, fallar, ref }: Props) {
  const [c, setC] = useState(() => {
    const x = campos(inicial)
    return cuentas.some((q) => q.id === x.cuentaId) ? x : { ...x, cuentaId: cuentas[0]?.id ?? '' }
  })
  const [adjuntos, setAdjuntos] = useState(inicial.adjuntos)
  const [diseno, setDiseno] = useState(inicial.conDiseno)
  const [copias, setCopias] = useState(!!(inicial.cc || inicial.cco))
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState(inicial.error)
  const [descartar, setDescartar] = useState(false)
  const [arrastrando, setArrastrando] = useState(false)
  const actual = useRef(c)
  const pendiente = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Un borrador recuperado ya tiene contenido propio: nunca se descarta sin preguntar.
  const tocado = useRef(inicial.error !== null || Date.now() - inicial.actualizado > 5000)
  const texto = useRef<HTMLTextAreaElement>(null)
  const para = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (inicial.para) {
      texto.current?.focus()
      texto.current?.setSelectionRange(0, 0)
      texto.current?.scrollTo(0, 0)
    } else para.current?.focus()
  }, [inicial])

  const guardar = useCallback(async () => {
    if (pendiente.current) clearTimeout(pendiente.current)
    pendiente.current = null
    await window.sobre.guardarBorrador(actual.current)
  }, [])

  // Al cerrar la ventana se manda lo último que quedara por guardar.
  useEffect(() => {
    const f = () => void (pendiente.current && guardar().catch(() => {}))
    window.addEventListener('pagehide', f)
    return () => {
      window.removeEventListener('pagehide', f)
      f()
    }
  }, [guardar])

  const cambiar = (cambio: Partial<CamposBorrador>) => {
    const x = { ...actual.current, ...cambio }
    actual.current = x
    tocado.current = true
    setC(x)
    if (pendiente.current) clearTimeout(pendiente.current)
    pendiente.current = setTimeout(() => void guardar().catch(fallar), 300)
  }

  const cerrar = useCallback(async () => {
    try {
      if (tocado.current) {
        await guardar()
        avisar('Guardado en Borradores')
      } else await window.sobre.descartarBorrador(inicial.id)
      alCerrar()
    } catch (e) {
      fallar(e)
      throw e
    }
  }, [alCerrar, avisar, fallar, guardar, inicial.id])
  useImperativeHandle(ref, () => ({ cerrar }), [cerrar])

  const enviar = async () => {
    if (enviando) return
    setEnviando(true)
    setError(null)
    try {
      await guardar()
      const nota = await window.sobre.enviar(inicial.id)
      if (nota) fallar(new Error(nota))
      else avisar('Mensaje enviado')
      alCerrar()
    } catch (e) {
      tocado.current = true
      setError(textoError(e))
      setEnviando(false)
    }
  }

  const conAdjuntos = async (f: () => Promise<Borrador>) => {
    try {
      setAdjuntos((await f()).adjuntos)
      tocado.current = true
    } catch (e) {
      setError(textoError(e))
    }
  }

  const citarComoTexto = async () => {
    try {
      await guardar()
      const b = await window.sobre.citarComoTexto(inicial.id)
      actual.current = { ...actual.current, texto: b.texto }
      tocado.current = true
      setC(actual.current)
      setDiseno(false)
      texto.current?.focus()
    } catch (e) {
      fallar(e)
    }
  }

  const soltar = (e: DragEvent) => {
    e.preventDefault()
    setArrastrando(false)
    const archivos = [...e.dataTransfer.files]
    if (archivos.length && !enviando) void conAdjuntos(() => window.sobre.soltarAdjuntos(inicial.id, archivos))
  }

  const teclas = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && e.ctrlKey) {
      e.preventDefault()
      void enviar()
    } else if (e.key === 'Escape' && !enviando) {
      e.preventDefault()
      void cerrar().catch(() => {})
    }
  }

  const campo = (clave: 'para' | 'cc' | 'cco' | 'asunto', etiqueta: string) => (
    <label className="campo">
      <span>{etiqueta}</span>
      <input
        ref={clave === 'para' ? para : undefined}
        value={c[clave]} onChange={(e) => cambiar({ [clave]: e.target.value })}
        disabled={enviando} autoComplete="off" spellCheck={clave === 'asunto'}
      />
    </label>
  )

  return (
    <section
      className="redaccion" aria-label={TITULOS[inicial.modo]} data-arrastrando={arrastrando} onKeyDown={teclas}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        setArrastrando(true)
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setArrastrando(false)}
      onDrop={soltar}
    >
      <header className="cabecera"><h1>{TITULOS[inicial.modo]}</h1></header>
      <div className="campos">
        <label className="campo">
          <span>De</span>
          <select value={c.cuentaId} onChange={(e) => cambiar({ cuentaId: e.target.value })} disabled={enviando}>
            {cuentas.map((q) => (
              <option key={q.id} value={q.id}>{q.nombre ? `${q.nombre} <${q.direccion}>` : q.direccion}</option>
            ))}
          </select>
        </label>
        <div className="con-boton">
          {campo('para', 'Para')}
          {!copias ? <button onClick={() => setCopias(true)}>CC y CCO</button> : null}
        </div>
        {copias ? <>{campo('cc', 'CC')}{campo('cco', 'CCO')}</> : null}
        {campo('asunto', 'Asunto')}
      </div>
      <textarea
        ref={texto} aria-label="Texto del mensaje" value={c.texto} disabled={enviando}
        onChange={(e) => cambiar({ texto: e.target.value })}
      />
      {diseno ? (
        <div className="original">
          <div className="linea">
            <span>Debajo irá el mensaje original, con su diseño.</span>
            <button disabled={enviando} onClick={citarComoTexto}>Pasar a texto</button>
          </div>
          <iframe
            title="Mensaje original que se reenvía" referrerPolicy="no-referrer"
            sandbox="allow-popups allow-popups-to-escape-sandbox" src={`sobre-mail://borrador/${inicial.id}`}
          />
        </div>
      ) : null}
      {adjuntos.length ? (
        <div className="adjuntos">
          <ul aria-label="Adjuntos">
            {adjuntos.map((a) => (
              <li key={a.id}>
                <span className="nombre" title={a.nombre}>{a.nombre}</span>
                <span className="tenue">{tamano(a.tamano)}</span>
                <span className="botones">
                  <button
                    aria-label={`Quitar ${a.nombre}`} disabled={enviando}
                    onClick={() => conAdjuntos(() => window.sobre.quitarAdjunto(inicial.id, a.id))}
                  >Quitar</button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {error ? <p className="banda error" role="alert">{error}</p> : null}
      <footer>
        {descartar ? (
          <>
            <span>¿Descartar este mensaje?</span>
            <button
              className="peligro" autoFocus
              onClick={() => {
                if (pendiente.current) clearTimeout(pendiente.current)
                pendiente.current = null
                window.sobre.descartarBorrador(inicial.id).then(alCerrar, fallar)
              }}
            >Descartar</button>
            <button onClick={() => setDescartar(false)}>Conservar</button>
          </>
        ) : (
          <>
            <button className="principal" onClick={enviar} disabled={enviando}>
              {enviando ? 'Enviando…' : error ? 'Reintentar envío' : 'Enviar'}
            </button>
            <button disabled={enviando} onClick={() => conAdjuntos(() => window.sobre.elegirAdjuntos(inicial.id))}>Adjuntar</button>
            <span className="hueco" />
            <button disabled={enviando} onClick={() => setDescartar(true)}>Descartar</button>
            <button disabled={enviando} onClick={() => void cerrar().catch(() => {})}>Cerrar</button>
          </>
        )}
      </footer>
      {arrastrando ? <div className="soltar">Suelta los archivos para adjuntarlos</div> : null}
    </section>
  )
}
