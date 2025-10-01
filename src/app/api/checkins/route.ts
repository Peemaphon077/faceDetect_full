import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabaseServer';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  if (!body || typeof body.label !== 'string' || body.label.trim().length === 0) {
    return NextResponse.json({ ok: false, error: 'invalid_label' }, { status: 400 });
  }

  const label = body.label.trim();
  const confidence =
    typeof body.confidence === 'number' && Number.isFinite(body.confidence)
      ? body.confidence
      : null;
  const snapshotUrl = typeof body.snapshotUrl === 'string' ? body.snapshotUrl : null;
  const modelVersion = typeof body.modelVersion === 'string' ? body.modelVersion : null;
  let personId = typeof body.personId === 'number' ? body.personId : null;
  const detectedAt = typeof body.detectedAt === 'string' ? body.detectedAt : new Date().toISOString();

  if (!personId) {
    const nickname = label.toLowerCase();
    const { data: fallbackMatch } = await supabaseServer
      .from('detect')
      .select('id, nickname, full_name')
      .order('id', { ascending: true })
      .ilike('nickname', nickname)
      .maybeSingle();

    if (fallbackMatch?.id) {
      personId = fallbackMatch.id;
    }
  }

  const insertPayload = {
    person_id: personId,
    label,
    confidence,
    snapshot_url: snapshotUrl,
    model_version: modelVersion,
    checked_at: detectedAt,
  };

  const { data, error } = await supabaseServer
    .from('checkins')
    .insert(insertPayload)
    .select('*')
    .single();

  if (error) {
    console.error('supabase insert error', error);
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true, record: data });
}
