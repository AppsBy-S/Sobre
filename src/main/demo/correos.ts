import type { Carpeta, Cuenta } from '../../compartido/tipos'
import { GMAIL } from '../../compartido/proveedores'
import { paisaje, pdf } from './dibujos'

// Personas, empresas y dominios inventados. «.example» está reservado y no existe en internet.

export const CUENTAS_DEMO: Omit<Cuenta, 'estado' | 'sinLeer'>[] = [
  {
    id: 'demo-gmail', tipo: 'gmail', nombre: 'Lucía Ferrer', direccion: 'lucia@gmail.example',
    usuario: 'lucia@gmail.example', idAplicacion: '', servidores: GMAIL
  },
  {
    id: 'demo-taller', tipo: 'dominio', idAplicacion: '', nombre: 'Taller Ferrer', direccion: 'hola@tallerferrer.example',
    usuario: 'hola@tallerferrer.example',
    servidores: {
      imap: { host: 'imap.tallerferrer.example', puerto: 993, seguridad: 'tls' },
      smtp: { host: 'smtp.tallerferrer.example', puerto: 587, seguridad: 'starttls' }
    }
  },
  {
    id: 'demo-comunidad', tipo: 'dominio', idAplicacion: '', nombre: 'Comunidad Riberalta', direccion: 'administracion@riberalta.example',
    usuario: 'administracion',
    servidores: {
      imap: { host: 'correo.riberalta.example', puerto: 993, seguridad: 'tls' },
      smtp: { host: 'correo.riberalta.example', puerto: 465, seguridad: 'tls' }
    }
  }
]

const [GM, TA, CO] = ['demo-gmail', 'demo-taller', 'demo-comunidad'] as const
const YO = 'Lucía Ferrer <lucia@gmail.example>'
const TALLER = 'Taller Ferrer <hola@tallerferrer.example>'
const COMUNIDAD = 'Comunidad Riberalta <administracion@riberalta.example>'

export interface CorreoDemo {
  cuenta: string
  carpeta?: Carpeta
  /** Antigüedad en minutos. */
  hace: number
  leido?: boolean
  descargado?: boolean
  from: string
  to: string
  cc?: string
  replyTo?: string
  subject?: string
  text?: string
  html?: string
  messageId?: string
  inReplyTo?: string
  references?: string[]
  attachments?: { filename?: string; content: Buffer | string; contentType?: string; cid?: string }[]
}

const H = 60
const D = 24 * H

const boletin = `<!DOCTYPE html><html><head><title>Cuaderno de bosque</title>
<style>
  body { background:#ece7dc; margin:0; }
  .marco { width:600px; max-width:100%; background:#fffdf8; }
  h1 { font:400 34px/1.15 Georgia, serif; color:#26332a; margin:0 0 14px; }
  p { font:16px/1.6 Georgia, serif; color:#3c463f; margin:0 0 16px; }
  .boton { background:#26332a; color:#fffdf8 !important; text-decoration:none; padding:12px 22px; display:inline-block; font:600 14px Arial, sans-serif; }
  .pie { font:12px/1.6 Arial, sans-serif; color:#6d746e; }
  @media (max-width:500px) { .col { display:block !important; width:100% !important; } }
</style></head>
<body bgcolor="#ece7dc">
<table width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" style="padding:28px 12px">
<table class="marco" cellpadding="0" cellspacing="0" border="0">
  <tr><td style="padding:22px 36px;font:600 13px Arial,sans-serif;color:#26332a;border-bottom:1px solid #ddd5c4">Cuaderno de bosque, n.º 48</td></tr>
  <tr><td><img src="https://imagenes.cuadernodebosque.example/2/portada.png" width="600" height="280" alt="Hayedo al amanecer, con niebla entre los troncos" style="display:block;width:100%;height:auto"></td></tr>
  <tr><td style="padding:32px 36px 12px">
    <h1>Qué oye un hayedo en diciembre</h1>
    <p>Durante tres inviernos, un grupo de vecinas colgó micrófonos de las ramas y esperó. Lo que grabaron no fue silencio.</p>
    <p><a class="boton" href="https://cuadernodebosque.example/48?utm_source=correo">Leer el reportaje</a></p>
  </td></tr>
  <tr><td style="padding:12px 36px 28px"><table width="100%" cellpadding="0" cellspacing="0"><tr>
    <td class="col" width="50%" valign="top" style="padding-right:14px">
      <img src="https://imagenes.cuadernodebosque.example/1/setas.png" width="250" height="140" alt="Ladera verde" style="width:100%;height:auto">
      <p style="margin-top:10px"><b>Setas tardías</b><br>Cuatro especies que aguantan la primera helada.</p></td>
    <td class="col" width="50%" valign="top" style="padding-left:14px">
      <img src="https://imagenes.cuadernodebosque.example/3/mapa.png" width="250" height="140" alt="Montes al anochecer" style="width:100%;height:auto">
      <p style="margin-top:10px"><b>Ruta del mes</b><br>Once kilómetros sin carretera a la vista.</p></td>
  </tr></table></td></tr>
  <tr><td class="pie" style="padding:20px 36px;border-top:1px solid #ddd5c4">Recibes este correo porque te apuntaste en cuadernodebosque.example.<br>
    <a href="https://cuadernodebosque.example/baja" style="color:#26332a">Darme de baja</a></td></tr>
</table>
</td></tr></table>
<img src="https://seguimiento.cuadernodebosque.example/abierto.gif?id=8812" width="1" height="1">
<script>document.title = 'esto no debe ejecutarse'</script>
</body></html>`

