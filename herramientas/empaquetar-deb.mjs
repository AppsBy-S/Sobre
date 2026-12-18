// Crea el .deb a partir de instaladores/linux-unpacked. electron-builder necesita herramientas de Linux
// para esto, así que aquí se escribe el paquete directamente y funciona también desde Windows.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

const p = JSON.parse(readFileSync('package.json', 'utf8'))
const origen = 'instaladores/linux-unpacked'
const ahora = Math.floor(Date.now() / 1000)
const plantilla = (n) =>
  readFileSync(`node_modules/app-builder-lib/templates/linux/${n}.tpl`, 'utf8').replace(/\r/g, '')
    .replaceAll('${executable}', 'sobre').replaceAll('${sanitizedProductName}', 'Sobre')

function tar(entradas) {
  const trozos = []
  for (const { ruta, datos, modo } of entradas) {
    if (Buffer.byteLength(ruta) > 99) throw new Error(`Ruta demasiado larga: ${ruta}`)
    const c = Buffer.alloc(512)
    const octal = (n, en, largo) => c.write(n.toString(8).padStart(largo - 1, '0'), en)
    c.write(ruta, 0)
    octal(modo, 100, 8)
    octal(0, 108, 8)
    octal(0, 116, 8)
    octal(datos?.length ?? 0, 124, 12)
    octal(ahora, 136, 12)
    c.write('        ', 148)
    c.write(datos ? '0' : '5', 156)
    c.write('ustar\x0000', 257)
    c.write('root', 265)
    c.write('root', 297)
    c.write(c.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0') + '\0 ', 148)
    trozos.push(c)
    if (datos) trozos.push(datos, Buffer.alloc((512 - (datos.length % 512)) % 512))
  }
  return gzipSync(Buffer.concat([...trozos, Buffer.alloc(1024)]), { level: 9 })
}

const archivos = []
const poner = (ruta, datos, modo = 0o644) => archivos.push({ ruta: `./${ruta}`, datos: Buffer.from(datos), modo })
const recorrer = (dir, destino) => {
  for (const n of readdirSync(dir)) {
    const r = join(dir, n)
    if (statSync(r).isDirectory()) recorrer(r, `${destino}/${n}`)
    else if (n !== 'default_app.asar') {
      const datos = readFileSync(r)
      const programa = datos.subarray(0, 4).equals(Buffer.from('\x7fELF', 'latin1')) && !/\.so(\.|$)/.test(n)
      poner(`${destino}/${n}`, datos, programa ? 0o755 : 0o644)
    }
  }
}
recorrer(origen, 'opt/Sobre')
poner('opt/Sobre/resources/apparmor-profile', plantilla('apparmor-profile'))
poner('usr/share/icons/hicolor/512x512/apps/sobre.png', readFileSync('recursos/icono.png'))
poner('usr/share/applications/sobre.desktop', `[Desktop Entry]
Name=Sobre
Comment=${p.description}
Exec=/opt/Sobre/sobre %U
Icon=sobre
Terminal=false
Type=Application
StartupWMClass=sobre
Categories=Network;Email;
`)

const carpetas = new Set()
for (const { ruta } of archivos)
  for (let i = ruta.indexOf('/'); i > 0; i = ruta.indexOf('/', i + 1)) carpetas.add(ruta.slice(0, i + 1))
const datos = tar([...[...carpetas].sort().map((ruta) => ({ ruta, modo: 0o755 })), ...archivos])

const control = tar([
  { ruta: './', modo: 0o755 },
  ...Object.entries({
    control: `Package: sobre
Version: ${p.version}
Architecture: amd64
Maintainer: ${p.author.name} <${p.author.email}>
Installed-Size: ${Math.ceil(archivos.reduce((a, f) => a + f.datos.length, 0) / 1024)}
Section: mail
Priority: optional
Depends: libgtk-3-0 | libgtk-3-0t64, libnss3, libnotify4, libxss1, libxtst6, xdg-utils, libatspi2.0-0 | libatspi2.0-0t64, libuuid1, libsecret-1-0, libasound2 | libasound2t64, libgbm1
Recommends: gnome-keyring | kwalletmanager
Description: ${p.description}
`,
    md5sums: archivos.map((f) => `${createHash('md5').update(f.datos).digest('hex')}  ${f.ruta.slice(2)}\n`).join(''),
    postinst: plantilla('after-install'),
    postrm: plantilla('after-remove')
  }).map(([n, t]) => ({ ruta: `./${n}`, datos: Buffer.from(t), modo: /^post/.test(n) ? 0o755 : 0o644 }))
])

const miembro = (nombre, d) => [
  Buffer.from(`${nombre.padEnd(16)}${String(ahora).padEnd(12)}${'0'.padEnd(6)}${'0'.padEnd(6)}${'100644'.padEnd(8)}${String(d.length).padEnd(10)}\`\n`),
  d, Buffer.alloc(d.length % 2, '\n')
]
const salida = `instaladores/Sobre-${p.version}-Linux.deb`
writeFileSync(salida, Buffer.concat([
  Buffer.from('!<arch>\n'), ...miembro('debian-binary', Buffer.from('2.0\n')), ...miembro('control.tar.gz', control), ...miembro('data.tar.gz', datos)
]))
console.log(salida, Math.round(statSync(salida).size / 1e6), 'MB')
