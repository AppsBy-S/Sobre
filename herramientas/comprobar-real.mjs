// Prueba la app compilada, sin modo demo, con dos cuentas en servidores de correo locales.
// Con --app=<ruta> prueba un ejecutable ya empaquetado.
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron } from 'playwright-core'
import { certificado, correo, hasta, servidorCorreo } from '../tests/apoyo/servidor.ts'

const ejecutable = process.argv.find((a) => a.startsWith('--app='))?.slice(6)
const dir = mkdtempSync(join(tmpdir(), 'sobre-'))
const perfil = join(dir, 'perfil')
const cred = await certificado()
const inbox = Array.from({ length: 70 }, (_, i) => {
  const fecha = new Date(Date.now() - (70 - i) * 3_600_000)
  return { raw: correo(i + 1, { fecha }), internaldate: fecha, flags: i < 68 ? ['\\Seen'] : [] }
})
const a = await servidorCorreo({ credenciales: cred, inbox, spam: [{ raw: correo('sospechoso') }] })
const b = await servidorCorreo({ credenciales: cred, starttls: true, inbox: [{ raw: correo('de la segunda cuenta') }] })

const bridge = await servidorCorreo({ credenciales: await certificado('127.0.0.1'), starttls: true, usuario: 'yo@proton.example', inbox: [{ raw: correo('por Bridge') }] })

let salida = ''
const abrir = async () => {
  const args = [...(ejecutable ? [] : ['.']), `--user-data-dir=${perfil}`]
  const app = await _electron.launch({ args, colorScheme: null, ...(ejecutable ? { executablePath: ejecutable } : {}) })
  for (const f of [app.process().stdout, app.process().stderr]) f.on('data', (d) => (salida += d))
  // La app no puede aceptar un certificado propio: se lo añade esta prueba desde fuera.
  await app.evaluate((_, cert) => {
    const tls = process.getBuiltinModule('tls')
    tls.setDefaultCACertificates([...tls.getCACertificates('default'), cert])
  }, cred.cert)
  const p = await app.firstWindow()
  p.setDefaultTimeout(10000)
  p.on('console', (m) => (salida += m.text()))
  return { app, p }
}
const prueba = async (nombre, fn) => {
  try {
    await fn()
    console.log('bien ', nombre)
  } catch (e) {
    process.exitCode = 1
    console.log('FALLA', nombre, '\n     ', String(e.message).split('\n').slice(0, 8).join('\n      '))
    await p.screenshot({ path: join(dir, 'fallo.png') }).catch(() => {})
    console.log('      ', join(dir, 'fallo.png'))
  }
}
let { app, p } = await abrir()
const boton = (n) => p.getByRole('button', { name: n, exact: true })
const fila = (t) => p.locator('.fila', { hasText: t }).first()

const rellenar = async (s, direccion, clave) => {
  await p.getByLabel('Dominio propio').check()
  await p.getByLabel('Dirección').fill(direccion)
  await p.getByLabel('Contraseña').fill(clave)
  await p.getByText('No se han encontrado los servidores').waitFor({ timeout: 30000 })
  await p.getByLabel('Usuario').fill('yo')
  for (const [cual, titulo] of [['imap', 'Recepción (IMAP)'], ['smtp', 'Envío (SMTP)']]) {
    const g = p.getByRole('group', { name: titulo })
    await g.getByLabel('Servidor').fill(s.servidores[cual].host)
    await g.getByLabel('Seguridad').selectOption(s.servidores[cual].seguridad)
    await g.getByLabel('Puerto').fill(String(s.servidores[cual].puerto))
  }
}

