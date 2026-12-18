import { app, BrowserWindow, Menu, nativeTheme, net, powerMonitor, protocol, safeStorage, session, shell, type WebFrameMain } from 'electron'
import { join, normalize, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Evento } from '../compartido/tipos'
import { tipoReal } from './adjuntos'
import { Almacen } from './almacen'
import { ServicioImap, type Boveda } from './correo/servicio'
import { paisaje } from './demo/dibujos'
import { ServicioDemo } from './demo/servicio'
import icono from '../../recursos/icono.png?asset'
import { crearAvisos } from './avisos'
import { registrarIpc } from './ipc'
import { cspCorreo, documentoCorreo, enlacePermitido, sanearHtml, textoAHtml } from './sanear'
import { ErrorVisible } from './servicio'

const DEV = !app.isPackaged ? process.env.ELECTRON_RENDERER_URL : undefined
const ORIGEN = DEV ? new URL(DEV).origin : 'sobre://app'
const DEMO = process.argv.includes('--demo')
const RAIZ = join(__dirname, '../renderer')

const CSP_INTERFAZ = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "font-src 'self'", "img-src 'self' sobre-mail:",
  "worker-src 'self'", "connect-src 'self'", 'frame-src sobre-mail:', "base-uri 'none'", "form-action 'none'",
  "frame-ancestors 'none'", "object-src 'none'"
].join('; ')

app.enableSandbox()
if (!app.requestSingleInstanceLock()) app.quit()

protocol.registerSchemesAsPrivileged([
  { scheme: 'sobre', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  { scheme: 'sobre-mail', privileges: { standard: true, secure: true } }
])

// Al desarrollar se usa otro: si no, Windows asocia a la app instalada el icono de Electron.
const ID = app.isPackaged ? 'com.appsbys.sobre' : 'com.appsbys.sobre.desarrollo'
let ventana: BrowserWindow | null = null
const emitir = (e: Evento) => ventana?.webContents.send('sobre:evento', e)

const esInterfaz = (marco: WebFrameMain | null) =>
  !!marco && !!ventana && marco === ventana.webContents.mainFrame && marco.url.startsWith(`${ORIGEN}/`)

function abrirEnlace(bruto: string) {
  const url = enlacePermitido(bruto)
  if (!url) return
  if (url.startsWith('mailto:')) {
    const u = new URL(url)
    const campo = (n: string) => u.searchParams.get(n) ?? ''
    let para = u.pathname
    try {
      para = decodeURIComponent(para)
    } catch {
      /* se deja como está */
    }
    emitir({ tipo: 'mailto', para, asunto: campo('subject'), texto: campo('body') })
  } else void shell.openExternal(url)
}

const FONDO = { claro: '#ffffff', oscuro: '#1d1f27' }
const barra = () =>
  nativeTheme.shouldUseDarkColors
    ? { color: FONDO.oscuro, symbolColor: '#e6e8f0', height: 43 }
    : { color: FONDO.claro, symbolColor: '#191b26', height: 43 }

function crearVentana() {
  ventana = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 600,
    show: false,
    title: 'Sobre',
    icon: icono,
    backgroundColor: nativeTheme.shouldUseDarkColors ? FONDO.oscuro : FONDO.claro,
    titleBarStyle: 'hidden',
    titleBarOverlay: barra(),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false
    }
  })
  // Sin esto, la barra de tareas puede enseñar un icono que Windows recuerde de antes.
  if (process.platform === 'win32' && app.isPackaged)
    ventana.setAppDetails({
      appId: ID, appIconPath: process.execPath, appIconIndex: 0,
      relaunchCommand: `"${process.execPath}"`, relaunchDisplayName: 'Sobre'
    })
  const wc = ventana.webContents
  wc.setWindowOpenHandler(({ url }) => {
    abrirEnlace(url)
    return { action: 'deny' }
  })
  wc.on('will-frame-navigate', (e) => {
    if (!e.isMainFrame && /^sobre-mail:\/\/(mensaje|borrador)\//.test(e.url)) return
    if (DEV && e.isMainFrame && e.url.startsWith(ORIGEN)) return
    e.preventDefault()
  })
  wc.on('will-attach-webview', (e) => e.preventDefault())
  wc.on('update-target-url', (_e, url) => emitir({ tipo: 'enlace', url: enlacePermitido(url) ?? '' }))
  // Con el foco dentro del correo, la interfaz no recibe el teclado: se le reenvían las teclas sueltas.
  wc.on('before-input-event', (_e, t) => {
    if (t.type === 'keyDown' && t.control && !t.alt && t.key.toLowerCase() === 'f') emitir({ tipo: 'tecla', tecla: '/' })
    if (t.type === 'keyDown' && !t.control && !t.alt && !t.meta && wc.focusedFrame && wc.focusedFrame !== wc.mainFrame)
      emitir({ tipo: 'tecla', tecla: t.key })
  })
  ventana.once('ready-to-show', () => ventana?.show())
  ventana.on('closed', () => (ventana = null))
  void ventana.loadURL(DEV ? `${DEV}/index.html` : 'sobre://app/index.html')
}

