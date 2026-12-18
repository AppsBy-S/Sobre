import { crc32, deflateSync } from 'node:zlib'

// Imágenes y PDF generados al vuelo, para que la demo no dependa de archivos ni de la red.

type Pixel = (x: number, y: number) => [number, number, number]

export function png(ancho: number, alto: number, pixel: Pixel): Buffer {
  const filas = Buffer.alloc((ancho * 3 + 1) * alto)
  let p = 0
  for (let y = 0; y < alto; y++) {
    filas[p++] = 0
    for (let x = 0; x < ancho; x++) for (const c of pixel(x / ancho, y / alto)) filas[p++] = Math.max(0, Math.min(255, c))
  }
  const trozo = (tipo: string, datos: Buffer) => {
    const cuerpo = Buffer.concat([Buffer.from(tipo, 'latin1'), datos])
    const largo = Buffer.alloc(4)
    largo.writeUInt32BE(datos.length)
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(cuerpo))
    return Buffer.concat([largo, cuerpo, crc])
  }
  const cab = Buffer.alloc(13)
  cab.writeUInt32BE(ancho, 0)
  cab.writeUInt32BE(alto, 4)
  cab.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    trozo('IHDR', cab),
    trozo('IDAT', deflateSync(filas)),
    trozo('IEND', Buffer.alloc(0))
  ])
}

const mezcla = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i]! - v) * t) as [number, number, number]

const PALETAS = [
  { cielo: [[245, 214, 176], [156, 186, 205]], sol: [255, 244, 220], montes: [[122, 146, 152], [72, 98, 104], [34, 54, 58]] },
  { cielo: [[203, 224, 233], [88, 138, 176]], sol: [255, 255, 250], montes: [[134, 163, 140], [84, 122, 92], [42, 74, 54]] },
  { cielo: [[232, 168, 140], [84, 72, 112]], sol: [255, 220, 180], montes: [[112, 82, 104], [72, 52, 76], [36, 28, 46]] }
]

export function paisaje(ancho: number, alto: number, semilla = 0): Buffer {
  const pal = PALETAS[semilla % PALETAS.length]!
  const r = ancho / alto
  const sx = 0.3 + ((semilla * 37) % 50) / 100
  return png(ancho, alto, (x, y) => {
    let c = mezcla(pal.cielo[1]!, pal.cielo[0]!, Math.min(1, y * 1.5))
    const d = Math.hypot((x - sx) * r, y - 0.34)
    if (d < 0.08) c = pal.sol as [number, number, number]
    pal.montes.forEach((m, i) => {
      const base = 0.5 + i * 0.15
      const h = base + 0.07 * Math.sin(x * (5 + i * 3) + semilla + i * 2) + 0.035 * Math.sin(x * (13 + i * 5) + semilla * 2)
      if (y > h) c = m as [number, number, number]
    })
    return c
  })
}

/** PDF mínimo y válido, con una página por cada bloque de líneas. */
export function pdf(paginas: { texto: string; tamano?: number }[][]): Buffer {
  const objetos: string[] = []
  const n = paginas.length
  objetos.push('<< /Type /Catalog /Pages 2 0 R >>')
  objetos.push(`<< /Type /Pages /Count ${n} /Kids [${paginas.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`)
  objetos.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')
  paginas.forEach((lineas, i) => {
    let y = 780
    const flujo = lineas
      .map((l) => {
        const t = l.tamano ?? 11
        y -= t * 1.7
        return `BT /F1 ${t} Tf 60 ${y.toFixed(1)} Td (${l.texto.replace(/€/g, '\x80').replace(/[\\()]/g, '\\$&')}) Tj ET`
      })
      .join('\n')
    objetos.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${5 + i * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`
    )
    objetos.push(`<< /Length ${flujo.length} >>\nstream\n${flujo}\nendstream`)
  })
  let doc = '%PDF-1.4\n'
  const pos: number[] = []
  objetos.forEach((o, i) => {
    pos.push(doc.length)
    doc += `${i + 1} 0 obj\n${o}\nendobj\n`
  })
  const xref = doc.length
  doc += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n${pos.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}`
  doc += `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return Buffer.from(doc, 'latin1')
}