await prueba('una clave mala se explica y no guarda la cuenta', async () => {
  await rellenar(a, 'yo@mio.example', 'mala')
  await boton('Probar y guardar').click()
  await p.getByText('El servidor no acepta el usuario o la contraseña.').first().waitFor()
})
await prueba('se añaden dos cuentas y se ve su correo junto', async () => {
  await p.getByLabel('Contraseña').fill('clave-secreta-1')
  await boton('Probar y guardar').click()
  await p.getByText('Cuenta añadida').waitFor()
  if (!(await boton('Añadir cuenta').isVisible())) await p.getByRole('button', { name: 'Gestionar cuentas' }).click()
  await boton('Añadir cuenta').click()
  await rellenar(b, 'dos@mio.example', 'clave-secreta-1')
  await boton('Probar y guardar').click()
  await p.getByText('Al día.').nth(1).waitFor()
  await boton('Volver al correo').click()
  await fila('Asunto de la segunda cuenta').waitFor()
  await fila('Asunto 70').waitFor()
})
await prueba('la contraseña no queda en el disco ni en la salida', async () => {
  for (const f of readdirSync(perfil).filter((x) => x.startsWith('sobre.sqlite')))
    assert(!readFileSync(join(perfil, f)).includes('clave-secreta'), f)
  assert(!JSON.stringify(await p.evaluate(() => window.sobre.estado())).includes('clave-secreta'))
  assert(!salida.includes('clave-secreta'))
})
await prueba('abrir un correo lo lee y lo marca en el servidor', async () => {
  await fila('Asunto 70').click()
  await p.frameLocator('iframe').getByText('Cuerpo 70').waitFor()
  await hasta(() => a.carpeta('INBOX').messages[69].flags.includes('\\Seen'), 'marca de leído')
})
await prueba('el correo nuevo aparece solo', async () => {
  a.entra(correo('recién llegado'))
  await fila('Asunto recién llegado').waitFor({ timeout: 5000 })
})
await prueba('avisa del correo nuevo si la ventana no está delante, y el clic lo abre', async () => {
  await app.evaluate(({ Notification, BrowserWindow }) => {
    globalThis.avisos = []
    Notification.prototype.show = function () { globalThis.avisos.push(this) }
    globalThis.delante = false
    BrowserWindow.prototype.isFocused = () => globalThis.delante
  })
  a.entra(correo('con aviso'))
  // Puede quedar en camino el aviso de un correo anterior.
  await hasta(() => app.evaluate(() => globalThis.avisos.some((n) => n.title === 'Persona con aviso' && n.body === 'Asunto con aviso')), 'aviso')
  const antes = await app.evaluate(() => globalThis.avisos.length)
  await app.evaluate(() => void (globalThis.avisos.at(-1).emit('click'), (globalThis.delante = true)))
  await p.frameLocator('iframe').getByText('Cuerpo con aviso').waitFor()
  a.entra(correo('sin aviso'))
  await fila('Asunto sin aviso').waitFor()
  await p.waitForTimeout(1200)
  assert.equal(await app.evaluate(() => globalThis.avisos.length), antes)
})
await prueba('busca en el servidor lo que no está descargado', async () => {
  await p.getByRole('searchbox').fill('cuerpo 3')
  await fila('Asunto 3').waitFor()
  await p.locator('.fila').filter({ has: p.getByText('Asunto 3', { exact: true }) }).click()
  await p.frameLocator('iframe').getByText('Cuerpo 3', { exact: true }).waitFor()
  await p.getByRole('searchbox').fill('')
  await fila('Asunto 70').waitFor()
})
await prueba('Outlook abre la página de Microsoft y se puede detener', async () => {
  await app.evaluate(({ shell }) => { globalThis.abiertas = []; shell.openExternal = async (u) => void globalThis.abiertas.push(u) })
  await boton('Gestionar cuentas').click()
  await boton('Añadir cuenta').click()
  await p.getByLabel('Outlook').check()
  await p.getByLabel('Dirección').fill('yo@outlook.com')
  await p.getByLabel('Identificador de aplicación').fill('no-vale')
  await boton('Entrar con Microsoft').click()
  await p.getByText('El identificador de aplicación no es válido').waitFor()
  await p.getByLabel('Identificador de aplicación').fill('11111111-2222-3333-4444-555555555555')
  await boton('Entrar con Microsoft').click()
  await hasta(() => app.evaluate(() => globalThis.abiertas.length === 1), 'navegador')
  const u = new URL(await app.evaluate(() => globalThis.abiertas[0]))
  assert.equal(u.origin + u.pathname, 'https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize')
  assert.match(u.searchParams.get('redirect_uri'), /^http:\/\/localhost:\d+$/)
  await boton('Detener').click()
  await p.getByText('Has cancelado').waitFor()
})
await prueba('Proton entra por Bridge con su propio certificado', async () => {
  await p.getByLabel('Proton', { exact: true }).check()
  await p.getByLabel('Dirección').fill('yo@proton.example')
  await p.getByLabel('Contraseña de Bridge').fill('clave-secreta-1')
  await p.getByText('Puertos y seguridad de Bridge').click()
  for (const [cual, titulo] of [['imap', 'Recepción (IMAP)'], ['smtp', 'Envío (SMTP)']])
    await p.getByRole('group', { name: titulo }).getByLabel('Puerto').fill(String(bridge.servidores[cual].puerto))
  await boton('Probar y guardar').click()
  await p.getByText('Proton. Al día.').waitFor()
  await boton('Volver al correo').click()
  await fila('Asunto por Bridge').waitFor()
  await boton('Gestionar cuentas').click()
  await p.getByRole('button', { name: 'Quitar yo@proton.example' }).click()
  await boton('Quitar cuenta').click()
  await p.getByText('Cuenta quitada').waitFor()
  await boton('Volver al correo').click()
})
for (const [s, asunto, cuenta, para] of [[a, 'Asunto 70', 'yo@mio.example', 'p70@fuera.example'], [b, 'Asunto de la segunda cuenta', 'dos@mio.example', null]])
  await prueba(`responder con un adjunto desde ${cuenta}`, async () => {
    const ruta = join(dir, 'nota.txt')
    writeFileSync(ruta, 'contenido del adjunto')
    await app.evaluate(({ dialog }, r) => void (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [r] })), ruta)
    await fila(asunto).click()
    await boton('Responder').click()
    await p.getByLabel('Texto del mensaje').fill('Mi respuesta')
    if (!para) await p.getByLabel('Para', { exact: true }).fill('ana@fuera.example')
    await boton('Adjuntar').click()
    await p.getByRole('button', { name: 'Quitar nota.txt' }).waitFor()
    await boton('Enviar').click()
    await p.getByText('Mensaje enviado').waitFor()
    await hasta(() => s.recibidos.length, 'mensaje recibido por el servidor')
    const r = s.recibidos[0]
    assert.deepEqual([r.de, r.para], [cuenta, [para ?? 'ana@fuera.example']])
    assert.match(r.crudo, /^In-Reply-To: </m)
    assert.match(r.crudo, /nota\.txt/)
    await hasta(() => s.carpeta('Enviados').messages.length === 1, 'copia en Enviados', 10000)
  })