function servirProtocolos(almacen: Almacen, demo: boolean) {
  protocol.handle('sobre', async (pet) => {
    const url = new URL(pet.url)
    const ruta = normalize(join(RAIZ, decodeURIComponent(url.pathname)))
    if (url.host !== 'app' || !ruta.startsWith(RAIZ + sep)) return new Response(null, { status: 404 })
    const r = await net.fetch(pathToFileURL(ruta).href).catch(() => null)
    if (!r) return new Response(null, { status: 404 })
    const cab = new Headers(r.headers)
    if (/\.m?js$/.test(ruta)) cab.set('Content-Type', 'text/javascript')
    cab.set('Content-Security-Policy', CSP_INTERFAZ)
    cab.set('X-Content-Type-Options', 'nosniff')
    return new Response(r.body, { headers: cab })
  })

  protocol.handle('sobre-mail', (pet) => {
    const url = new URL(pet.url)
    const [a, b] = url.pathname.split('/').filter(Boolean).map(Number)
    const comunes = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' }

    if (url.host === 'mensaje' && a) {
      const c = almacen.cuerpo(a)
      if (!c) return new Response(null, { status: 404 })
      const remotas = url.searchParams.get('imagenes') === '1'
      const s = c.html
        ? sanearHtml(c.html, {
            permitirRemotas: remotas,
            resolverCid: (cid) => {
              const i = c.cids.get(cid.toLowerCase())
              return i === undefined ? null : `sobre-mail://parte/${a}/${i}`
            }
          })
        : { html: textoAHtml(c.texto), coloresPropios: false }
      return new Response(documentoCorreo(s.html, s.coloresPropios), {
        headers: {
          ...comunes,
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': cspCorreo(remotas),
          'X-DNS-Prefetch-Control': 'off'
        }
      })
    }
    if (url.host === 'borrador' && a) {
      const html = almacen.borrador(a)?.html
      if (!html) return new Response(null, { status: 404 })
      const cids = new Map(almacen.contenidoAdjuntos(a).filter((x) => x.cid).map((x) => [x.cid!, x.id]))
      const s = sanearHtml(html, {
        resolverCid: (cid) => (cids.has(cid) ? `sobre-mail://incrustada/${a}/${cids.get(cid)}` : null)
      })
      return new Response(documentoCorreo(s.html, s.coloresPropios), {
        headers: { ...comunes, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': cspCorreo(false), 'X-DNS-Prefetch-Control': 'off' }
      })
    }
    if ((url.host === 'parte' || url.host === 'incrustada') && a && b !== undefined) {
      const parte = url.host === 'parte' ? almacen.adjunto(a, b)?.contenido : almacen.incrustada(a, b)
      const real = parte && tipoReal(parte)
      if (real?.previsualizacion !== 'imagen') return new Response(null, { status: 404 })
      return new Response(new Uint8Array(parte!), {
        headers: { ...comunes, 'Content-Type': real.tipo, 'Content-Security-Policy': "default-src 'none'; sandbox" }
      })
    }
    return new Response(null, { status: 404 })
  })

  if (demo) {
    // En la demo nada sale a la red: las imágenes «remotas» se dibujan aquí.
    protocol.handle('https', (pet) => {
      const n = Number(new URL(pet.url).pathname.split('/')[1]) || 0
      return new Response(new Uint8Array(paisaje(1200, 620, n)), { headers: { 'Content-Type': 'image/png' } })
    })
  }
}

function cerrarSesionWeb() {
  const s = session.defaultSession
  s.setPermissionRequestHandler((_w, _p, responder) => responder(false))
  s.setPermissionCheckHandler(() => false)
  s.on('will-download', (e) => e.preventDefault())
  // De la red solo pueden venir imágenes, sin cookies ni referencia.
  s.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (d, r) =>
    r({ cancel: !(d.resourceType === 'image' || (DEV && new URL(d.url).host === new URL(DEV).host)) })
  )
  s.webRequest.onBeforeSendHeaders({ urls: ['http://*/*', 'https://*/*'] }, (d, r) => {
    const h = { ...d.requestHeaders }
    for (const k of Object.keys(h)) if (/^(?:cookie|referer)$/i.test(k)) delete h[k]
    r({ requestHeaders: h })
  })
  s.webRequest.onHeadersReceived({ urls: ['http://*/*', 'https://*/*'] }, (d, r) => {
    const h = { ...d.responseHeaders }
    for (const k of Object.keys(h)) if (/^set-cookie$/i.test(k)) delete h[k]
    r({ responseHeaders: h })
  })
}

