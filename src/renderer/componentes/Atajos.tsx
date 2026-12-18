import { useEffect, useRef } from 'react'

const LISTA = [
  ['Mensaje nuevo', 'N', 'Ctrl N'],
  ['Responder', 'R'],
  ['Responder a todos', 'T'],
  ['Reenviar', 'F'],
  ['Correo siguiente', 'J', '↓'],
  ['Correo anterior', 'K', '↑'],
  ['Buscar', '/', 'Ctrl F'],
  ['Mover a la papelera', 'Supr'],
  ['Enviar lo que escribes', 'Ctrl Intro'],
  ['Cerrar la redacción', 'Esc'],
  ['Ver estos atajos', '?']
] as const

export function Atajos({ abierto, alCerrar }: { abierto: boolean; alCerrar(): void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (abierto && !ref.current?.open) ref.current?.showModal()
  }, [abierto])
  return (
    <dialog ref={ref} onClose={alCerrar} aria-labelledby="t-atajos">
      <h1 id="t-atajos">Atajos de teclado</h1>
      <dl>
        {LISTA.map(([que, ...teclas]) => (
          <div key={que}>
            <dt>{que}</dt>
            <dd>{teclas.map((t) => <kbd key={t}>{t}</kbd>)}</dd>
          </div>
        ))}
      </dl>
      <form method="dialog"><button autoFocus>Cerrar</button></form>
    </dialog>
  )
}