await prueba('la copia se ve en Enviados', async () => {
  await p.getByRole('button', { name: /^Enviados/ }).first().click()
  await fila('Re: Asunto 70').waitFor()
})
await prueba('eliminar mueve a la papelera del servidor', async () => {
  await p.getByRole('button', { name: /^Recibidos/ }).first().click()
  await fila('Asunto 69').click()
  await boton('Eliminar').click()
  await hasta(() => a.carpeta('Papelera').messages.length === 1, 'papelera')
})
await prueba('la papelera y el spam se ven, y sus correos vuelven a Recibidos', async () => {
  for (const [carpeta, asunto, accion] of [['Papelera', 'Asunto 69', 'Mover a Recibidos'], ['Spam', 'Asunto sospechoso', 'No es spam']]) {
    await boton(carpeta).click()
    await fila(asunto).click()
    await boton(accion).click()
    await p.getByRole('button', { name: /^Recibidos/ }).first().click()
    await fila(asunto).waitFor()
  }
  await hasta(() => a.carpeta('Papelera').messages.length === 0 && a.carpeta('Correo no deseado').messages.length === 0, 'carpetas vacías')
})
await prueba('sin red avisa, deja leer y se recupera sola', async () => {
  for (const s of [a, b]) s.puerta.cortar()
  await p.getByText(/sin conexión/i).first().waitFor()
  await fila('Asunto 68').click()
  await p.frameLocator('iframe').getByText('Cuerpo 68').waitFor()
  a.entra(correo('durante el corte'))
  for (const s of [a, b]) s.puerta.cortada = false
  await fila('Asunto durante el corte').waitFor({ timeout: 20000 })
})
await prueba('al reabrir sin red conserva cuentas y correo', async () => {
  await app.close()
  for (const s of [a, b]) s.puerta.cortar()
  ;({ app, p } = await abrir())
  await fila('Asunto 68').click()
  await p.frameLocator('iframe').getByText('Cuerpo 68').waitFor()
  for (const s of [a, b]) s.puerta.cortada = false
  a.entra(correo('tras reabrir'))
  await fila('Asunto tras reabrir').waitFor({ timeout: 30000 })
})
await prueba('la salida de la app no contiene contraseñas', async () => assert(!salida.includes('clave-secreta')))
await app.close()
a.cerrar()
b.cerrar()
bridge.cerrar()
process.exit()
