import { describe, expect, it } from 'vitest'
import { esPeligroso, nombreSeguro, tipoReal } from '../src/main/adjuntos'
import { Almacen } from '../src/main/almacen'
import { CORREOS_DEMO } from '../src/main/demo/correos'
import { pdf, png } from '../src/main/demo/dibujos'
import { interpretar } from '../src/main/interpretar'

const PNG = png(4, 4, () => [1, 2, 3]).toString('base64')
const crudo = (...l: string[]) => l.join('\r\n')

describe('interpretación de mensajes', () => {
  it('lee cabeceras codificadas, hilo y varios destinatarios', async () => {
    const m = await interpretar(crudo(
      'From: =?utf-8?Q?Luc=C3=ADa?= <l@x.example>', 'To: a@x.example, "B, C" <b@x.example>', 'Reply-To: r@x.example',
      'Subject: =?iso-8859-1?Q?A=F1o?=', 'Message-ID: <3@x>', 'In-Reply-To: <2@x>', 'References: <1@x> <2@x>',
      'Date: Fri, 18 Dec 2026 10:00:00 +0100', 'Content-Type: text/plain; charset=iso-8859-1',
      'Content-Transfer-Encoding: quoted-printable', '', 'Espa=F1a', '> cita'
    ))
    expect(m).toMatchObject({
      asunto: 'Año', de: { nombre: 'Lucía', direccion: 'l@x.example' }, messageId: '<3@x>', inReplyTo: '<2@x>',
      referencias: ['<1@x>', '<2@x>'], fecha: Date.UTC(2026, 11, 18, 9), html: null, extracto: 'España'
    })
    expect(m.para).toHaveLength(2)
    expect(m.responderA[0]!.direccion).toBe('r@x.example')
  })

  it('distingue imagen incrustada de adjunto y no se fía del tipo declarado', async () => {
    const m = await interpretar(crudo(
      'From: a@x.example', 'Content-Type: multipart/related; boundary=z', '',
      '--z', 'Content-Type: text/html', '', '<p>Hola</p><img src="cid:uno@x">',
      '--z', 'Content-Type: image/png', 'Content-ID: <uno@x>', 'Content-Transfer-Encoding: base64', '', PNG,
      '--z', 'Content-Type: image/png; name="../../malo.exe"', 'Content-Disposition: attachment; filename="../../malo.exe"', '', 'MZ', '--z--'
    ))
    expect(m.adjuntos.map((a) => a.enLinea)).toEqual([true, false])
    expect(m.adjuntos[1]!.nombre).toBe('_.._malo.exe')
    expect(m.texto).toContain('Hola')
  })

  it('no falla con un mensaje vacío o roto', async () => {
    expect((await interpretar('')).asunto).toBe('')
    expect((await interpretar('Date: ayer\r\n\r\nx', 5)).fecha).toBeTypeOf('number')
    await interpretar('Content-Type: multipart/mixed; boundary=q\r\n\r\n--q\r\nContent-Type: text/html\r\n\r\n<p')
  })
})

describe('adjuntos', () => {
  it.each([
    ['..\\..\\a.txt', '_.._a.txt'], ['a\u202Efdp.exe', 'afdp.exe'], ['CON.txt', '_CON.txt'], ['a.exe. . ', 'a.exe'],
    ['x:y.js', 'x_y.js'], ['', 'adjunto'], ['///', 'adjunto'], ['a\u0000b.pdf', 'ab.pdf']
  ])('sanea %j', (a, b) => expect(nombreSeguro(a)).toBe(b))
  it('recorta sin perder la extensión', () => {
    const n = nombreSeguro('a'.repeat(400) + '.pdf')
    expect(n).toHaveLength(150)
    expect(n.endsWith('.pdf')).toBe(true)
  })
  it('reconoce los peligrosos', () => {
    for (const n of ['a.exe', 'factura.pdf.BAT', 'a.js', 'a.exe. ', 'a\u202Efdp.exe', 'a.lnk', 'a.sh', 'a.AppImage']) expect(esPeligroso(n)).toBe(true)
    for (const n of ['a.pdf', 'exe', 'foto.png', 'a.docx', 'notas.txt']) expect(esPeligroso(n)).toBe(false)
  })
  it('mira el contenido', () => {
    expect(tipoReal(pdf([[{ texto: 'x' }]]))?.previsualizacion).toBe('pdf')
    expect(tipoReal(Buffer.from('MZ'))).toBeNull()
  })
})

describe('almacén', () => {
  it('pagina sin saltos ni repeticiones aunque coincidan las fechas', async () => {
    const a = new Almacen(':memory:')
    const m = await interpretar('From: a@x.example\r\n\r\nhola')
    for (let i = 0; i < 25; i++) a.insertar('c', 'recibidos', { ...m, fecha: 1000 + (i % 3) }, { leido: false })
    const vistos: number[] = []
    let desde = null
    for (;;) {
      const p = a.listar({ carpeta: 'recibidos', cuentaId: null, desde, limite: 4 })
      if (!p.length) break
      vistos.push(...p.map((x) => x.id))
      const u = p.at(-1)!
      desde = { fecha: u.fecha, id: u.id }
    }
    expect(new Set(vistos).size).toBe(25)
    expect(vistos).toHaveLength(25)
    expect(a.sinLeer('c')).toBe(25)
  })
  it('los correos de la demo no usan dominios reales', () => {
    const t = JSON.stringify(CORREOS_DEMO.map(({ attachments: _, ...c }) => c))
    for (const [, dom] of t.matchAll(/@([\w.-]+\.[a-z]+)/g)) expect(dom).toMatch(/\.example$/)
  })
})
