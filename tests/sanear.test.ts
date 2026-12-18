import { describe, expect, it } from 'vitest'
import { cspCorreo, documentoCorreo, enlacePermitido, sanearHtml, textoAHtml } from '../src/main/sanear'

const s = (h: string, o = {}) => sanearHtml(h, o).html

describe('saneado de HTML', () => {
  it.each([
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    '<svg onload=alert(1)><script>alert(1)</script></svg>',
    '<iframe src="http://malo.example"></iframe>',
    '<object data="x"></object><embed src="x">',
    '<form action="http://malo.example"><input name=a><button>x</button></form>',
    '<meta http-equiv="refresh" content="0;url=http://malo.example">',
    '<link rel="stylesheet" href="http://malo.example/a.css"><base href="http://malo.example/">',
    '<math><mtext><table><mglyph><style><img src=x onerror=alert(1)></style></mglyph></table></mtext></math>',
    '<noscript><p title="</noscript><img src=x onerror=alert(1)>"></noscript>',
    '<a href="javascript:alert(1)">x</a>',
    '<a href="jAvA\tscript:alert(1)">x</a>',
    '<a href="data:text/html,<script>alert(1)</script>">x</a>',
    '<template><script>alert(1)</script></template>'
  ])('neutraliza %s', (h) => {
    // Se quitan los valores entre comillas para mirar solo etiquetas y atributos reales.
    const esqueleto = s(h).replace(/"[^"]*"/g, '""')
    expect(esqueleto).not.toMatch(/<(script|svg|iframe|object|embed|form|input|button|meta|link|base|math|template)\b/i)
    expect(esqueleto).not.toMatch(/<[^>]+\son\w+=/i)
    expect(s(h)).not.toMatch(/href="(?!https?:|mailto:)/i)
  })

  it('no deja salir del bloque de estilo', () => {
    const h = s('<style>a{}</style><img src=x onerror=alert(1)>')
    expect(h).not.toContain('onerror')
  })

  it('conserva el diseño de un boletín', () => {
    const h = s('<body bgcolor="#eee"><table width="600"><tr><td style="color:#333" align="center">Hola</td></tr></table></body>')
    expect(h).toContain('background-color:#eee')
    expect(h).toContain('<td style="color:#333" align="center">Hola</td>')
  })

  it('abre los enlaces fuera y sin referencia', () => {
    expect(s('<a href="https://a.example/x" target="_self">x</a>')).toBe(
      '<a target="_blank" href="https://a.example/x" rel="noopener noreferrer">x</a>'
    )
  })

  it('avisa si el texto de un enlace dice otro dominio', () => {
    expect(s('<a href="http://malo.example/x">https://www.banco.example/</a>')).toContain('[en realidad abre malo.example]')
    expect(s('<a href="http://malo.example/x"><b>banco.example</b></a>')).toContain('[en realidad abre malo.example]')
    expect(s('<a href="https://www.banco.example/x">banco.example</a>')).not.toContain('en realidad')
    expect(s('<a href="https://malo.example">Pulsa aquí</a>')).not.toContain('en realidad')
  })
})

describe('imágenes', () => {
  it('bloquea las remotas hasta que se piden', () => {
    const h = '<img src="https://i.example/a.png" width="300" alt="Foto">'
    const r = sanearHtml(h)
    expect(r.imagenesRemotas).toBe(true)
    expect(r.html).not.toContain('i.example')
    expect(s(h, { permitirRemotas: true })).toContain('src="https://i.example/a.png"')
  })
  it('detecta las de CSS', () => {
    expect(sanearHtml('<div style="background:url(https://i.example/a.png)">x</div>').imagenesRemotas).toBe(true)
  })
  it('nunca carga píxeles de seguimiento', () => {
    expect(s('<img src="https://t.example/p.gif" width="1" height="1">', { permitirRemotas: true })).not.toContain('t.example')
  })
  it('resuelve solo las incrustadas que existen', () => {
    const resolverCid = (c: string) => (c === 'a@b' ? 'sobre-mail://parte/1/0' : null)
    expect(s('<img src="cid:a%40b">', { resolverCid })).toContain('sobre-mail://parte/1/0')
    expect(s('<img src="cid:otra" alt="x">', { resolverCid })).not.toContain('src=')
  })
  it('no deja apuntar a partes de otro correo ni a archivos', () => {
    expect(s('<img src="sobre-mail://parte/9/0" alt="x"><img src="file:///c:/x.png" alt="x">')).not.toContain('src=')
  })
})

describe('enlaces y CSP', () => {
  it.each([
    ['https://a.example/', true], ['http://a.example/', true], ['mailto:a@b.example', true],
    ['file:///c:/windows', false], ['ms-settings:', false], ['javascript:alert(1)', false],
    ['vbscript:x', false], ['https://banco.example@malo.example/', false], ['/relativo', false]
  ])('%s → %s', (u, ok) => expect(enlacePermitido(u) !== null).toBe(ok))

  it('la CSP no permite scripts ni red salvo petición', () => {
    expect(cspCorreo(false)).toContain("default-src 'none'")
    expect(cspCorreo(false)).not.toMatch(/https?:|script-src|allow-scripts|allow-same-origin/)
    expect(cspCorreo(true)).toContain('img-src sobre-mail: data: https: http:')
  })

  it('escapa el texto plano y enlaza solo lo permitido', () => {
    const h = textoAHtml('<b>hola</b> https://a.example/x?a=1&b=2. javascript:alert(1)\n> cita')
    expect(h).toContain('&lt;b&gt;hola&lt;/b&gt;')
    expect(h).toContain('href="https://a.example/x?a=1&amp;b=2"')
    expect(h).not.toContain('href="javascript')
    expect(h).toContain('<span class="sobre-cita">&gt; cita</span>')
    expect(documentoCorreo(h, false)).toMatch(/^<!doctype html>/)
  })
})
