import sanitizeHtml from 'sanitize-html'

/**
 * El saneado es la primera barrera, no la única. El resultado se muestra en un iframe
 * con sandbox (sin scripts y con origen opaco) y con su propia CSP, ver `cspCorreo`.
 */

const ETIQUETAS = [
  'a', 'abbr', 'address', 'article', 'aside', 'b', 'bdi', 'bdo', 'big', 'blockquote', 'br',
  'caption', 'center', 'cite', 'code', 'col', 'colgroup', 'dd', 'del', 'details', 'dfn', 'div',
  'dl', 'dt', 'em', 'figcaption', 'figure', 'font', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'header', 'hr', 'i', 'img', 'ins', 'kbd', 'li', 'main', 'mark', 'nav', 'ol', 'p', 'pre', 'q',
  's', 'samp', 'section', 'small', 'span', 'strike', 'strong', 'style', 'sub', 'summary', 'sup',
  'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'time', 'tr', 'tt', 'u', 'ul', 'var', 'wbr'
]

const DATA_IMAGEN = /^data:image\/(?:png|jpe?g|gif|webp);base64,/i
const REMOTA = /^(?:https?:)?\/\//i

export interface OpcionesSaneado {
  /** Devuelve la dirección interna de una imagen incrustada, o null si no existe. */
  resolverCid?: (cid: string) => string | null
  permitirRemotas?: boolean
  /** Añade el destino real junto a los enlaces que aparentan otro. */
  senalarEnganos?: boolean
}

export interface HtmlSaneado {
  html: string
  imagenesRemotas: boolean
  /** El correo trae sus propios colores, así que se muestra sobre papel blanco. */
  coloresPropios: boolean
}

export function enlacePermitido(href: string): string | null {
  // Los navegadores ignoran espacios y caracteres de control dentro del esquema.
  // eslint-disable-next-line no-control-regex
  const limpio = href.replace(/[\u0000-\u0020]+/g, (m, i) => (i === 0 ? '' : m.replace(/[^ ]/g, '')))
  let url: URL
  try {
    url = new URL(limpio)
  } catch {
    return null
  }
  if (url.protocol === 'mailto:') return url.href
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  // usuario@host solo sirve para disfrazar el destino.
  if (url.username || url.password) return null
  return url.href
}

const esPixel = (a: Record<string, string>) => {
  const n = (v?: string) => (v && /^\d+(px)?$/.test(v.trim()) ? parseInt(v, 10) : Infinity)
  return n(a.width) <= 2 || n(a.height) <= 2
}

