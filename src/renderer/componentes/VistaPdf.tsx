import { useEffect, useRef, useState } from 'react'
import * as pdfjs from 'pdfjs-dist'
import trabajador from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

pdfjs.GlobalWorkerOptions.workerSrc = trabajador

/** Dibuja el PDF en lienzos, sin scripts, formularios ni enlaces activos. */
export function VistaPdf({ mensaje, indice }: { mensaje: number; indice: number }) {
  const caja = useRef<HTMLDivElement>(null)
  const [estado, setEstado] = useState<'cargando' | 'listo' | 'error'>('cargando')

  useEffect(() => {
    let vivo = true
    let cerrar = () => {}
    void (async () => {
      const datos = await window.sobre.leerPdf(mensaje, indice)
      const tarea = pdfjs.getDocument({ data: new Uint8Array(datos), enableXfa: false })
      cerrar = () => void tarea.destroy()
      const doc = await tarea.promise
      if (!vivo || !caja.current) return
      setEstado('listo')
      const ancho = Math.min(caja.current.clientWidth - 64, 860)
      // Cada página se dibuja al acercarse a ella, para que un PDF largo no bloquee la app.
      const vigia = new IntersectionObserver(
        (xs) => xs.forEach((x) => {
          if (!x.isIntersecting) return
          vigia.unobserve(x.target)
          void dibujar(x.target as HTMLCanvasElement)
        }),
        { root: caja.current, rootMargin: '600px' }
      )
      const dibujar = async (lienzo: HTMLCanvasElement) => {
        const pagina = await doc.getPage(Number(lienzo.dataset.pagina))
        const escala = ancho / pagina.getViewport({ scale: 1 }).width
        const v = pagina.getViewport({ scale: escala * devicePixelRatio })
        lienzo.width = v.width
        lienzo.height = v.height
        lienzo.style.height = `${v.height / devicePixelRatio}px`
        await pagina.render({ canvas: lienzo, viewport: v }).promise
      }
      const primera = (await doc.getPage(1)).getViewport({ scale: 1 })
      if (!vivo) return
      for (let i = 1; i <= doc.numPages; i++) {
        const c = document.createElement('canvas')
        c.dataset.pagina = String(i)
        c.setAttribute('role', 'img')
        c.setAttribute('aria-label', `Página ${i} de ${doc.numPages}`)
        c.style.width = `${ancho}px`
        c.style.height = `${(ancho * primera.height) / primera.width}px`
        caja.current.append(c)
        vigia.observe(c)
      }
      const antes = cerrar
      cerrar = () => {
        vigia.disconnect()
        antes()
      }
    })().catch(() => vivo && setEstado('error'))
    return () => {
      vivo = false
      cerrar()
      caja.current?.replaceChildren()
    }
  }, [mensaje, indice])

  return (
    <>
      {estado !== 'listo' ? (
        <p className="vacio" role="status">
          {estado === 'error' ? 'No se ha podido mostrar este PDF. Puedes guardarlo y abrirlo con otro programa.' : 'Abriendo el PDF…'}
        </p>
      ) : null}
      <div className="paginas" ref={caja} tabIndex={0} aria-label="Páginas del PDF" hidden={estado === 'error'} />
    </>
  )
}
