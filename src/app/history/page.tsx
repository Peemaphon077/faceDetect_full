// src/app/history/page.tsx
'use client'

import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabaseClient'
import Link from 'next/link'
type Row = {
  id: string
  checked_at: string | null
  confidence: number | null
  snapshot_url: string | null
  model_version: string | null
  person_id: number | null
  full_name: string
  student_id: string | null
  nickname: string
  profile_image_url: string | null
}

export default function HistoryPage() {
  const [items, setItems] = useState<Row[]>([])   // ← แก้ตรงนี้
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    (async () => {
      try {
        const { data, error } = await supabase
          .from('v_checkins_with_person')
          .select('*')
          .order('checked_at', { ascending: false })

        if (error) throw error
        setItems((data ?? []) as Row[])
      } catch (e) {
        const message = e instanceof Error ? e.message : 'โหลดข้อมูลไม่สำเร็จ'
        setErr(message)
      } finally {
        setLoading(false)
      }
    })()
  }, [])

  if (loading) return <p>กำลังโหลด…</p>
  if (err) return <p className="text-red-300">⚠️ {err}</p>
  if (!items.length) return <p>ยังไม่มีประวัติ</p>

  return (
    <div className="space-y-5">
      <div className="flex items-center justify_between flex-wrap gap-3">
        <h1 className="text-3xl font-semibold">ประวัติทั้งหมด</h1>
        <span className="text-sm text-slate-300">รวม {items.length} รายการ</span>
      </div>

      <div className="overflow-x-auto">
        <table className="min-w-[720px] w-full text-sm border-separate border-spacing-y-2">
          <thead className="text-left text-slate-300 text-xs uppercase">
            <tr>
              <th className="px-3 py-2">เวลา</th>
              <th className="px-3 py-2">ชื่อ</th>
              <th className="px-3 py-2">ชื่อเล่น</th>
              <th className="px-3 py-2">รหัสนิสิต</th>
              <th className="px-3 py-2">ความมั่นใจ</th>
              <th className="px-3 py-2">โมเดล</th>
              <th className="px-3 py-2">สแน็ปช็อต</th>
              <th className="px-3 py-2">โปรไฟล์</th>
            </tr>
          </thead>
          <tbody>
            {items.map(it => (
              <tr key={it.id} className="bg-white/5">
                <td className="px-3 py-3 align-top text-slate-200">
                  {it.checked_at ? new Date(it.checked_at).toLocaleString('th-TH', {
                    day: '2-digit',
                    month: '2-digit',
                    year: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  }) : '—'}
                </td>
                <td className="px-3 py-3 align-top text-white font-semibold">{it.full_name}</td>
                <td className="px-3 py-3 align-top text-slate-100">{it.nickname}</td>
                <td className="px-3 py-3 align-top text-slate-200">{it.student_id ?? '—'}</td>
                <td className="px-3 py-3 align-top text-emerald-200">
                  {it.confidence != null ? `${(Number(it.confidence) * 100).toFixed(1)}%` : '—'}
                </td>
                <td className="px-3 py-3 align-top text-slate-200">{it.model_version ?? '—'}</td>
                <td className="px-3 py-3 align-top">
                  {it.snapshot_url ? (
                    <a
                      href={it.snapshot_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-2 text-emerald-200 hover:text-emerald-100"
                    >
                      <span>เปิดรูป</span>
                    </a>
                  ) : (
                    <span className="text-slate-400">—</span>
                  )}
                </td>
                <td className="px-3 py-3 align-top">
                  {it.person_id ? (
                    <Link href={`/students/${it.person_id}`} className="text-emerald-200 hover:text-emerald-100">
                      ดูโปรไฟล์
                    </Link>
                  ) : (
                    <span className="text-slate-400">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