const boveda: Boveda = {
  cifrar(texto) {
    // En Linux sin llavero, safeStorage cae a una clave fija que no protege nada: mejor no guardar.
    const insegura = process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text'
    if (!safeStorage.isEncryptionAvailable() || insegura)
      throw new ErrorVisible('El sistema no ofrece un almacén seguro de contraseñas. En Linux, instala GNOME Keyring o KWallet.')
    return safeStorage.encryptString(texto)
  },
  descifrar: (datos) => safeStorage.decryptString(Buffer.from(datos))
}

function cambiarModo(demo: boolean) {
  app.relaunch({ args: [...process.argv.slice(1).filter((a) => a !== '--demo'), ...(demo ? ['--demo'] : [])] })
  app.quit()
}

app.on('second-instance', () => {
  if (ventana?.isMinimized()) ventana.restore()
  ventana?.focus()
})
app.on('window-all-closed', () => app.quit())

void app.whenReady().then(async () => {
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null)
  app.setAppUserModelId(ID)
  cerrarSesionWeb()

  const almacen = new Almacen(join(app.getPath('userData'), DEMO ? 'demo.sqlite' : 'sobre.sqlite'))
  const avisar = (tipo: 'estado' | 'mensajes') => emitir({ tipo })
  let servicio: ServicioDemo | ServicioImap
  if (DEMO) {
    servicio = new ServicioDemo(almacen, avisar)
    await servicio.preparar()
  } else {
    const real = (servicio = new ServicioImap(almacen, boveda, avisar, {
      alLlegar: crearAvisos(() => ventana, emitir),
      abrirNavegador: (url) => void shell.openExternal(url)
    }))
    real.arrancar()
    powerMonitor.on('resume', () => real.reconectar())
    app.on('will-quit', () => {
      real.cerrar()
      almacen.cerrar()
    })
  }

  servirProtocolos(almacen, servicio.demo)
  registrarIpc(() => ventana, almacen, servicio, esInterfaz, () => emitir({ tipo: 'estado' }), cambiarModo)
  nativeTheme.on('updated', () => ventana?.setTitleBarOverlay(barra()))
  crearVentana()
})
