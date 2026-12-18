# Sobre

Cliente de correo de escritorio, minimalista y en español, para Windows 11 y Linux. Reúne Gmail,
Outlook, Proton y cuentas con dominio propio en una sola bandeja.

## Instalarla

- **Windows:** abre `Sobre-0.4.1-Windows.exe`. Se instala solo para tu usuario, sin permisos de
  administrador. El instalador no está firmado, así que Windows puede avisar de editor desconocido.
- **Linux (Debian, Ubuntu, Mint y derivadas):** `sudo apt install ./Sobre-0.4.1-Linux.deb`. Hace
  falta un llavero (GNOME Keyring o KWallet) para guardar las contraseñas. Es para equipos x64.

Con Gmail se usa una [contraseña de aplicación](https://myaccount.google.com/apppasswords), no la
normal. Outlook y Proton necesitan un paso previo:

- **Outlook** no admite contraseñas en otros programas: se entra desde el navegador. Para eso Microsoft
  pide registrar la aplicación una vez y da un identificador, que se copia en Sobre. Los pasos están en
  el formulario de la cuenta.
- **Proton** necesita [Proton Mail Bridge](https://proton.me/mail/bridge), abierto en el mismo equipo, y
  la contraseña que muestra Bridge. Al añadir la cuenta, Sobre guarda el certificado de Bridge y desde
  entonces no acepta otro.

Para ver la interfaz sin conectar nada, pulsa «Ver la demo» en la primera pantalla.

## Ejecutarla y compilarla

Hace falta Node 22.18 o posterior.

```
npm install
npx install-electron          # solo si falta el ejecutable de Electron
npm start                     # compila y abre la app
npm run demo                  # lo mismo, con cuentas y correos ficticios

npm run instalador:windows    # deja el instalador en instaladores/
npm run instalador:linux
```

## Comprobarla

```
npm test                      # saneado, interpretación, respuestas, IMAP y SMTP
npm run test:app              # recorre la app compilada, en demo y con correo real
npm run capturas              # guarda capturas en claro y oscuro en capturas/
```

Las pruebas de correo levantan servidores IMAP y SMTP en el propio equipo. No usan cuentas reales.

## Dónde guarda los datos

En `%APPDATA%\Sobre` (Windows) o `~/.config/Sobre` (Linux):

- `sobre.sqlite`: cuentas, copia local del correo y borradores.
- `demo.sqlite`: lo mismo para la demo, separado de lo real.

Las contraseñas y la sesión de Microsoft se guardan cifradas con el sistema operativo. El correo descargado y los borradores
están en el disco sin cifrar, protegidos solo por tu usuario del sistema. Desinstalar la app no borra
esa carpeta. Para empezar de cero, elimínala con la app cerrada.

## Cómo está organizada

- `src/main/correo/conexiones.ts`: servidores, autenticación y errores. Un método de acceso nuevo
  entra aquí.
- `src/main/correo/microsoft.ts`: inicio de sesión con Microsoft (OAuth2 con PKCE).
- `src/main/correo/bridge.ts`: certificado de Proton Mail Bridge.
- `src/main/correo/buzon.ts`: sincronización, papelera y copias en Enviados de una cuenta.
- `src/main/sanear.ts`: limpieza del HTML de los correos.
- `src/main/componer.ts`: contenido de los mensajes que salen.
- `src/main/avisos.ts`: avisos del sistema al llegar correo.
- `src/renderer/`: interfaz, sin acceso a Node ni a las contraseñas.
