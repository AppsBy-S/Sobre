import { useEffect, useRef, useState, type FormEvent } from 'react'
import { GMAIL, outlook, PROTON, SERVIDORES_VACIOS } from '../../compartido/proveedores'
import type { Cuenta, EstadoApp, FormularioCuenta, ResultadoPrueba, Seguridad, Servidor, TipoCuenta } from '../../compartido/tipos'
import { textoError } from '../util'

interface Props {
  estado: EstadoApp
  inicial: string | 'nueva' | null
  alCerrar: (() => void) | null
  avisar(t: string): void
  fallar(e: unknown): void
}

const ESTADOS = { 'al-dia': 'Al día', sincronizando: 'Sincronizando', 'sin-conexion': 'Sin conexión' } as const
const TIPOS: Record<TipoCuenta, string> = { gmail: 'Gmail', outlook: 'Outlook', proton: 'Proton', dominio: 'Dominio propio' }
const SERVIDORES = { gmail: GMAIL, outlook: outlook(''), proton: PROTON, dominio: SERVIDORES_VACIOS }

export function Cuentas({ estado, inicial, alCerrar, avisar, fallar }: Props) {
  const [editando, setEditando] = useState<string | 'nueva' | null>(inicial)
  const [quitar, setQuitar] = useState<string | null>(null)
  const cuenta = estado.cuentas.find((c) => c.id === editando)
  const primera = estado.cuentas.length === 0

  if (editando === 'nueva' || cuenta || primera)
    return (
      <section className="panel">
        <header className="cabecera" />
        <Formulario
          key={editando} cuenta={cuenta} demo={estado.demo} primera={primera}
          idAplicacion={(cuenta ?? estado.cuentas.find((c) => c.idAplicacion))?.idAplicacion ?? ''}
          alCancelar={primera ? null : () => setEditando(null)}
          alGuardar={() => {
            avisar(cuenta ? 'Cuenta actualizada' : 'Cuenta añadida')
            setEditando(null)
          }}
        />
      </section>
    )

  return (
    <section className="panel">
      <header className="cabecera">{alCerrar ? <button onClick={alCerrar}>Volver al correo</button> : null}</header>
      <div className="contenido">
        <h1>Cuentas</h1>
        <ul className="tabla">
          {estado.cuentas.map((c) => (
            <li key={c.id}>
              <div>
                <strong>{c.direccion}</strong>
                <p className={c.estado.tipo === 'error' ? 'fallo' : 'tenue'}>
                  {TIPOS[c.tipo]}.{' '}
                  {c.estado.tipo === 'error' ? c.estado.mensaje : c.estado.tipo === 'sin-conexion' && c.estado.mensaje ? c.estado.mensaje : `${ESTADOS[c.estado.tipo]}.`}
                </p>
              </div>
              {quitar === c.id ? (
                <div className="confirmar">
                  <p>Se borrará su copia de este equipo. Los correos seguirán en el servidor.</p>
                  <button className="peligro" autoFocus onClick={() => window.sobre.eliminarCuenta(c.id).then(() => avisar('Cuenta quitada'), fallar)}>
                    Quitar cuenta
                  </button>
                  <button onClick={() => setQuitar(null)}>Conservar</button>
                </div>
              ) : (
                <div className="botones">
                  <button onClick={() => setEditando(c.id)} aria-label={`Editar ${c.direccion}`}>Editar</button>
                  <button onClick={() => setQuitar(c.id)} aria-label={`Quitar ${c.direccion}`}>Quitar</button>
                </div>
              )}
            </li>
          ))}
        </ul>
        <button className="principal" onClick={() => setEditando('nueva')}>Añadir cuenta</button>
      </div>
    </section>
  )
}

