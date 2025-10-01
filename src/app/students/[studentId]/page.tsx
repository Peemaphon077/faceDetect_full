import { supabaseServer } from '@/lib/supabaseServer'
import { notFound } from 'next/navigation'

export const dynamic = 'force-dynamic'

type PageProps = {
  params: Promise<{
    studentId: string
  }>
}

type Person = {
  id: number
  full_name: string
  student_id: string
  nickname: string
  profile_image_url: string | null
}

type HistoryRow = {
  id: string
  checked_at: string
  confidence: number | null
  snapshot_url: string | null
  model_version: string | null
  person_id: number | null
  nickname: string | null
}

function formatDateTime(value: string) {
  return new Date(value).toLocaleString('th-TH', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

export default async function StudentDetailPage({ params }: PageProps) {
  const { studentId } = await params
  const personId = Number(studentId)
  if (!Number.isFinite(personId)) {
    notFound()
  }

  const { data: person, error: personError } = await supabaseServer
    .from<Person>('detect')
    .select('id, full_name, student_id, nickname, profile_image_url')
    .eq('id', personId)
    .maybeSingle()

  if (personError) {
    throw new Error(personError.message)
  }

  if (!person) {
    notFound()
  }

  const { data: history, error: historyError } = await supabaseServer
    .from<HistoryRow>('v_checkins_with_person')
    .select('id, checked_at, confidence, snapshot_url, model_version, person_id, nickname')
    .or(`person_id.eq.${person.id},nickname.eq.${person.nickname}`)
    .order('checked_at', { ascending: false })

  if (historyError) {
    throw new Error(historyError.message)
  }

  const rows = (history ?? []).filter(row => {
    if (row.person_id === person.id) return true
    return (row.nickname ?? '').trim().toLowerCase() === person.nickname.trim().toLowerCase()
  })

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold">{person.full_name}</h1>
          <p className="text-slate-300 text-sm">ชื่อเล่น {person.nickname} • รหัสนิสิต {person.student_id}</p>
        </div>
        {person.profile_image_url ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={person.profile_image_url}
              alt={person.full_name}
              className="w-24 h-24 rounded-xl object-cover border border-white/20"
            />
          </>
        ) : null}
      </div>

      {rows.length === 0 ? (
        <p className="text-slate-300">ยังไม่มีประวัติที่บันทึกไว้</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-[720px] w-full text-sm border-separate border-spacing-y-2">
            <thead className="text-left text-slate-300 text-xs uppercase">
              <tr>
                <th className="px-3 py-2">เวลา</th>
                <th className="px-3 py-2">ความมั่นใจ</th>
                <th className="px-3 py-2">โมเดล</th>
                <th className="px-3 py-2">สแน็ปช็อต</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(row => (
                <tr key={row.id} className="bg-white/5">
                  <td className="px-3 py-3 align-top text-slate-200">{formatDateTime(row.checked_at)}</td>
                  <td className="px-3 py-3 align-top text-emerald-200">
                    {row.confidence != null ? `${(row.confidence * 100).toFixed(1)}%` : '—'}
                  </td>
                  <td className="px-3 py-3 align-top text-slate-200">{row.model_version ?? '—'}</td>
                  <td className="px-3 py-3 align-top">
                    {row.snapshot_url ? (
                      <a
                        href={row.snapshot_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-emerald-200 hover:text-emerald-100"
                      >
                        เปิดรูป
                      </a>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
