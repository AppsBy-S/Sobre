import { useEffect, useRef, useState } from 'react'
import type { EstadoApp, Simulacion } from '../../compartido/tipos'
import type { Vista } from '../App'

interface Props {
  estado: EstadoApp
  vista: Vista
  enCuentas: boolean
  alCambiar(v: Vista): void
  alRedactar(): void
  alCuentas(id: string | null): void
  alAtajos(): void
  alFallar(e: unknown): void
}

export function Barra({ estado, vista, enCuentas, alCambiar, alRedactar, alCuentas, alAtajos, alFallar }: Props) {
  const sinLeer = estado.cuentas.reduce((s, c) => s + c.sinLeer, 0)
  const carpeta = vista.carpeta === 'borradores' ? 'recibidos' : vista.carpeta
  const actual = (si: boolean) => (si && !enCuentas ? 'page' : undefined)

  return (
    <nav className="barra" aria-label="Cuentas y carpetas">
      <div className="cabecera marca">Sobre</div>
      <button className="principal redactar" onClick={alRedactar} disabled={!estado.cuentas.length}>
        Redactar
      </button>

      <ul>
        <Entrada
          texto="Recibidos" cuenta={sinLeer}
          actual={actual(vista.carpeta === 'recibidos')}
          alPulsar={() => alCambiar({ ...vista, carpeta: 'recibidos' })}
        />
        <Entrada
          texto="Enviados"
          actual={actual(vista.carpeta === 'enviados')}
          alPulsar={() => alCambiar({ ...vista, carpeta: 'enviados' })}
        />
        {estado.borradores.length ? (
          <Entrada
            texto="Borradores" cuenta={estado.borradores.length}
            actual={actual(vista.carpeta === 'borradores')}
            alPulsar={() => alCambiar({ carpeta: 'borradores', cuentaId: null })}
          />
        ) : null}
        <Entrada
          texto="Spam"
          actual={actual(vista.carpeta === 'spam')}
          alPulsar={() => alCambiar({ ...vista, carpeta: 'spam' })}
        />
        <Entrada
          texto="Papelera"
          actual={actual(vista.carpeta === 'papelera')}
          alPulsar={() => alCambiar({ ...vista, carpeta: 'papelera' })}
        />
      </ul>

      <h2>Cuentas</h2>
      <ul className="cuentas">
        <Entrada
          texto="Todas"
          actual={actual(vista.cuentaId === null && vista.carpeta !== 'borradores')}
          alPulsar={() => alCambiar({ carpeta, cuentaId: null })}
        />
        {estado.cuentas.map((c) => (
          <Entrada
            key={c.id} texto={c.direccion} cuenta={c.sinLeer}
            problema={c.estado.tipo === 'error' ? 'Con error' : c.estado.tipo === 'sin-conexion' && estado.conectado ? 'Sin conexión' : undefined}
            actual={actual(vista.cuentaId === c.id)}
            alPulsar={() => alCambiar({ carpeta, cuentaId: c.id })}
          />
        ))}
      </ul>

      <div className="pie">
        <button className="discreto" aria-current={enCuentas ? 'page' : undefined} onClick={() => alCuentas(null)}>
          Gestionar cuentas
        </button>
        <button className="discreto" onClick={alAtajos}>Atajos de teclado</button>
        {estado.demo ? <Simulador estado={estado} alFallar={alFallar} /> : null}
      </div>
    </nav>
  )
}

function Entrada(p: { texto: string; cuenta?: number; problema?: string; actual: 'page' | undefined; alPulsar(): void }) {
  return (
    <li>
      <button className="entrada" aria-current={p.actual} onClick={p.alPulsar} title={p.texto}>
        <span className="texto">{p.texto}</span>
        {p.problema ? <span className="problema">{p.problema}</span> : null}
        {p.cuenta && !p.problema ? <span className="numero">{p.cuenta}</span> : null}
      </button>
    </li>
  )
}

const SITUACIONES: [Simulacion, string][] = [
  ['sin-conexion', 'Sin conexión'],
  ['error-cuenta', 'Error en una cuenta'],
  ['bandeja-vacia', 'Bandeja vacía'],
  ['fallo-envio', 'Fallo al enviar'],
  ['fallo-prueba', 'Fallo al añadir cuenta']
]

/** Solo existe en el modo demo: provoca las situaciones que con correo real cuesta ver. */
function Simulador({ estado, alFallar }: { estado: EstadoApp; alFallar(e: unknown): void }) {
  const [abierto, setAbierto] = useState(false)
  const caja = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!abierto) return
    const fuera = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !caja.current?.contains(e.target as Node)) setAbierto(false)
    }
    window.addEventListener('pointerdown', fuera)
    window.addEventListener('keydown', fuera)
    return () => {
      window.removeEventListener('pointerdown', fuera)
      window.removeEventListener('keydown', fuera)
    }
  }, [abierto])

  return (
    <div className="simulador" ref={caja}>
      <button className="discreto" aria-expanded={abierto} onClick={() => setAbierto(!abierto)}>
        Modo demo{estado.simulaciones.length ? ` (${estado.simulaciones.length})` : ''}
      </button>
      {abierto ? (
        <div className="menu" role="group" aria-label="Situaciones de prueba">
          <p>Todo es ficticio y nada sale a internet. Prueba estas situaciones:</p>
          {SITUACIONES.map(([que, texto]) => (
            <label key={que}>
              <input
                type="checkbox"
                checked={estado.simulaciones.includes(que)}
                onChange={(e) => window.sobre.simular(que, e.target.checked).catch(alFallar)}
              />
              {texto}
            </label>
          ))}
          <button onClick={() => window.sobre.simularCorreoNuevo().catch(alFallar)}>Recibir un correo</button>
          <button onClick={() => window.sobre.cambiarModo(false).catch(alFallar)}>Salir de la demo</button>
        </div>
      ) : null}
    </div>
  )
}
