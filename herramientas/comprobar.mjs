// Prueba la app compilada de principio a fin en modo demo, con un perfil temporal.
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron } from 'playwright-core'

const dir = mkdtempSync(join(tmpdir(), 'sobre-'))
const abrir = async () => {
  const app = await _electron.launch({ args: ['.', '--demo', `--user-data-dir=${join(dir, 'perfil')}`] })
  const p = await app.firstWindow()
  p.setDefaultTimeout(8000)
  await p.locator('.fila').first().waitFor()
  // Se sustituye lo que saldría de la app: navegador y diálogos del sistema.
  await app.evaluate(({ shell, dialog }) => {
    globalThis.abiertos = []
    globalThis.respuestas = { aviso: 0, guardar: '', elegir: [] }
    globalThis.avisos = 0
    shell.openExternal = async (u) => void globalThis.abiertos.push(u)
    dialog.showMessageBox = async () => (globalThis.avisos++, { response: globalThis.respuestas.aviso })
    dialog.showSaveDialog = async () => ({ canceled: !globalThis.respuestas.guardar, filePath: globalThis.respuestas.guardar })
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: globalThis.respuestas.elegir })
  })
  return { app, p }
}
const prueba = async (nombre, fn) => {
  try {
    await fn()
    console.log('bien ', nombre)
  } catch (e) {
    process.exitCode = 1
    console.log('FALLA', nombre, '\n     ', String(e.message).split('\n').slice(0, 6).join('\n      '))
  }
}

let { app, p } = await abrir()
const red = []
p.on('request', (r) => /^https?:/.test(r.url()) && red.push(r.url()))
const correo = async (t) => {
  await p.locator('.fila', { hasText: t }).first().click()
  await p.locator('iframe').waitFor()
  const marco = p.frameLocator('iframe')
  await marco.locator('body').waitFor()
  return marco
}
const boton = (n) => p.getByRole('button', { name: n, exact: true })
const responder = (r) => app.evaluate((_, r) => void Object.assign(globalThis.respuestas, r), r)

