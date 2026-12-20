import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { sendPlainEmail } from '@/lib/services/email'
import { ejecutarRecordatorio, esFranja, motivoDeRechazo, type Destinatario } from '@/lib/domain/recordatorio/recordatorioPago'

// Recordatorio de pago de los martes (7:00, 15:00 y 18:00 de Bogotá). Lo llama un temporizador del servidor
// Oracle: en el plan Hobby de Vercel las tareas programadas no garantizan la hora exacta.
// Igual que mantenimiento-diario, no exige secreto: la base (00094) solo reserva si está encendido, es martes,
// es la hora y no se envió antes, así que llamarla de más no envía nada. La respuesta solo trae cantidades.
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(request: Request) {
  const franja = new URL(request.url).searchParams.get('franja')
  if (!esFranja(franja)) return NextResponse.json({ success: false, motivo: 'FRANJA_INVALIDA' }, { status: 400 })

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, { auth: { persistSession: false } })
  try {
    const resumen = await ejecutarRecordatorio({
      reservar: async (f, canal) => {
        const { data, error } = await db.rpc('recordatorio_pago_reservar', { p_franja: f, p_canal: canal })
        if (error) throw new Error(error.message)
        return (data ?? []) as Destinatario[]
      },
      registrar: async (id, estado) => {
        const { error } = await db.rpc('recordatorio_pago_resultado', { p_id: id, p_estado: estado })
        if (error) throw new Error(error.message)
      },
      correosAdministracion: async () => {
        const { data, error } = await db.from('admin_users').select('id').eq('activo', true).eq('role', 'SUPER_ADMIN')
        if (error) throw new Error(error.message)
        const correos = await Promise.all((data ?? []).map(async (a) => (await db.auth.admin.getUserById(a.id)).data.user?.email))
        return correos.filter((c): c is string => !!c)
      },
      enviar: sendPlainEmail,
    }, franja)
    const fallas = resumen.fallidos + resumen.sinRegistrar + resumen.avisosGrupoFallidos
    if (fallas > 0) console.error('[CRON recordatorio-pago] Envío con fallas:', resumen)
    return NextResponse.json({ success: fallas === 0, ...resumen })
  } catch (err) {
    const { motivo, normal } = motivoDeRechazo(err instanceof Error ? err.message : '')
    if (normal) return NextResponse.json({ success: true, motivo })
    console.error('[CRON recordatorio-pago]', motivo, err)
    return NextResponse.json({ success: false, motivo }, { status: 500 })
  }
}
