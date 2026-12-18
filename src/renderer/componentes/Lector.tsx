import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import type { Adjunto, Cuenta, Direccion, Mensaje, ModoRedaccion, ResumenMensaje } from '../../compartido/tipos'
import { direccionDe, fechaCompleta, nombreDe, tamano, textoError } from '../util'

// El lector de PDF pesa bastante: se carga la primera vez que hace falta.
const VistaPdf = lazy(() => import('./VistaPdf').then((m) => ({ default: m.VistaPdf })))

interface Props {
  resumen: ResumenMensaje | null
  cuentas: Cuenta[]
  enlace: string
  conectado: boolean
  vacio: string
  alRedactar(modo: Exclude<ModoRedaccion, 'nuevo'>): void
  alMover(destino: 'papelera' | 'recibidos'): void
  avisar(t: string): void
  fallar(e: unknown): void
}

export function Lector(p: Props) {
  const { resumen } = p
  return (
    <section className="lector" aria-label="Lectura">
      <div className="cabecera acciones" role="toolbar" aria-label="Acciones del correo">
        {resumen ? (
          <>
            <button onClick={() => p.alRedactar('responder')}>Responder</button>
            <button onClick={() => p.alRedactar('responder-todos')}>Responder a todos</button>
            <button onClick={() => p.alRedactar('reenviar')}>Reenviar</button>
            {resumen.carpeta === 'spam' || resumen.carpeta === 'papelera' ? (
              <button onClick={() => p.alMover('recibidos')}>{resumen.carpeta === 'spam' ? 'No es spam' : 'Mover a Recibidos'}</button>
            ) : null}
            {resumen.carpeta !== 'papelera' ? <button onClick={() => p.alMover('papelera')}>Eliminar</button> : null}
          </>
        ) : null}
      </div>
      {resumen ? <Correo key={resumen.id} {...p} resumen={resumen} /> : (
        <div className="vacio centro"><p>{p.vacio}</p></div>
      )}
    </section>
  )
}

function Correo({ resumen, cuentas, enlace, conectado, avisar, fallar }: Props & { resumen: ResumenMensaje }) {
  const { id } = resumen
  const [m, setM] = useState<Mensaje | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [imagenes, setImagenes] = useState(false)
  const [detalles, setDetalles] = useState(false)
  const [vista, setVista] = useState<Adjunto | null>(null)

  const cargar = useCallback(async () => {
    setError(null)
    try {
      let x = await window.sobre.abrir(id)
      setM(x)
      if (!x.descargado) {
        x = await window.sobre.descargar(id)
        setM(x)
      }
    } catch (e) {
      setError(textoError(e))
    }
  }, [id])

  useEffect(() => void cargar(), [cargar])
  // Si faltaba la conexión, se reintenta solo al recuperarla.
  useEffect(() => {
    if (conectado && error) void cargar()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conectado])

  // Un respiro antes de marcarlo, para no dar por leído lo que solo se recorre con las flechas.
  useEffect(() => {
    if (resumen.leido || !m?.descargado) return
    const t = setTimeout(() => void window.sobre.marcarLeido(id).catch(() => {}), 500)
    return () => clearTimeout(t)
  }, [id, m?.descargado, resumen.leido])

  const guardar = async (a: Adjunto) => {
    try {
      if (await window.sobre.guardarAdjunto(id, a.indice)) avisar('Adjunto guardado')
    } catch (e) {
      fallar(e)
    }
  }

  const para = m?.para ?? resumen.para
  const cc = m?.cc ?? []
  const breve = [...para, ...cc]

  return (
    <article>
      <header className="datos">
        <h1>{resumen.asunto || 'Sin asunto'}</h1>
        <div className="linea">
          <p className="de">
            <strong>{nombreDe(resumen.de)}</strong>
            {resumen.de.nombre ? <span> {resumen.de.direccion}</span> : null}
          </p>
          <time dateTime={new Date(resumen.fecha).toISOString()}>{fechaCompleta(resumen.fecha)}</time>
        </div>
        {detalles ? (
          <dl className="destinos">
            <Fila que="Para" quienes={para} />
            <Fila que="CC" quienes={cc} />
            <Fila que="Responder a" quienes={m?.responderA ?? []} />
            <div><dt>Cuenta</dt><dd>{direccionDe(cuentas, resumen.cuentaId)}</dd></div>
          </dl>
        ) : null}
        <button className="para" aria-expanded={detalles} onClick={() => setDetalles(!detalles)}>
          {detalles ? 'Ocultar detalles' : `Para ${breve.slice(0, 3).map(nombreDe).join(', ') || 'destinatarios ocultos'}${breve.length > 3 ? ` y ${breve.length - 3} más` : ''}`}
        </button>
        {m?.adjuntos.length ? <Adjuntos lista={m.adjuntos} abierto={vista} alVer={setVista} alGuardar={guardar} /> : null}
      </header>

      {vista ? (
        <Visor key={vista.indice} mensaje={id} adjunto={vista} alCerrar={() => setVista(null)} />
      ) : error ? (
        <div className="vacio" role="alert">
          <p>{error}</p>
          <button onClick={cargar}>Reintentar</button>
        </div>
      ) : !m?.descargado ? (
        <p className="vacio" role="status">{m ? 'Descargando el correo…' : ''}</p>
      ) : m.vacio ? (
        <p className="vacio">Este correo no tiene texto.</p>
      ) : (
        <>
          {m.imagenesRemotas && !imagenes ? (
            <div className="banda">
              <p>Las imágenes de internet están bloqueadas. Al cargarlas, el remitente puede saber que has abierto el correo.</p>
              <button onClick={() => setImagenes(true)}>Cargar imágenes</button>
            </div>
          ) : null}
          <iframe
            key={String(imagenes)}
            title={`Contenido del correo: ${resumen.asunto || 'Sin asunto'}`}
            sandbox="allow-popups allow-popups-to-escape-sandbox"
            referrerPolicy="no-referrer"
            src={`sobre-mail://mensaje/${id}${imagenes ? '?imagenes=1' : ''}`}
          />
        </>
      )}
      {enlace && !vista ? <div className="destino">{enlace}</div> : null}
    </article>
  )
}

