import { describe, expect, it } from 'vitest'
import { asuntoCon, formatearDireccion, prepararRespuesta, type Original } from '../src/compartido/responder'
import { analizarDestinatarios } from '../src/main/direcciones'

const d = (direccion: string, nombre = '') => ({ nombre, direccion })
const base: Original = {
  messageId: '<3@x>', inReplyTo: '<2@x>', referencias: ['<1@x>', '<2@x>'],
  de: d('irene@x.example', 'Irene'), para: [d('Yo@mio.example'), d('pablo@x.example')], cc: [d('nuria@x.example')],
  responderA: [], asunto: 'Re: Sillas', fecha: Date.UTC(2026, 11, 18), texto: 'Hola\n> antes'
}
const propias = ['yo@mio.example', 'otra@mio.example']
const dirs = (l: { direccion: string }[]) => l.map((x) => x.direccion)

describe('destinatarios al responder', () => {
  it('responde solo al remitente', () => {
    const r = prepararRespuesta(base, 'responder', propias)
    expect(dirs(r.para)).toEqual(['irene@x.example'])
    expect(r.cc).toEqual([])
  })
  it('respeta Reply-To', () => {
    const r = prepararRespuesta({ ...base, responderA: [d('lista@x.example')] }, 'responder', propias)
    expect(dirs(r.para)).toEqual(['lista@x.example'])
  })
  it('responde a todos sin incluirme ni repetir', () => {
    const r = prepararRespuesta(
      { ...base, cc: [d('nuria@x.example'), d('PABLO@x.example'), d('otra@mio.example'), d('irene@x.example')] },
      'responder-todos', propias
    )
    expect(dirs(r.para)).toEqual(['irene@x.example', 'pablo@x.example'])
    expect(dirs(r.cc)).toEqual(['nuria@x.example'])
  })
  it('en un correo mío, sigue con sus destinatarios', () => {
    const r = prepararRespuesta({ ...base, de: d('yo@mio.example'), para: [d('pablo@x.example')] }, 'responder', propias)
    expect(dirs(r.para)).toEqual(['pablo@x.example'])
  })
  it('permite responderme si no hay nadie más', () => {
    const r = prepararRespuesta({ ...base, de: d('yo@mio.example'), para: [d('yo@mio.example')], cc: [] }, 'responder-todos', propias)
    expect(dirs(r.para)).toEqual(['yo@mio.example'])
  })
  it('conserva el hilo', () => {
    const r = prepararRespuesta(base, 'responder', propias)
    expect(r.inReplyTo).toBe('<3@x>')
    expect(r.referencias).toEqual(['<1@x>', '<2@x>', '<3@x>'])
    expect(prepararRespuesta({ ...base, referencias: [] }, 'responder', propias).referencias).toEqual(['<2@x>', '<3@x>'])
  })
  it('cita el texto y no repite prefijos', () => {
    const r = prepararRespuesta(base, 'responder', propias)
    expect(r.texto).toContain('> Hola\n>> antes')
    expect(asuntoCon('Re', 'RE: Rv: Fwd: Sillas')).toBe('Re: Sillas')
    expect(asuntoCon('Fwd', 'Rebajas: hoy')).toBe('Fwd: Rebajas: hoy')
  })
  it('al reenviar no pone destinatarios ni hilo', () => {
    const r = prepararRespuesta(base, 'reenviar', propias)
    expect([...r.para, ...r.cc, ...r.referencias]).toEqual([])
    expect(r.texto).toContain('De: Irene <irene@x.example>')
  })
})

describe('direcciones escritas a mano', () => {
  it('acepta comas, puntos y coma y nombres con comas', () => {
    const r = analizarDestinatarios('a@x.example; "Gil, Andrés" <b@x.example>, c@x.example')
    expect(dirs(r.validas)).toEqual(['a@x.example', 'b@x.example', 'c@x.example'])
    expect(r.invalidas).toEqual([])
  })
  it('señala las que están mal', () => {
    expect(analizarDestinatarios('a@x.example, pepe, x@y').invalidas).toHaveLength(2)
  })
  it('ida y vuelta con nombres raros', () => {
    const t = formatearDireccion(d('b@x.example', 'Gil, "Andrés" <x>'))
    expect(dirs(analizarDestinatarios(t).validas)).toEqual(['b@x.example'])
  })
})