const pedido = `<div style="font-family:Arial,sans-serif;max-width:560px;color:#222">
<h2 style="font-size:20px;margin:0 0 6px">Tu pedido va en camino</h2>
<p style="margin:0 0 18px;color:#555">Entrega prevista: lunes, de 10:00 a 14:00</p>
<table width="100%" cellpadding="10" cellspacing="0" style="border-collapse:collapse;font-size:14px">
<tr style="background-color:#f1f1ee"><th align="left">Artículo</th><th align="right">Cant.</th><th align="right">Importe</th></tr>
<tr style="border-bottom:1px solid #e3e3de"><td>Gubia de media caña, 12 mm</td><td align="right">1</td><td align="right">23,40 €</td></tr>
<tr style="border-bottom:1px solid #e3e3de"><td>Aceite de linaza cocido, 1 l</td><td align="right">2</td><td align="right">19,80 €</td></tr>
<tr style="border-bottom:1px solid #e3e3de"><td>Lija de grano 240, 50 hojas</td><td align="right">1</td><td align="right">14,95 €</td></tr>
<tr><td colspan="2" align="right"><b>Total con IVA</b></td><td align="right"><b>58,15 €</b></td></tr></table>
<p style="margin-top:20px"><a href="https://ferreteriaelpino.example/pedidos/20417">Seguir el envío</a></p></div>`

const fraude = `<div onclick="alert(1)"><p><b>Estimado cliente:</b></p>
<p>Hemos detectado un acceso no autorizado. Su cuenta será suspendida en 24 horas salvo que confirme sus datos.</p>
<p><a href="http://acceso-seguro.banco-norte.verificacion.example/login">https://www.banconorte.example/clientes</a></p>
<form action="http://ladron.example/robar"><input name="clave" placeholder="Contraseña"><button>Confirmar</button></form>
<img src="x" onerror="alert(document.domain)"><script>alert('xss')</script>
<a href="javascript:alert(1)">Anular la suspensión</a>
<iframe src="http://ladron.example"></iframe>
<p style="color:#777">Departamento de seguridad de Banco Norte</p></div>`

const factura = pdf([
  [
    { texto: 'Maderas Arlanza, S. L.', tamano: 20 }, { texto: 'Polígono Los Fresnos, nave 7' }, { texto: ' ' },
    { texto: 'Factura 2026/1184', tamano: 15 }, { texto: 'Cliente: Taller Ferrer' }, { texto: ' ' },
    { texto: 'Tablón de roble, 40 mm                 6 uds.          312,00 €' },
    { texto: 'Listón de haya, 20 x 40 mm          24 uds.          86,40 €' },
    { texto: 'Transporte                                                         35,00 €' }, { texto: ' ' },
    { texto: 'Base imponible: 433,40 €' }, { texto: 'IVA 21 %: 91,01 €' }, { texto: 'Total: 524,41 €', tamano: 15 }
  ],
  [
    { texto: 'Condiciones', tamano: 15 }, { texto: 'Pago por transferencia a 30 días.' },
    { texto: 'La madera se entrega con una humedad entre el 8 % y el 12 %.' }, { texto: 'Documento ficticio para la demostración de Sobre.' }
  ]
])

