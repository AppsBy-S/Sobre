// Abre la app compilada en modo demo, la recorre y guarda capturas en claro y oscuro.
// Uso: npm run build && node herramientas/capturas.mjs [carpeta]
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron } from 'playwright-core'

const salida = resolve(process.argv[2] ?? 'capturas')
mkdirSync(salida, { recursive: true })
const app = await _electron.launch({ colorScheme: null, args: ['.', '--demo', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'sobre-'))}`] })
const p = await app.firstWindow()
const errores = []
p.on('console', (m) => ['error', 'warning'].includes(m.type()) && errores.push(m.text()))
p.on('pageerror', (e) => errores.push(String(e)))

const tema = (t) => app.evaluate(({ nativeTheme }, t) => void (nativeTheme.themeSource = t), t)
const tamano = (w, h) => app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [w, h])
const foto = async (nombre) => {
  for (const t of ['light', 'dark']) {
    await tema(t)
    await p.waitForTimeout(250)
    await p.screenshot({ path: join(salida, `${nombre}-${t === 'light' ? 'claro' : 'oscuro'}.png`) })
  }
}
const correo = async (texto) => {
  await p.locator('.fila', { hasText: texto }).first().click()
  await p.locator('.datos h1').waitFor()
  await p.waitForTimeout(350)
}
const boton = (n) => p.getByRole('button', { name: n, exact: true })
const simular = async (n) => {
  await p.getByRole('button', { name: /^Modo demo/ }).click()
  await p.getByLabel(n).click()
  await p.keyboard.press('Escape')
  await p.waitForTimeout(250)
}

await p.locator('.fila').first().waitFor()
await tamano(1360, 820)
// Ventana completa, con los botones del sistema, que no salen en las capturas de página.
for (const t of ['light', 'dark']) {
  await tema(t)
  await p.waitForTimeout(400)
  const url = await app.evaluate(async ({ desktopCapturer, BrowserWindow }) => {
    const id = BrowserWindow.getAllWindows()[0].getMediaSourceId().split(':')[1]
    const todas = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 1700, height: 1030 } })
    return todas.find((s) => s.id.split(':')[1] === id)?.thumbnail.toDataURL() ?? ''
  })
  if (url) writeFileSync(join(salida, `00-ventana-${t === 'light' ? 'claro' : 'oscuro'}.png`), Buffer.from(url.split(',')[1], 'base64'))
}
await foto('01-bandeja')
await correo('Qué oye un hayedo'); await foto('02-boletin-bloqueado')
await boton('Cargar imágenes').click(); await p.waitForTimeout(600); await foto('03-boletin-con-imagenes')
await correo('Sillas para la cafetería'); await foto('04-texto-plano')
await boton('Responder a todos').click(); await p.locator('textarea').waitFor()
await p.keyboard.type('Hola, Irene:\n\nSí, llegamos con el respaldo a 82 cm.')
await foto('05-responder')
await tamano(1920, 1000); await foto('06-responder-ancha')
await tamano(960, 600); await foto('07-responder-minima')
await tamano(1360, 820)
await simular('Fallo al enviar')
await boton('Enviar').click(); await p.locator('.redaccion .banda.error').waitFor(); await foto('08-envio-fallido')
await boton('Cerrar').click(); await p.waitForTimeout(300)
await p.getByTitle('Borradores').click(); await foto('09-borradores')
await p.getByTitle('Recibidos').click()
await simular('Fallo al enviar')
await correo('Fotos del puente'); await foto('10-imagen-incrustada')
await p.getByRole('button', { name: 'Ver camino de subida.png' }).click(); await p.waitForTimeout(300); await foto('11-ver-imagen')
await correo('Factura 2026/1184'); await p.getByRole('button', { name: /^Ver Factura/ }).click()
await p.locator('canvas').first().waitFor(); await p.waitForTimeout(900); await foto('12-ver-pdf')
await correo('URGENTE'); await p.locator('.para').click(); await foto('13-fraude')
await correo('orden del día'); await foto('14-asunto-largo')
await correo('concurso del auditorio'); await foto('15-adjuntos')
await correo('Comparativa'); await foto('16-tabla')
await boton('Redactar').click(); await p.locator('textarea').waitFor(); await foto('17-nuevo'); await p.keyboard.press('Escape')
await boton('Gestionar cuentas').click(); await foto('18-cuentas')
await boton('Añadir cuenta').click(); await foto('19-gmail')
await p.getByLabel('Dominio propio').click()
await p.getByLabel('Dirección').fill('yo@midominio.example'); await p.getByLabel('Contraseña').fill('demo')
await p.getByText('Servidores encontrados').waitFor()
await simular('Fallo al añadir cuenta')
await boton('Probar y guardar').click(); await p.locator('fieldset .fallo').waitFor(); await foto('20-dominio-fallo')
await simular('Fallo al añadir cuenta')
await p.getByTitle('Recibidos').click()
await simular('Sin conexión'); await correo('Parte de avería'); await foto('21-sin-conexion'); await simular('Sin conexión')
await simular('Error en una cuenta'); await foto('22-error-cuenta'); await simular('Error en una cuenta')
await simular('Bandeja vacía'); await p.waitForTimeout(200); await foto('23-vacia'); await simular('Bandeja vacía')
await boton('Atajos de teclado').click(); await foto('24-atajos'); await p.keyboard.press('Escape')

// Comprobaciones rápidas de comportamiento
const filas = await p.locator('.fila').count()
await p.locator('.desplazable').evaluate((e) => e.scrollTo(0, e.scrollHeight)); await p.waitForTimeout(1600)
console.log('carga al desplazarse:', filas, '→', await p.locator('.fila').count())
await p.getByTitle('Enviados').click(); await p.waitForTimeout(300)
console.log('enviados:', await p.locator('.fila').first().innerText())
console.log('errores de consola:', JSON.stringify(errores, null, 1))
await app.close()