function Formulario(p: { cuenta?: Cuenta; idAplicacion: string; demo: boolean; primera: boolean; alCancelar: (() => void) | null; alGuardar(): void }) {
  const { cuenta } = p
  const [f, setF] = useState<FormularioCuenta>(() => ({
    ...(cuenta ? { id: cuenta.id } : {}),
    tipo: cuenta?.tipo ?? 'gmail',
    nombre: cuenta?.nombre ?? '',
    direccion: cuenta?.direccion ?? '',
    usuario: cuenta?.usuario ?? '',
    contrasena: '',
    servidores: cuenta?.servidores ?? GMAIL,
    idAplicacion: p.idAplicacion
  }))
  const [fase, setFase] = useState<'quieto' | 'detectando' | 'probando'>('quieto')
  const [deteccion, setDeteccion] = useState<string | null>(null)
  const [resultado, setResultado] = useState<ResultadoPrueba | null>(null)
  const [error, setError] = useState<string | null>(null)
  const detectada = useRef(cuenta?.direccion ?? '')
  const { tipo } = f
  const conAyuda = tipo !== 'dominio'
  // Si se sale del formulario, lo que se haga después en el navegador ya no debe añadir la cuenta.
  useEffect(() => () => void window.sobre.cancelarPrueba(), [])
  const poner = (x: Partial<FormularioCuenta>) => setF((a) => ({ ...a, ...x }))

  const cambiarTipo = (tipo: TipoCuenta) => {
    poner({ tipo, servidores: SERVIDORES[tipo], contrasena: '' })
    setResultado(null)
    setDeteccion(null)
    detectada.current = ''
  }

  const detectar = async () => {
    const d = f.direccion.trim()
    if (conAyuda || !/^\S+@\S+\.\S+$/.test(d) || detectada.current === d) return
    detectada.current = d
    setFase('detectando')
    setDeteccion('Buscando los servidores…')
    try {
      const s = await window.sobre.detectarServidores(d)
      setF((a) => ({ ...a, usuario: a.usuario || d, ...(s ? { servidores: s } : {}) }))
      setDeteccion(s ? 'Servidores encontrados. Puedes corregirlos si hace falta.' : 'No se han encontrado los servidores. Escríbelos con los datos de tu proveedor.')
    } catch (e) {
      setDeteccion(textoError(e))
    } finally {
      setFase('quieto')
    }
  }

  const enviar = async (e: FormEvent) => {
    e.preventDefault()
    if (fase !== 'quieto') return
    setFase('probando')
    setError(null)
    setResultado(null)
    try {
      const r = await window.sobre.probarYGuardarCuenta({ ...f, usuario: conAyuda ? f.direccion.trim() : f.usuario })
      if (r.guardada) {
        poner({ contrasena: '' })
        p.alGuardar()
      } else setResultado(r)
    } catch (x) {
      setError(textoError(x))
    } finally {
      setFase('quieto')
    }
  }

  const servidor = (cual: 'imap' | 'smtp', titulo: string) => {
    const s = f.servidores[cual]
    const cambiar = (x: Partial<Servidor>) => poner({ servidores: { ...f.servidores, [cual]: { ...s, ...x } } })
    const r = resultado?.[cual]
    return (
      <fieldset>
        <legend>{titulo}</legend>
        {tipo === 'proton' ? null : <label>Servidor<input required value={s.host} onChange={(e) => cambiar({ host: e.target.value })} spellCheck={false} /></label>}
        <label>Puerto<input required inputMode="numeric" pattern="[0-9]{1,5}" value={s.puerto || ''} onChange={(e) => cambiar({ puerto: Number(e.target.value.replace(/\D/g, '')) })} /></label>
        <label>Seguridad
          <select
            value={s.seguridad}
            onChange={(e) => {
              const seguridad = e.target.value as Seguridad
              // Al cambiar la seguridad se propone el puerto habitual, salvo que se haya puesto uno propio.
              const habituales = { imap: { tls: 993, starttls: 143 }, smtp: { tls: 465, starttls: 587 } }[cual]
              cambiar({ seguridad, ...(Object.values(habituales).includes(s.puerto) ? { puerto: habituales[seguridad] } : {}) })
            }}
          >
            <option value="tls">TLS</option>
            <option value="starttls">STARTTLS</option>
          </select>
        </label>
        {r ? <p className={r.ok ? 'bien' : 'fallo'}>{r.mensaje}</p> : null}
      </fieldset>
    )
  }

  return (
    <form className="contenido" onSubmit={enviar}>
      <h1>{cuenta ? 'Editar cuenta' : p.primera ? 'Añade tu primera cuenta' : 'Añadir cuenta'}</h1>
      {p.demo ? <p className="tenue">Estás en el modo demo: la prueba es simulada y no se guarda nada. No escribas una contraseña real.</p> : null}

      {!cuenta ? (
        <div className="opciones" role="radiogroup" aria-label="Tipo de cuenta">
          {(Object.entries(TIPOS) as [TipoCuenta, string][]).map(([v, t]) => (
            <label key={v}>
              <input type="radio" name="tipo" checked={tipo === v} disabled={fase === 'probando'} onChange={() => cambiarTipo(v)} />
              {t}
            </label>
          ))}
        </div>
      ) : null}

      <label>Dirección
        <input type="email" required autoFocus value={f.direccion} onChange={(e) => poner({ direccion: e.target.value })} onBlur={detectar} spellCheck={false} autoComplete="off" />
      </label>
      {tipo !== 'outlook' ? <label>{tipo === 'gmail' ? 'Contraseña de aplicación' : tipo === 'proton' ? 'Contraseña de Bridge' : 'Contraseña'}
        <input
          type="password" required={!cuenta} value={f.contrasena} autoComplete="off"
          placeholder={cuenta ? 'Déjala vacía para no cambiarla' : ''} onChange={(e) => poner({ contrasena: e.target.value })}
        />
      </label> : (
        <label>Identificador de aplicación
          <input
            required value={f.idAplicacion} spellCheck={false} autoComplete="off" placeholder="00000000-0000-0000-0000-000000000000"
            onChange={(e) => poner({ idAplicacion: e.target.value.trim() })}
          />
        </label>
      )}
      {tipo === 'outlook' ? (
        <details>
          <summary>Cómo conseguir el identificador</summary>
          <ol>
            <li>Microsoft pide registrar el programa. Se hace una sola vez y sirve para todas tus cuentas de Outlook.</li>
            <li>Entra en <a href="https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade" target="_blank" rel="noreferrer">entra.microsoft.com</a>, en Registros de aplicaciones, y pulsa Nuevo registro.</li>
            <li>Llámala «Sobre» y elige la opción que incluye cuentas de cualquier organización y cuentas personales de Microsoft.</li>
            <li>En Autenticación, añade la plataforma Aplicaciones móviles y de escritorio con la dirección <code>http://localhost</code>.</li>
            <li>Copia aquí el «Id. de aplicación (cliente)». No es una contraseña.</li>
            <li>En los ajustes de Outlook.com, dentro de Correo, activa el acceso IMAP.</li>
          </ol>
        </details>
      ) : null}
      {tipo === 'proton' ? (
        <details>
          <summary>Cómo conectar Proton</summary>
          <ol>
            <li>Instala <a href="https://proton.me/mail/bridge" target="_blank" rel="noreferrer">Proton Mail Bridge</a> en este equipo y entra con tu cuenta. Bridge necesita un plan de pago.</li>
            <li>Deja Bridge abierto: sin él, Sobre no puede recibir ni enviar correo de Proton.</li>
            <li>En Bridge, abre los datos de la dirección y copia aquí su contraseña. No es la de Proton.</li>
          </ol>
        </details>
      ) : null}
      {tipo === 'gmail' ? (
        <details>
          <summary>Cómo crear una contraseña de aplicación</summary>
          <ol>
            <li>Activa la verificación en dos pasos de tu cuenta de Google.</li>
            <li>Entra en <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noreferrer">myaccount.google.com/apppasswords</a>.</li>
            <li>Escribe «Sobre» como nombre y pulsa Crear.</li>
            <li>Copia aquí las 16 letras. Tu contraseña normal de Google no funciona.</li>
          </ol>
        </details>
      ) : null}
      <label>Tu nombre <span className="tenue">(opcional, lo verán tus destinatarios)</span>
        <input value={f.nombre} onChange={(e) => poner({ nombre: e.target.value })} autoComplete="off" />
      </label>

      {tipo === 'proton' ? (
        <details open={!!resultado}>
          <summary>Puertos y seguridad de Bridge</summary>
          {servidor('imap', 'Recepción (IMAP)')}
          {servidor('smtp', 'Envío (SMTP)')}
        </details>
      ) : !conAyuda ? (
        <>
          <label>Usuario
            <input required value={f.usuario} onChange={(e) => poner({ usuario: e.target.value })} spellCheck={false} autoComplete="off" />
          </label>
          {deteccion ? <p className="tenue" role="status">{deteccion}</p> : null}
          {servidor('imap', 'Recepción (IMAP)')}
          {servidor('smtp', 'Envío (SMTP)')}
        </>
      ) : resultado ? (
        <div>
          <p className={resultado.imap.ok ? 'bien' : 'fallo'}>Recepción: {resultado.imap.mensaje}</p>
          <p className={resultado.smtp.ok ? 'bien' : 'fallo'}>Envío: {resultado.smtp.mensaje}</p>
        </div>
      ) : null}

      {fase === 'probando' && tipo === 'outlook' && !p.demo ? <p className="tenue" role="status">Si se abre el navegador, entra allí con esta dirección. Sobre seguirá solo al terminar.</p> : null}
      {error ? <p className="fallo" role="alert">{error}</p> : null}
      <div className="botones">
        <button className="principal" disabled={fase !== 'quieto'}>{fase === 'probando' ? (tipo === 'outlook' ? 'Esperando a Microsoft…' : 'Probando la conexión…') : tipo === 'outlook' && !cuenta ? 'Entrar con Microsoft' : 'Probar y guardar'}</button>
        {fase === 'probando' && tipo === 'outlook' ? <button type="button" onClick={() => void window.sobre.cancelarPrueba()}>Detener</button> : null}
        {p.alCancelar ? <button type="button" onClick={p.alCancelar}>Cancelar</button> : null}
        {p.primera && !p.demo ? <button type="button" onClick={() => void window.sobre.cambiarModo(true)}>Ver la demo</button> : null}
      </div>
    </form>
  )
}
