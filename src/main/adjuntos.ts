import type { Previsualizacion } from '../compartido/tipos'

/** Tipos que Windows o Linux pueden ejecutar, o que instalan o esconden algo ejecutable. */
const PELIGROSAS = new Set(
  ('exe com bat cmd msi msix msixbundle appx appxbundle appinstaller scr pif cpl hta js jse mjs vbs vbe ws wsf wsh ps1 ps1xml psm1 psd1 psc1 ' +
    'msh msp mst reg lnk url scf inf ins isp jar jnlp gadget application chm hlp vb sct shb shs dll sys ocx drv ' +
    'iso img vhd vhdx one library-ms search-ms settingcontent-ms diagcab xll wll docm dotm xlsm xltm xlam pptm potm ppam ppsm sldm ' +
    'sh bash zsh csh run bin appimage deb rpm desktop flatpakref flatpak snap py pyw pyz pl rb php htm html xhtml shtml svg mht mhtml action workflow command')
    .split(' ')
)

const RESERVADOS = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i

export function nombreSeguro(bruto: string | undefined | null, respaldo = 'adjunto'): string {
  let n = (bruto ?? '')
    .normalize('NFC')
    // Controles, marcas invisibles y cambios de dirección (informe‮xcod.exe).
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, '')
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '')
  if (!n || /^_+$/.test(n)) n = respaldo
  if (RESERVADOS.test(n)) n = `_${n}`
  if (n.length > 150) {
    const punto = n.lastIndexOf('.')
    const ext = punto > 0 && n.length - punto <= 16 ? n.slice(punto) : ''
    n = n.slice(0, 150 - ext.length).replace(/[. ]+$/, '') + ext
  }
  return n
}

export function esPeligroso(nombre: string): boolean {
  const ext = nombreSeguro(nombre).split('.').slice(1).pop()?.toLowerCase()
  return ext !== undefined && PELIGROSAS.has(ext)
}

const firma = (b: Uint8Array, ...bytes: number[]) => bytes.every((v, i) => b[i] === v)

/** Decide por el contenido, no por lo que declara el correo. */
export function tipoReal(b: Uint8Array): { tipo: string; previsualizacion: Previsualizacion } | null {
  if (firma(b, 0x89, 0x50, 0x4e, 0x47)) return { tipo: 'image/png', previsualizacion: 'imagen' }
  if (firma(b, 0xff, 0xd8, 0xff)) return { tipo: 'image/jpeg', previsualizacion: 'imagen' }
  if (firma(b, 0x47, 0x49, 0x46, 0x38)) return { tipo: 'image/gif', previsualizacion: 'imagen' }
  if (firma(b, 0x52, 0x49, 0x46, 0x46) && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50)
    return { tipo: 'image/webp', previsualizacion: 'imagen' }
  if (firma(b, 0x25, 0x50, 0x44, 0x46, 0x2d)) return { tipo: 'application/pdf', previsualizacion: 'pdf' }
  return null
}