export function sanearHtml(sucio: string, opciones: OpcionesSaneado = {}): HtmlSaneado {
  const { resolverCid = () => null, permitirRemotas = false, senalarEnganos = true } = opciones
  let imagenesRemotas = /url\(\s*['"]?\s*(?:https?:)?\/\//i.test(sucio)

  const html = sanitizeHtml(sucio, {
    allowedTags: ETIQUETAS,
    // <style> se conserva porque casi todo boletín lo necesita. La CSP impide que cargue nada.
    allowVulnerableTags: true,
    nonTextTags: ['script', 'textarea', 'option', 'noscript', 'title', 'template', 'svg', 'math', 'object'],
    allowedAttributes: {
      '*': ['style', 'class', 'align', 'valign', 'bgcolor', 'dir', 'lang', 'title', 'width', 'height', 'background'],
      a: ['href', 'target', 'rel', 'name'],
      img: ['src', 'alt', 'border', 'data-bloqueada'],
      font: ['color', 'face', 'size'],
      table: ['border', 'cellpadding', 'cellspacing'],
      td: ['colspan', 'rowspan', 'nowrap'],
      th: ['colspan', 'rowspan', 'nowrap', 'scope'],
      ol: ['start', 'type'],
      col: ['span'],
      colgroup: ['span'],
      time: ['datetime']
    },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowedSchemesByTag: { img: ['http', 'https', 'data', 'sobre-mail', 'cid'] },
    allowProtocolRelative: false,
    parseStyleAttributes: false,
    transformTags: {
      body: (_t, a) => ({
        tagName: 'div',
        attribs: {
          ...(a.class ? { class: a.class } : {}),
          ...(a.bgcolor ? { bgcolor: a.bgcolor } : {}),
          style: `${a.bgcolor ? `background-color:${a.bgcolor.replace(/[^#\w]/g, '')};` : ''}${a.style ?? ''}`
        }
      }),
      a: (tagName, a) => {
        const { href, ...resto } = a
        const destino = href ? enlacePermitido(href) : null
        return {
          tagName,
          attribs: destino
            ? { ...resto, href: destino, target: '_blank', rel: 'noopener noreferrer' }
            : (resto as Record<string, string>)
        }
      },
      img: (tagName, a) => {
        const src = (a.src ?? '').trim()
        const { src: _, ...resto } = a
        if (/^cid:/i.test(src)) {
          let cid = src.slice(4)
          try {
            cid = decodeURIComponent(cid)
          } catch {
            /* se usa tal cual */
          }
          const interna = resolverCid(cid)
          return { tagName, attribs: (interna ? { ...resto, src: interna } : resto) as Record<string, string> }
        }
        if (DATA_IMAGEN.test(src)) return { tagName, attribs: { ...resto, src } }
        if (REMOTA.test(src)) {
          // Los píxeles de seguimiento no se cargan ni cuando se aceptan las imágenes.
          if (esPixel(a)) return { tagName, attribs: {} }
          imagenesRemotas = true
          if (permitirRemotas) {
            return { tagName, attribs: { ...resto, src: src.startsWith('//') ? `https:${src}` : src } }
          }
          return { tagName, attribs: { ...resto, 'data-bloqueada': '' } }
        }
        return { tagName, attribs: resto as Record<string, string> }
      }
    },
    exclusiveFilter: (f) =>
      f.tag === 'img' && !f.attribs.src && !('data-bloqueada' in f.attribs) && !f.attribs.alt
  })

  return {
    html: senalarEnganos ? senalarEnlacesEnganosos(html) : html,
    imagenesRemotas,
    coloresPropios: /bgcolor|background(?:-color)?\s*[:=]|[^-]color\s*[:=]|<style/i.test(html)
  }
}

const PARECE_DIRECCION = /^(?:https?:\/\/)?((?:[a-z0-9\u00a1-\uffff-]+\.)+[a-z\u00a1-\uffff]{2,})(?::\d+)?(?:[/?#]\S*)?$/i

/**
 * Si el texto de un enlace parece una dirección web distinta de la que abre, lo dice al lado.
 * Trabaja sobre HTML ya saneado, donde los atributos no contienen «>» sin escapar.
 */
function senalarEnlacesEnganosos(html: string): string {
  return html.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (todo, atributos: string, dentro: string) => {
    const href = /\bhref="([^"]*)"/i.exec(atributos)?.[1]
    const visible = dentro
      .replace(/<[^>]*>/g, '')
      .replace(/&nbsp;|\u200b/g, ' ')
      .replace(/&amp;/g, '&')
      .trim()
    const anfitrion = PARECE_DIRECCION.exec(visible)?.[1]
    if (!href || !anfitrion) return todo
    let real: string
    let dicho: string
    try {
      real = new URL(href.replace(/&amp;/g, '&')).hostname.replace(/^www\./, '')
      dicho = new URL(`https://${anfitrion}`).hostname.replace(/^www\./, '')
    } catch {
      return todo
    }
    if (!real || real === dicho || real.endsWith(`.${dicho}`) || dicho.endsWith(`.${real}`)) return todo
    return `${todo}<span class="sobre-aviso"> [en realidad abre ${escapar(real)}]</span>`
  })
}

export const escapar = (t: string) =>
  t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Texto plano a HTML: todo escapado, con enlaces y citas atenuadas. */
export function textoAHtml(texto: string): string {
  const enlazar = (linea: string) => {
    let salida = ''
    let fin = 0
    for (const m of linea.matchAll(/https?:\/\/[^\s<>"]+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gi)) {
      const bruto = m[0].replace(/[.,;:!?)\]]+$/, '')
      const destino = enlacePermitido(/^https?:/i.test(bruto) ? bruto : `mailto:${bruto}`)
      salida += escapar(linea.slice(fin, m.index))
      salida += destino
        ? `<a href="${escapar(destino)}" target="_blank" rel="noopener noreferrer">${escapar(bruto)}</a>`
        : escapar(bruto)
      fin = m.index + bruto.length
    }
    return salida + escapar(linea.slice(fin))
  }
  const lineas = texto.replace(/\r\n?/g, '\n').trimEnd().split('\n')
  const html = lineas
    .map((l) => (l.startsWith('>') ? `<span class="sobre-cita">${enlazar(l)}</span>` : enlazar(l)))
    .join('\n')
  return `<div class="sobre-texto">${html}</div>`
}

export function cspCorreo(permitirRemotas: boolean): string {
  return [
    "default-src 'none'",
    `img-src sobre-mail: data:${permitirRemotas ? ' https: http:' : ''}`,
    "style-src 'unsafe-inline'",
    "base-uri 'none'",
    "form-action 'none'",
    'sandbox allow-popups allow-popups-to-escape-sandbox'
  ].join('; ')
}

const ESTILO_BASE = `
html { font: 15px/1.6 "Segoe UI Variable Text", "Segoe UI", system-ui, "Noto Sans", sans-serif; }
body { margin: 0; padding: 4px 32px 40px; overflow-wrap: break-word; }
img { max-width: 100%; }
img[data-bloqueada] { outline: 1px dashed currentColor; outline-offset: -1px; opacity: .55; font-size: 12px; min-height: 20px; box-sizing: border-box; }
pre { white-space: pre-wrap; }
blockquote { margin: 1em 0; padding-left: 1em; border-left: 2px solid color-mix(in srgb, currentColor 25%, transparent); }
.sobre-texto { white-space: pre-wrap; overflow-wrap: anywhere; max-width: 74ch; }
.sobre-aviso { font-size: .85em; font-weight: 600; color: light-dark(#a32a1c, #ff9c8c); }
.sobre-cita { color: light-dark(#585d70, #9da2b5); }
:focus-visible { outline: 2px solid light-dark(#4340c0, #a5a9ff); outline-offset: 2px; }
@media (max-width: 559px) { body { padding-inline: 22px; } }
`
const ESTILO_TEMA = `
:root { color-scheme: light dark; }
body { background: light-dark(#ffffff, #1d1f27); color: light-dark(#191b26, #e6e8f0); }
a { color: light-dark(#4340c0, #a5a9ff); }
`
const ESTILO_PAPEL = `
:root { color-scheme: light; }
body { background: #ffffff; color: #191b26; padding-top: 20px; }
a { color: #4340c0; }
`

export function documentoCorreo(cuerpo: string, coloresPropios: boolean): string {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><style>${ESTILO_BASE}${
    coloresPropios ? ESTILO_PAPEL : ESTILO_TEMA
  }</style></head><body>${cuerpo}</body></html>`
}
