import { NextResponse } from 'next/server';
import { records, students } from '../_data';
import fs from 'node:fs';
import path from 'node:path';

// ใช้ fetch ที่มีอยู่ใน Next.js runtime ได้เลย

export const runtime = 'nodejs';

const CANDIDATE_EXTS = ['.jpg', '.jpeg', '.png', '.webp'];

function findStudentImagePublicPath(studentCode: string): string | null {
  const publicDir = path.join(process.cwd(), 'public', 'students');
  for (const ext of CANDIDATE_EXTS) {
    const abs = path.join(publicDir, `${studentCode}${ext}`);
    if (fs.existsSync(abs)) {
      return `/students/${studentCode}${ext}`;
    }
  }
  return null;
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const image: string | undefined = body?.image; // dataURL จากกล้อง

  // ตัวอย่าง features ที่จะส่งไปโมเดล (แก้ตามจริง)
  const features = [1, 2, 3, 4];

  // เรียก FastAPI
  const fastApiUrl = 'http://127.0.0.1:8000/predict';
  let prediction = null;
  try {
    const res = await fetch(fastApiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ features }),
    });
    const result = await res.json();
    prediction = result.prediction;
  } catch (e) {
    prediction = 'error';
  }

  // mock: สมมติอัลกอริทึมรู้จำได้เป็นนิสิตคนแรก
  const stu = students[0];
  const referenceUrl = findStudentImagePublicPath(stu.code) ?? '';

  const rec = {
    id: 'r-' + (records.length + 1),
    studentId: stu.id,
    studentCode: stu.code,
    fullName: `${stu.firstName} ${stu.lastName}`,
    nickname: stu.nickname ?? null,
    capturedUrl: image ?? '',
    referenceUrl,
    timestamp: new Date().toISOString(),
    prediction, // เพิ่มผลลัพธ์จากโมเดล
  };

  records.unshift(rec);
  return NextResponse.json({ ok: true, record: rec });
}