export const CORREOS_DEMO: CorreoDemo[] = [
  {
    cuenta: TA, hace: 6, messageId: '<silla-3@estudiomarea.example>',
    references: ['<silla-1@estudiomarea.example>', '<silla-2@tallerferrer.example>'], inReplyTo: '<silla-2@tallerferrer.example>',
    from: 'Irene Campos <irene@estudiomarea.example>', to: `${TALLER}, Pablo Ruiz <pablo@estudiomarea.example>`,
    cc: 'Nuria Sanz <nuria@estudiomarea.example>',
    subject: 'Re: Sillas para la cafetería: medidas y plazos',
    text: `Hola, Lucía:

Hemos medido otra vez el local y el respaldo no puede pasar de 82 cm, porque si no tapa el zócalo de la barra. ¿Llegaríais a tiempo con ese cambio?

Pablo necesita además saber dos cosas antes del martes:

  1. Si el asiento puede ir en fresno en lugar de roble.
  2. Cuánto tardaríais en tener una silla de muestra.

El plano está en https://estudiomarea.example/planos/cafeteria

Gracias,
Irene

El 16 de diciembre de 2026, Taller Ferrer escribió:
> Buenas tardes, Irene:
>
> Con las medidas del primer plano salen dieciocho sillas y
> podríamos entregarlas la última semana de enero.
>
> El 15 de diciembre de 2026, Irene Campos escribió:
>> ¿Nos pasáis un presupuesto para dieciocho sillas?`
  },
  {
    cuenta: GM, hace: 41, from: 'Cuaderno de bosque <boletin@cuadernodebosque.example>', to: YO,
    subject: 'Qué oye un hayedo en diciembre', html: boletin
  },
  {
    cuenta: TA, hace: 2 * H + 10, from: 'Maderas Arlanza <facturacion@maderasarlanza.example>', to: TALLER,
    subject: 'Factura 2026/1184',
    html: '<p>Buenos días:</p><p>Adjuntamos la factura <b>2026/1184</b>, por un importe de <b>524,41 €</b>, con vencimiento el 17 de enero.</p><p>Un saludo,<br>Administración de Maderas Arlanza</p>',
    attachments: [{ filename: 'Factura 2026-1184.pdf', content: factura, contentType: 'application/pdf' }]
  },
  {
    cuenta: GM, hace: 3 * H + 25, leido: true, from: 'Marcos Ferrer <marcos.ferrer@correo.example>', to: YO,
    subject: 'Fotos del puente',
    html: '<div dir="ltr">¡Por fin las paso! La primera es desde el refugio, justo antes de que se nublara:<br><br><img src="cid:refugio@demo" width="520" alt="Vista desde el refugio"><br><br>Las otras tres van adjuntas. La última es la que quería mamá para el marco.<br><br>Un abrazo</div>',
    attachments: [
      { filename: 'refugio.png', content: paisaje(1040, 600, 0), contentType: 'image/png', cid: 'refugio@demo' },
      { filename: 'camino de subida.png', content: paisaje(1200, 800, 1), contentType: 'image/png' },
      { filename: 'última luz.png', content: paisaje(1200, 800, 2), contentType: 'image/png' },
      { filename: 'para el marco.png', content: paisaje(800, 1100, 3), contentType: 'image/png' }
    ]
  },
  {
    cuenta: CO, hace: 5 * H, from: 'Teresa Olmo <teresa.olmo@vecinos.example>', to: COMUNIDAD,
    subject: 'Propuesta para el orden del día de la junta extraordinaria: avería del ascensor, presupuesto de la empresa de mantenimiento y reparto del gasto entre los portales 2, 3 y 4',
    text: `Buenas tardes:

Pido que se incluya en el orden del día la avería del ascensor del portal 3. Lleva parado desde el lunes y en el cuarto vive una persona que no puede bajar por las escaleras.

Propongo votar tres puntos por separado: la reparación urgente, el cambio de empresa y el reparto del gasto.

Teresa Olmo, 3.º B`
  },
  {
    cuenta: GM, hace: 8 * H, from: 'Banco Norte <avisos@banco-norte.verificacion.example>', to: YO, replyTo: 'soporte@ladron.example',
    subject: 'URGENTE: su cuenta será suspendida', html: fraude,
    attachments: [
      { filename: 'extracto\u202Efdp.exe', content: 'No es un programa de verdad.', contentType: 'application/pdf' }
    ]
  },
  {
    cuenta: GM, hace: D + 2 * H, leido: true, from: 'Ferretería El Pino <pedidos@ferreteriaelpino.example>', to: YO,
    subject: 'Tu pedido 20417 va en camino', html: pedido
  },
  {
    cuenta: TA, hace: D + 5 * H, leido: true, from: 'Joaquín Vela <jvela@auditoriosur.example>', to: TALLER,
    subject: 'Documentación para el concurso del auditorio',
    text: `Hola:

Os mando todo lo que pide el pliego. Lo urgente es el anexo firmado, que cierra el día 22 a las 14:00.

El modelo 3D pesa bastante, así que lo he comprimido.

Joaquín`,
    attachments: [
      { filename: 'Pliego de condiciones.pdf', content: pdf([[{ texto: 'Pliego de condiciones', tamano: 20 }, { texto: 'Documento ficticio.' }]]) },
      { filename: 'Anexo II (para firmar).docx', content: Buffer.alloc(48_211, 1) },
      { filename: 'Mediciones.xlsx', content: Buffer.alloc(91_400, 2) },
      { filename: 'Butaca - modelo 3D.zip', content: Buffer.alloc(2_840_000, 3) },
      { filename: 'Visita a la obra.ics', content: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR', contentType: 'text/calendar' },
      { filename: 'Instrucciones para la presentación telemática de ofertas en la plataforma de contratación, versión corregida.txt', content: 'Texto de ejemplo.' }
    ]
  },
  {
    cuenta: CO, hace: D + 7 * H, descargado: false, from: 'Ascensores Cierzo <averias@ascensorescierzo.example>', to: COMUNIDAD,
    subject: 'Parte de avería 7731 y presupuesto',
    text: `Buenos días:

El técnico ha revisado el ascensor del portal 3. La placa de maniobra está dañada y hay que sustituirla.

Presupuesto: 1.240,00 € más IVA. Plazo: tres días laborables desde la aceptación.

Ascensores Cierzo`
  },
  {
    cuenta: GM, hace: 2 * D, leido: true, from: 'noreply@aparcamiento.example', to: YO
  },
  {
    cuenta: GM, hace: 2 * D + 3 * H, leido: true, from: 'Yuki Tanaka <yuki@kumiko.example>', to: YO,
    subject: '組子の写真 / Fotos de kumiko 🪵',
    html: '<p>¡Hola, Lucía!</p><p>Te mando el patrón del que hablamos: 麻の葉 (<i>asanoha</i>, hoja de cáñamo). Se hace sin clavos ni cola.</p><p>مرحبا también de parte de Samir, que está aprendiendo conmigo.</p><p>Yuki</p>'
  },
  {
    cuenta: TA, hace: 3 * D, leido: true, from: 'Pablo Ruiz <pablo@estudiomarea.example>', to: TALLER, cc: 'Irene Campos <irene@estudiomarea.example>',
    subject: 'Comparativa de acabados',
    html: `<p>Esta es la tabla que preparé con los datos del laboratorio:</p><table border="1" cellpadding="6" cellspacing="0"><tr>${['Acabado', 'Resistencia al agua', 'Resistencia al roce', 'Secado entre manos', 'Manos', 'Coste por m²', 'Mantenimiento', 'Tono sobre roble', 'Tono sobre fresno'].map((t) => `<th>${t}</th>`).join('')}</tr>${[['Aceite duro', 'Media', 'Media', '12 h', '2', '3,10 €', 'Anual', 'Miel', 'Pajizo'], ['Barniz al agua', 'Alta', 'Alta', '2 h', '3', '4,75 €', 'Cada cinco años', 'Natural', 'Natural'], ['Jabón', 'Baja', 'Baja', '24 h', '3', '1,20 €', 'Trimestral', 'Pálido', 'Casi blanco']].map((f) => `<tr>${f.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</table><p>Yo votaría por el barniz al agua.</p>`
  },
  {
    cuenta: CO, hace: 4 * D, leido: true, from: 'Ayuntamiento de Riberalta <sede@ayto-riberalta.example>', to: COMUNIDAD,
    subject: 'Corte de agua programado',
    text: 'Se informa de que el martes 22 de diciembre, de 9:00 a 13:00, se interrumpirá el suministro de agua en la calle del Molino por obras de mejora.\n\nNo responda a este mensaje.'
  },
  // Enviados
  {
    cuenta: TA, carpeta: 'enviados', hace: 2 * D - 90, leido: true, messageId: '<silla-2@tallerferrer.example>',
    references: ['<silla-1@estudiomarea.example>'], inReplyTo: '<silla-1@estudiomarea.example>',
    from: TALLER, to: 'Irene Campos <irene@estudiomarea.example>', subject: 'Re: Sillas para la cafetería: medidas y plazos',
    text: 'Buenas tardes, Irene:\n\nCon las medidas del primer plano salen dieciocho sillas y podríamos entregarlas la última semana de enero.\n\nUn saludo,\nLucía'
  },
  {
    cuenta: GM, carpeta: 'enviados', hace: 3 * D, leido: true, from: YO, to: 'Marcos Ferrer <marcos.ferrer@correo.example>',
    subject: '¿Y las fotos del puente?', text: 'Marcos, que mamá pregunta todos los días por las fotos.\n\n¡Un beso!'
  },
  {
    cuenta: CO, carpeta: 'enviados', hace: 5 * D, leido: true, from: COMUNIDAD,
    to: 'Teresa Olmo <teresa.olmo@vecinos.example>, Andrés Gil <andres.gil@vecinos.example>, Portería <porteria@riberalta.example>',
    subject: 'Acta de la junta de noviembre', text: 'Estimados vecinos:\n\nAdjunto el acta de la última junta. Tenéis quince días para comunicar correcciones.\n\nLa administración',
    attachments: [{ filename: 'Acta noviembre.pdf', content: pdf([[{ texto: 'Acta de la junta de noviembre', tamano: 20 }, { texto: 'Documento ficticio.' }]]) }]
  },
  {
    cuenta: GM, carpeta: 'spam', hace: 5 * H, from: 'Premios Seguros <ganador@premios-seguros.example>', to: YO,
    subject: 'ÚLTIMO AVISO: tu premio caduca hoy',
    html: '<h1 style="color:#b00020">¡Has ganado!</h1><p>Confirma tus datos en <a href="https://premios-seguros.example/cobrar">www.tubanco.example</a> antes de medianoche.</p>'
  },
  {
    cuenta: CO, carpeta: 'spam', hace: 2 * D, leido: true, from: 'Reformas Ya <ofertas@reformasya.example>', to: COMUNIDAD,
    subject: 'Presupuesto que pedisteis para la fachada', text: 'Buenos días:\n\nOs envío el presupuesto de la fachada que hablamos por teléfono.\n\nUn saludo'
  },
  {
    cuenta: TA, carpeta: 'papelera', hace: 3 * D, leido: true, from: 'Ferias del Mueble <info@feriasmueble.example>', to: TALLER,
    subject: 'Invitación a la feria de otoño', text: 'La feria ya ha terminado. Gracias por tu visita.'
  }
]

const RELLENO: [string, string, string, string][] = [
  [TA, 'Carmen Prado <carmen.prado@correo.example>', 'Restaurar una mesa de nogal', 'La mesa era de mi abuela y tiene una pata suelta. ¿Podría llevarla al taller un sábado?'],
  [GM, 'Biblioteca Municipal <avisos@biblioteca.example>', 'Tus préstamos vencen pronto', 'Tienes dos libros en préstamo que vencen el viernes. Puedes renovarlos por teléfono o en el mostrador.'],
  [CO, 'Limpiezas Norte <oficina@limpiezasnorte.example>', 'Cambio de horario', 'A partir del lunes, la limpieza de los portales se hará de 7:00 a 9:00.'],
  [GM, 'Elena Mora <elena.mora@correo.example>', '¿Cena el viernes?', 'Hemos pensado en el sitio nuevo de la plaza, a las nueve. Dime si te viene bien y reservo.'],
  [TA, 'Herrajes Duero <ventas@herrajesduero.example>', 'Disponibilidad de bisagras', 'Las bisagras de latón vuelven a estar disponibles. Te apartamos las cuarenta que pediste.'],
  [CO, 'Andrés Gil <andres.gil@vecinos.example>', 'Luz fundida en el garaje', 'La luz de la plaza 14 lleva fundida varios días y no se ve nada al aparcar.'],
  [GM, 'Club de Montaña <secretaria@clubmontana.example>', 'Salida del domingo', 'Quedamos a las ocho en la estación. Lleva ropa de abrigo, que arriba hay nieve.']
]

/** Correo antiguo y corriente, para probar la carga al desplazarse. */
export function correosDeRelleno(cantidad: number): CorreoDemo[] {
  return Array.from({ length: cantidad }, (_, i) => {
    const [cuenta, from, subject, text] = RELLENO[(i * 5) % RELLENO.length]!
    const to = CUENTAS_DEMO.find((c) => c.id === cuenta)!.direccion
    const enviado = i % 6 === 5
    return {
      cuenta, carpeta: enviado ? 'enviados' : 'recibidos', hace: 6 * D + i * 11 * H + ((i * 47) % 300), leido: true,
      from: enviado ? to : from, to: enviado ? from : to, subject: enviado ? `Re: ${subject}` : subject,
      text: enviado ? 'De acuerdo, muchas gracias por avisar.\n\nUn saludo' : `Hola:\n\n${text}\n\nUn saludo`
    } satisfies CorreoDemo
  })
}

export const CORREO_NUEVO: CorreoDemo = {
  cuenta: GM, hace: 0, from: 'Elena Mora <elena.mora@correo.example>', to: YO, subject: 'Ya estoy abajo',
  text: 'He aparcado en doble fila. ¡Baja cuando puedas!'
}
