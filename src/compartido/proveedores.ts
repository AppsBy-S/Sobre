import type { Servidores } from './tipos'

export const GMAIL: Servidores = {
  imap: { host: 'imap.gmail.com', puerto: 993, seguridad: 'tls' },
  smtp: { host: 'smtp.gmail.com', puerto: 465, seguridad: 'tls' }
}

/** Proton Mail Bridge, que se ejecuta en el propio equipo. */
export const PROTON: Servidores = {
  imap: { host: '127.0.0.1', puerto: 1143, seguridad: 'starttls' },
  smtp: { host: '127.0.0.1', puerto: 1025, seguridad: 'starttls' }
}

/** Las cuentas personales y las de empresa envían por servidores distintos. */
export const outlook = (direccion: string): Servidores => ({
  imap: { host: 'outlook.office365.com', puerto: 993, seguridad: 'tls' },
  smtp: {
    host: /@(outlook|hotmail|live|msn)\.[a-z.]+$/i.test(direccion.trim()) ? 'smtp-mail.outlook.com' : 'smtp.office365.com',
    puerto: 587, seguridad: 'starttls'
  }
})

export const SERVIDORES_VACIOS: Servidores = {
  imap: { host: '', puerto: 993, seguridad: 'tls' },
  smtp: { host: '', puerto: 465, seguridad: 'tls' }
}