function Fila({ que, quienes }: { que: string; quienes: Direccion[] }) {
  if (!quienes.length) return null
  return (
    <div>
      <dt>{que}</dt>
      <dd>
        {quienes.map((d, i) => (
          <span key={i}>{d.nombre ? `${d.nombre} ` : ''}<span className="tenue">{d.direccion}</span></span>
        ))}
      </dd>
    </div>
  )
}

const VISIBLES = 3

function Adjuntos(p: { lista: Adjunto[]; abierto: Adjunto | null; alVer(a: Adjunto): void; alGuardar(a: Adjunto): void }) {
  const [todos, setTodos] = useState(false)
  const lista = todos || p.lista.length <= VISIBLES + 1 ? p.lista : p.lista.slice(0, VISIBLES)
  return (
    <div className="adjuntos">
      <ul aria-label="Adjuntos">
        {lista.map((a) => (
          <li key={a.indice} data-abierto={p.abierto?.indice === a.indice}>
            <span className="nombre" title={a.nombre}>{a.nombre}</span>
            <span className="tenue">{tamano(a.tamano)}</span>
            {a.peligroso ? <span className="fallo">Puede ser peligroso</span> : null}
            <span className="botones">
              {a.previsualizacion ? <button onClick={() => p.alVer(a)} aria-label={`Ver ${a.nombre}`}>Ver</button> : null}
              <button onClick={() => p.alGuardar(a)} aria-label={`Guardar ${a.nombre}`}>Guardar</button>
            </span>
          </li>
        ))}
      </ul>
      {lista.length < p.lista.length ? <button onClick={() => setTodos(true)}>Ver los {p.lista.length} adjuntos</button> : null}
    </div>
  )
}

function Visor(p: { mensaje: number; adjunto: Adjunto; alCerrar(): void }) {
  const { adjunto: a, alCerrar } = p
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      alCerrar()
    }
    window.addEventListener('keydown', f)
    return () => window.removeEventListener('keydown', f)
  }, [alCerrar])
  return (
    <div className="visor">
      <div className="banda">
        <p>{a.nombre}</p>
        <button autoFocus onClick={alCerrar}>Volver al correo</button>
      </div>
      {a.previsualizacion === 'pdf' ? <Suspense fallback={<p className="vacio">Abriendo el PDF…</p>}><VistaPdf mensaje={p.mensaje} indice={a.indice} /></Suspense> : (
        <div className="lamina"><img src={`sobre-mail://parte/${p.mensaje}/${a.indice}`} alt={a.nombre} /></div>
      )}
    </div>
  )
}