await prueba('la interfaz no tiene acceso a Node ni a ipcRenderer', async () => {
  assert.deepEqual(await p.evaluate(() => [typeof require, typeof process, typeof window.ipcRenderer]), ['undefined', 'undefined', 'undefined'])
})
await prueba('el IPC rechaza datos no válidos', async () => {
  const r = await p.evaluate(async () => {
    const intentar = (x) => x.then(() => 'aceptado', (e) => e.message)
    return [
      await intentar(window.sobre.abrir(-1)),
      await intentar(window.sobre.abrir('1; drop')),
      await intentar(window.sobre.listar({ carpeta: '../x', cuentaId: null, desde: null, limite: 5 })),
      await intentar(window.sobre.guardarAdjunto(1, -3))
    ]
  })
  assert.deepEqual(r, Array(4).fill('Algún dato no es válido. Revísalo.'))
})
await prueba('un correo hostil queda inerte', async () => {
  const m = await correo('URGENTE')
  assert.equal(await m.locator('script, form, input, button, iframe, [onclick], [onerror], a[href^="javascript"]').count(), 0)
  assert.match(await m.locator('body').innerText(), /en realidad abre acceso-seguro/)
  assert.equal(await p.locator('iframe').getAttribute('sandbox'), 'allow-popups allow-popups-to-escape-sandbox')
})
await prueba('un enlace enseña su destino y abre el navegador del sistema', async () => {
  const a = p.frameLocator('iframe').locator('a[href]').first()
  await a.hover()
  await p.locator('.destino', { hasText: 'http://acceso-seguro.banco-norte.verificacion.example/login' }).waitFor()
  await a.click()
  await p.waitForTimeout(300)
  assert.deepEqual(await app.evaluate(() => globalThis.abiertos), ['http://acceso-seguro.banco-norte.verificacion.example/login'])
  assert.equal(app.windows().length, 1)
})
await prueba('guardar un .exe avisa antes y deja la marca de internet', async () => {
  const ruta = join(dir, 'guardado.exe')
  await responder({ aviso: 0, guardar: ruta })
  await p.getByRole('button', { name: /^Guardar extracto/ }).click()
  await p.waitForTimeout(300)
  assert.equal(await app.evaluate(() => globalThis.avisos), 1)
  assert.equal(existsSync(ruta), false)
  await responder({ aviso: 1 })
  await p.getByRole('button', { name: /^Guardar extracto/ }).click()
  await p.getByText('Adjunto guardado').waitFor()
  assert.equal(existsSync(ruta), true)
  if (process.platform === 'win32') assert.match(readFileSync(`${ruta}:Zone.Identifier`, 'utf8'), /ZoneId=3/)
})
await prueba('las imágenes remotas solo se cargan al pedirlas, y el píxel nunca', async () => {
  red.length = 0
  const m = await correo('Qué oye un hayedo')
  await p.waitForTimeout(300)
  assert.deepEqual(red, [])
  await boton('Cargar imágenes').click()
  await m.locator('img[src^="https"]').first().waitFor()
  await p.waitForTimeout(500)
  assert.ok(red.length >= 3 && red.every((u) => u.startsWith('https://imagenes.')), red.join())
  await correo('Sillas para')
  await correo('Qué oye un hayedo')
  await boton('Cargar imágenes').waitFor()
})
await prueba('los atajos funcionan con el foco dentro del correo', async () => {
  const m = await correo('Sillas para')
  await m.locator('body').click({ position: { x: 300, y: 60 } })
  // Las teclas de Playwright no pasan por before-input-event; estas siguen el camino de un teclado real.
  await app.evaluate(({ BrowserWindow }) => {
    const c = BrowserWindow.getAllWindows()[0].webContents
    if (!c.focusedFrame?.url.startsWith('sobre-mail:')) throw new Error('el foco no está en el correo')
    for (const type of ['keyDown', 'char', 'keyUp']) c.sendInputEvent({ type, keyCode: 'j' })
  })
  await p.locator('.datos h1', { hasText: 'hayedo' }).waitFor()
})
await prueba('abrir un correo lo marca como leído', async () => {
  await correo('Factura 2026/1184')
  await p.locator('.fila[data-nuevo="false"]', { hasText: 'Factura 2026/1184' }).waitFor()
})
await prueba('cerrar un mensaje sin tocar no deja borrador', async () => {
  await p.locator('.entrada', { hasText: 'Recibidos' }).focus()
  await p.keyboard.press('n')
  await p.locator('textarea').waitFor()
  await p.keyboard.press('Escape')
  await p.locator('textarea').waitFor({ state: 'detached' })
  assert.equal(await p.getByTitle('Borradores').count(), 0)
})
await prueba('se adjunta eligiendo y arrastrando', async () => {
  const uno = join(dir, 'elegido.txt'), dos = join(dir, 'arrastrado.txt')
  writeFileSync(uno, 'uno'); writeFileSync(dos, 'dos')
  await correo('Sillas para')
  await boton('Responder a todos').click()
  await p.locator('textarea').waitFor()
  await responder({ elegir: [uno] })
  await boton('Adjuntar').click()
  await p.locator('.redaccion .nombre', { hasText: 'elegido.txt' }).waitFor()
  const cdp = await p.context().newCDPSession(p)
  const c = await p.locator('textarea').boundingBox()
  for (const type of ['dragEnter', 'dragOver', 'drop'])
    await cdp.send('Input.dispatchDragEvent', { type, x: c.x + 50, y: c.y + 30, data: { items: [], files: [dos], dragOperationsMask: 1 } })
  await p.locator('.redaccion .nombre', { hasText: 'arrastrado.txt' }).waitFor()
})
await prueba('no se envía a una dirección mal escrita', async () => {
  await p.getByLabel('CCO').fill('pepe')
  await boton('Enviar').click()
  await p.getByText('Revisa esta dirección: pepe').waitFor()
  await p.getByLabel('CCO').fill('')
})
await prueba('cerrar la ventana a media frase no pierde el texto', async () => {
  await p.locator('textarea').focus()
  await p.keyboard.type('Texto a medias')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()).catch(() => {})
  await app.waitForEvent('close').catch(() => {})
  ;({ app, p } = await abrir())
  await p.getByTitle('Borradores').click()
  await p.locator('.fila', { hasText: 'Irene Campos' }).click()
  assert.match(await p.locator('textarea').inputValue(), /Texto a medias/)
  assert.equal(await p.locator('.redaccion .nombre').count(), 2)
})
await prueba('el envío pasa a Enviados con adjuntos y borra el borrador', async () => {
  await p.locator('textarea').focus()
  await p.keyboard.press('Control+Enter')
  await p.getByText('Mensaje enviado').waitFor()
  assert.equal(await p.getByTitle('Borradores').count(), 0)
  await p.getByTitle('Enviados').click()
  const f = p.locator('.fila').first()
  await f.filter({ hasText: 'Con adjuntos' }).waitFor()
  await f.click()
  await p.locator('.adjuntos .nombre', { hasText: 'arrastrado.txt' }).waitFor()
})
await prueba('eliminar quita el correo y abre el siguiente', async () => {
  await p.getByTitle('Recibidos').click()
  await p.locator('.fila').first().click()
  const antes = await p.locator('.datos h1').innerText()
  await boton('Eliminar').click()
  await p.getByText('Movido a la papelera').waitFor()
  assert.notEqual(await p.locator('.datos h1').innerText(), antes)
})
await prueba('Spam y Papelera enseñan lo suyo y devuelven correos', async () => {
  const entrar = (n) => p.getByRole('button', { name: n }).first().click()
  await entrar(/^Papelera$/)
  await p.locator('.fila', { hasText: 'feria de otoño' }).click()
  assert.equal(await boton('Eliminar').count(), 0)
  await entrar(/^Spam$/)
  await p.locator('.fila', { hasText: 'presupuesto' }).or(p.locator('.fila', { hasText: 'Presupuesto que pedisteis' })).first().click()
  if (process.env.CAPTURA) await p.screenshot({ path: process.env.CAPTURA })
  await boton('No es spam').click()
  await entrar(/^Recibidos/)
  await p.locator('.fila', { hasText: 'Presupuesto que pedisteis' }).waitFor()
})
await prueba('la búsqueda filtra sin acentos y Escape la quita', async () => {
  await p.getByRole('button', { name: /^Recibidos/ }).first().click()
  const antes = await p.locator('.fila').count()
  await app.evaluate(({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    for (const type of ['keyDown', 'keyUp']) wc.sendInputEvent({ type, keyCode: 'F', modifiers: ['control'] })
  })
  await p.locator('input[type=search]:focus').waitFor()
  await p.keyboard.type('montana domingo')
  await p.getByText('No hay más resultados.').waitFor()
  await p.locator('.fila', { hasText: 'Club de Montaña' }).first().waitFor()
  const filas = await p.locator('.fila').allTextContents()
  assert(filas.length > 0 && filas.every((f) => /Club de Montaña/.test(f)), JSON.stringify(filas.map((f) => f.slice(0, 60))))
  await p.keyboard.press('Escape')
  await p.waitForFunction((n) => document.querySelectorAll('.fila').length >= n, antes)
  await p.getByRole('searchbox').fill('zzzz')
  await p.getByText('No hay resultados para «zzzz».').waitFor()
  await p.getByRole('searchbox').fill('')
})
await prueba('reenviar conserva el diseño y sus imágenes, y se puede pasar a texto', async () => {
  const ancho = (w) => app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setSize(w, 820), w)
  await ancho(1640)
  const preparar = async () => {
    await correo('Fotos del puente')
    await boton('Reenviar').click()
    const marco = p.frameLocator('.original iframe')
    await marco.getByText('Por fin las paso').waitFor()
    await marco.locator('img').first().evaluate((i) => i.decode())
    assert(await marco.locator('img').first().evaluate((i) => i.naturalWidth) > 500)
  }
  await preparar()
  if (process.env.CAPTURA) await p.screenshot({ path: process.env.CAPTURA.replace('.png', '-reenvio.png') })
  await p.getByLabel('Texto del mensaje').fill('Mira qué fotos')
  await p.getByLabel('Para', { exact: true }).fill('ana@correo.example')
  await boton('Enviar').click()
  await p.getByText('Mensaje enviado').waitFor()
  await p.getByRole('button', { name: /^Enviados/ }).first().click()
  const m = await correo('Fwd: Fotos del puente')
  await m.getByText('Mira qué fotos').waitFor()
  assert(await m.locator('img').first().evaluate((i) => i.decode().then(() => i.naturalWidth)) > 500)
  await p.getByRole('button', { name: /^Recibidos/ }).first().click()
  await preparar()
  await boton('Pasar a texto').click()
  await p.locator('.original').waitFor({ state: 'detached' })
  assert.match(await p.getByLabel('Texto del mensaje').inputValue(), /Mensaje reenviado[\s\S]*Por fin las paso/)
  await boton('Descartar').click()
  await p.getByRole('button', { name: 'Descartar' }).first().click()
  await ancho(1280)
})
await app.close()
