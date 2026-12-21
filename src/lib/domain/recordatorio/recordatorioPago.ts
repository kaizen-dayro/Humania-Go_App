// Recordatorio de pago de los martes (Documentos/SDD/recordatorio-pago-whatsapp/spec.md).
// La base (00094) decide día, hora, destinatarios y unicidad. Aquí: los textos y el envío, un solo intento por persona.
// Canales: CORREO al conductor; GRUPO lo envía aparte el PC (Scripts/recordatorio-grupo); RESPALDO es el correo a la
// administración con el mensaje listo para reenviarlo a mano (enlace oficial wa.me), cuando el grupo no consta como enviado.

export type Franja = '07' | '15' | '18'
export type Canal = 'CORREO' | 'GRUPO' | 'RESPALDO'
export type EstadoEnvio = 'ENVIADO' | 'FALLIDO' | 'INCIERTO'
export const esFranja = (v: unknown): v is Franja => v === '07' || v === '15' || v === '18'

export interface Destinatario { id: string; nombre: string; correo: string }

/** Textos pedidos por el PO el 20-12-2026 (segunda versión). No cambiarlos sin su autorización. */
export function textoRecordatorio(nombre: string, franja: Franja): string {
  const base = `Hola, ${nombre}. Te recordamos que hoy martes vence tu pago semanal de Humania Go. De acuerdo al contrato, si no realizas el pago antes de las 8:00 p. m., se cobrará una multa de $15.000 COP por cada día de retraso.`
  return franja === '18' ? `${base} Si ya pagaste, haz caso omiso a este mensaje.` : base
}

export const ASUNTO_CONDUCTOR = 'Humania Go — Hoy martes vence tu pago semanal'
export const ASUNTO_GRUPO = 'Humania Go — Mensaje de pago listo para el grupo de WhatsApp'

const escapar = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const marco = (contenido: string) => `<div style="font-family: Arial, sans-serif; color: #2F3437; line-height: 1.6;">${contenido}<p><strong>Humania Go</strong></p></div>`

export const htmlConductor = (d: Destinatario, f: Franja) => marco(`<p>${escapar(textoRecordatorio(d.nombre, f))}</p>`)

export const enlaceWhatsApp = (texto: string) => `https://wa.me/?text=${encodeURIComponent(texto)}`

export function htmlGrupo(ds: readonly Destinatario[], f: Franja): string {
  const bloques = ds.map((d) => {
    const t = textoRecordatorio(d.nombre, f)
    return `<p style="border-left: 4px solid #002B4A; padding: 8px 12px; background: #f6f6f6;">${escapar(t)}</p><p><a href="${enlaceWhatsApp(t)}" style="background: #002B4A; color: #ffffff; padding: 10px 16px; text-decoration: none;">Abrir WhatsApp con este mensaje</a></p>`
  })
  return marco(`<p>Revisa primero que este mensaje no esté ya en el grupo. Luego toca el botón, elige el grupo del conductor y pulsa enviar. Si prefieres, copia y pega el texto.</p>${bloques.join('')}`)
}

export interface Puertos {
  /** Reserva en la base. Lanza si no corresponde enviar (apagado, otro día u otra hora). */
  reservar(f: Franja, canal: Canal): Promise<Destinatario[]>
  registrar(id: string, estado: EstadoEnvio): Promise<void>
  correosAdministracion(): Promise<string[]>
  enviar(para: string, asunto: string, html: string): Promise<boolean>
}

export interface Resumen { reservados: number; enviados: number; fallidos: number; sinRegistrar: number; avisosGrupo: number; avisosGrupoFallidos: number }

/** Se llama a la hora y otra vez 20 minutos después: la base entrega cada canal una sola vez y decide cuándo toca el respaldo. */
export async function ejecutarRecordatorio(p: Puertos, f: Franja): Promise<Resumen> {
  const ds = await p.reservar(f, 'CORREO')
  const r: Resumen = { reservados: ds.length, enviados: 0, fallidos: 0, sinRegistrar: 0, avisosGrupo: 0, avisosGrupoFallidos: 0 }
  // Si no se puede registrar, la fila queda RESERVADO: tampoco se reenvía.
  const registrar = (id: string, ok: boolean) => p.registrar(id, ok ? 'ENVIADO' : 'FALLIDO').catch(() => { r.sinRegistrar++ })
  for (const d of ds) {
    const ok = await p.enviar(d.correo, ASUNTO_CONDUCTOR, htmlConductor(d, f)).catch(() => false)
    if (ok) r.enviados++
    else r.fallidos++
    await registrar(d.id, ok)
  }
  const respaldo = await p.reservar(f, 'RESPALDO')
  if (respaldo.length === 0) return r
  const admins = await p.correosAdministracion().catch(() => [] as string[])
  for (const a of admins) {
    if (await p.enviar(a, ASUNTO_GRUPO, htmlGrupo(respaldo, f)).catch(() => false)) r.avisosGrupo++
    else r.avisosGrupoFallidos++
  }
  if (admins.length === 0) r.avisosGrupoFallidos++
  for (const d of respaldo) await registrar(d.id, r.avisosGrupo > 0)
  return r
}

/** Motivos con los que la base rechaza una reserva. Los tres primeros son normales (no hay nada que enviar). */
const MOTIVOS = ['APAGADO', 'NO_ES_MARTES', 'FUERA_DE_HORARIO', 'DEMASIADOS_DESTINATARIOS'] as const
export function motivoDeRechazo(mensaje: string): { motivo: string; normal: boolean } {
  const i = MOTIVOS.findIndex((m) => mensaje.includes(m))
  return i < 0 ? { motivo: 'ERROR_DE_BASE', normal: false } : { motivo: MOTIVOS[i], normal: i < 3 }
}
