// src/components/CameraCheckin.tsx
'use client'

import { useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabaseClient'
import { uploadSnapshot } from '@/lib/uploadSnapshot'
import { toKey } from '@/lib/toKey'

type Person = {
  id: number
  full_name: string
  nickname: string
  student_id: string
}

export default function CameraCheckin() {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  const [people, setPeople] = useState<Person[]>([])
  const [selectedId, setSelectedId] = useState<number | ''>('')
  const [filter, setFilter] = useState('')
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [last, setLast] = useState<{ label: string; snapshot: string; at: string } | null>(null)

  // 1) เปิดกล้อง + โหลดรายชื่อจาก Supabase
  useEffect(() => {
    let stream: MediaStream
    ;(async () => {
      try {
        // กล้อง
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false })
        if (videoRef.current) {
          videoRef.current.srcObject = stream
          await videoRef.current.play()
          setReady(true)
        }

        // รายชื่อ
        const { data, error } = await supabase
          .from('detect')
          .select('id, full_name, nickname, student_id')
          .order('id', { ascending: true })
        if (error) throw error
        setPeople(data || [])
      } catch (e: any) {
        setError(e?.message || 'ไม่สามารถเริ่มระบบได้')
      }
    })()
    return () => { if (stream) stream.getTracks().forEach(t => t.stop()) }
  }, [])

  // 2) ถ่ายรูปจาก <video> เป็น Blob
  async function captureFrame(): Promise<Blob> {
    const video = videoRef.current!
    const canvas = canvasRef.current!
    const w = video.videoWidth
    const h = video.videoHeight
    canvas.width = w; canvas.height = h
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(video, 0, 0, w, h)
    const blob: Blob = await new Promise(resolve => canvas.toBlob(b => resolve(b as Blob), 'image/jpeg', 0.92)!)
    return blob
  }

  // 3) กดเช็คชื่อ (ไม่ใช้โมเดล — เลือกคนจากลิสต์)
  async function handleCheckin() {
    setError(null)
    if (!selectedId) { setError('กรุณาเลือกบุคคล'); return }
    setBusy(true)
    try {
      const person = people.find(p => p.id === Number(selectedId))!
      const blob = await captureFrame()
      const snapshot_url = await uploadSnapshot(blob)

      // label ใช้ nickname ของคนที่เลือก
      const label = person.nickname
      const confidence = 1.0 // ไม่ใช้โมเดล → ตั้งเป็น 1.0
      const model_version = 'manual-v1'

      // บันทึกผ่าน API จริง (service role) → Supabase
      const res = await fetch('/api/checkin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label, confidence, snapshot_url, model_version })
      })
      const body = await res.json()
      if (!res.ok || !body?.ok) throw new Error(body?.reason || body?.error || 'บันทึกไม่สำเร็จ')

      setLast({ label, snapshot: snapshot_url, at: new Date().toISOString() })
    } catch (e: any) {
      setError(e?.message || 'เกิดข้อผิดพลาด')
    } finally {
      setBusy(false)
    }
  }

  // ลิสต์กรองชื่อ
  const filtered = people.filter(p => {
    const q = filter.trim().toLowerCase()
    if (!q) return true
    return (
      p.full_name.toLowerCase().includes(q) ||
      p.nickname.toLowerCase().includes(q) ||
      p.student_id.toLowerCase().includes(q)
    )
  })

  return (
    <div className="space-y-4">
      <div className="grid md:grid-cols-[1fr,320px] gap-4 items-start">
        <div className="rounded-xl overflow-hidden bg-black aspect-video">
          <video ref={videoRef} className="w-full h-full object-cover" playsInline muted />
        </div>

        <div className="p-3 rounded-xl border border-white/10 bg-white/5 space-y-3">
          <h3 className="font-semibold">เช็คชื่อ (เลือกจากฐานข้อมูล)</h3>

          <input
            value={filter}
            onChange={e => setFilter(e.target.value)}
            placeholder="ค้นหา: ชื่อจริง/ชื่อเล่น/รหัสนิสิต"
            className="w-full px-3 py-2 rounded bg-white/10"
          />

          <select
            value={selectedId}
            onChange={e => setSelectedId(e.target.value ? Number(e.target.value) : '')}
            className="w-full px-3 py-2 rounded bg-white/10"
          >
            <option value="">— เลือกบุคคล —</option>
            {filtered.map(p => (
              <option key={p.id} value={p.id}>
                #{p.id} • {p.full_name} ({p.nickname}) • {p.student_id}
              </option>
            ))}
          </select>

          <button
            disabled={!ready || !selectedId || busy}
            onClick={handleCheckin}
            className="px-4 py-2 rounded-lg bg-white text-black disabled:opacity-50"
          >
            {busy ? 'กำลังบันทึก…' : 'ถ่ายรูป & บันทึกเช็คชื่อ'}
          </button>

          {error && <p className="text-red-300 text-sm">⚠️ {error}</p>}

          {last && (
            <div className="mt-2 text-sm space-y-1">
              <div>บันทึกล่าสุด: <b>{last.label}</b> (key: <code>{toKey(last.label)}</code>)</div>
              <div>เวลา: {new Date(last.at).toLocaleString()}</div>
              <div className="rounded overflow-hidden border border-white/10">
                <img src={last.snapshot} alt="snapshot" className="w-full" />
              </div>
            </div>
          )}
        </div>
      </div>

      <canvas ref={canvasRef} className="hidden" />
    </div>
  )
}
