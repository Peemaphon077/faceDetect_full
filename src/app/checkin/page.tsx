'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '@/lib/supabaseClient';
import { uploadSnapshot } from '@/lib/uploadSnapshot';

type ModelBox = {
  x: number;
  y: number;
  width: number;
  height: number;
  label?: string;
  confidence?: number | null;
};

type PredictionState = {
  label: string;
  confidence: number | null;
  fullName?: string;
  studentId?: string;
  personId?: number;
  lastCheckinAt?: string | null;
  at: number;
};

type Person = {
  id: number;
  full_name: string;
  student_id: string;
  nickname: string;
};

const MIRROR_DISPLAY = false;
const MIN_SAVE_CONFIDENCE = 0.7;

export default function CheckinPage() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);

  const [camReady, setCamReady] = useState(false);
  const [starting, setStarting] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [prediction, setPrediction] = useState<PredictionState | null>(null);
  const [boxes, setBoxes] = useState<ModelBox[]>([]);
  const [latestDetections, setLatestDetections] = useState<PredictionState[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [now, setNow] = useState<Date>(new Date());

  const busyRef = useRef(false);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedLabelsRef = useRef<Map<string, number>>(new Map());

  const peopleIndex = useMemo(() => {
    const map = new Map<string, Person>();
    people.forEach(person => {
      if (person.nickname) {
        map.set(person.nickname.trim().toLowerCase(), person);
      }
    });
    return map;
  }, [people]);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const loadPeople = useCallback(async () => {
    const { data, error } = await supabase
      .from('detect')
      .select('id, full_name, student_id, nickname')
      .order('id', { ascending: true });
    if (error) throw error;
    setPeople(data ?? []);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        await loadPeople();
      } catch (loadErr) {
        const message = loadErr instanceof Error ? loadErr.message : String(loadErr);
        setError(prev => prev ?? message);
      }
    })();
  }, [loadPeople]);

  const stopStream = useCallback(() => {
    const stream = videoRef.current?.srcObject as MediaStream | null;
    stream?.getTracks().forEach(track => track.stop());
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCamReady(false);
  }, []);

  const startCamera = useCallback(async () => {
    setStarting(true);
    setError(null);
    try {
      stopStream();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        await video.play();
        setCamReady(true);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setError(`ไม่สามารถเข้าถึงกล้องได้: ${message}`);
    } finally {
      setStarting(false);
    }
  }, [stopStream]);

  useEffect(() => {
    startCamera();
    return () => {
      stopStream();
      if (pollTimerRef.current) {
        clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [startCamera, stopStream]);

  const captureBlob = useCallback(async (): Promise<Blob | null> => {
    const video = videoRef.current;
    if (!video) return null;
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return null;

    const width = video.videoWidth || video.clientWidth;
    const height = video.videoHeight || video.clientHeight;
    if (!width || !height) return null;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, width, height);

    return await new Promise(resolve => {
      canvas.toBlob(blob => resolve(blob ?? null), 'image/jpeg', 0.85);
    });
  }, []);

  const blobToDataUrl = useCallback(
    (blob: Blob) =>
      new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
          if (typeof reader.result === 'string') {
            resolve(reader.result);
          } else {
            reject(new Error('ไม่สามารถอ่านข้อมูลภาพได้'));
          }
        };
        reader.onerror = () => reject(reader.error ?? new Error('ไม่สามารถอ่านข้อมูลภาพได้'));
        reader.readAsDataURL(blob);
      }),
    []
  );

  const drawOverlay = useCallback(
    (target: ModelBox[]) => {
      const video = videoRef.current;
      const canvas = overlayRef.current;
      if (!video || !canvas) return;

      const sourceWidth = video.videoWidth || video.clientWidth;
      const sourceHeight = video.videoHeight || video.clientHeight;
      const displayWidth = video.clientWidth || sourceWidth;
      const displayHeight = video.clientHeight || sourceHeight;
      if (!sourceWidth || !sourceHeight || !displayWidth || !displayHeight) return;

      if (canvas.width !== displayWidth || canvas.height !== displayHeight) {
        canvas.width = displayWidth;
        canvas.height = displayHeight;
        canvas.style.width = `${displayWidth}px`;
        canvas.style.height = `${displayHeight}px`;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, displayWidth, displayHeight);

      target.forEach(box => {
        const normalized = box.width <= 1 && box.height <= 1;
        const rawX = normalized ? box.x * displayWidth : box.x;
        const rawY = normalized ? box.y * displayHeight : box.y;
        const boxW = normalized ? box.width * displayWidth : box.width;
        const boxH = normalized ? box.height * displayHeight : box.height;

        let x = rawX;
        if (MIRROR_DISPLAY) {
          x = displayWidth - (rawX + boxW);
        }
        x = Math.max(0, Math.min(x, displayWidth - boxW));
        const y = Math.max(0, Math.min(rawY, displayHeight - boxH));

        ctx.strokeStyle = '#22c55e';
        ctx.lineWidth = 3;
        ctx.strokeRect(x, y, boxW, boxH);

        const label = box.label ?? 'unknown';
        const confidenceText = box.confidence != null ? ` ${(box.confidence * 100).toFixed(1)}%` : '';
        const text = `${label}${confidenceText}`;

        ctx.font = '18px "Inter", sans-serif';
        ctx.textBaseline = 'middle';

        const metrics = ctx.measureText(text);
        const paddingX = 8;
        const textHeight = 24;
        const textWidth = metrics.width + paddingX * 2;
        const textX = Math.max(x, 0);
        const textY = Math.max(y - textHeight - 4, 0);

        ctx.fillStyle = 'rgba(34, 197, 94, 0.85)';
        ctx.fillRect(textX, textY, textWidth, textHeight);

        ctx.fillStyle = '#04160a';
        ctx.fillText(text, textX + paddingX, textY + textHeight / 2);
      });
    },
    []
  );

  useEffect(() => {
    drawOverlay(camReady ? boxes : []);
  }, [boxes, camReady, drawOverlay]);

  const runInference = useCallback(async () => {
    if (!camReady || busyRef.current) return;

    busyRef.current = true;
    setProcessing(true);
    try {
      const blob = await captureBlob();
      if (!blob) return;

      const dataUrl = await blobToDataUrl(blob);
      const response = await fetch('http://127.0.0.1:8000/predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image_base64: dataUrl }),
      });

      if (!response.ok) {
        throw new Error(`โมเดลตอบกลับด้วยสถานะ ${response.status}`);
      }

      const result = await response.json();
      const labelFromResult =
        typeof result?.prediction === 'string' && result.prediction.trim().length > 0
          ? result.prediction.trim()
          : null;
      const confidence =
        typeof result?.confidence === 'number' && Number.isFinite(result.confidence)
          ? result.confidence
          : null;

      const rawBoxes = Array.isArray(result?.boxes) ? result.boxes : [];
      const mapped: ModelBox[] = rawBoxes
        .map((box: unknown) => {
          if (!box || typeof box !== 'object') return null;
          const candidate = box as Record<string, unknown>;

          const pickNumber = (value: unknown, fallback: number) =>
            typeof value === 'number' && Number.isFinite(value) ? value : fallback;

          const pickLabel = (value: unknown, fallback: string) =>
            typeof value === 'string' && value.trim().length > 0 ? value : fallback;

          const pickConfidence = (value: unknown, fallback: number | null) =>
            typeof value === 'number' && Number.isFinite(value) ? value : fallback;

          const fallbackLabel = labelFromResult ?? 'unknown';
          const resolvedConfidence = pickConfidence(candidate.confidence, confidence);
          const resolvedLabel = pickLabel(candidate.label, fallbackLabel);

          return {
            x: pickNumber(candidate.x, 0.3),
            y: pickNumber(candidate.y, 0.2),
            width: pickNumber(candidate.width, 0.4),
            height: pickNumber(candidate.height, 0.5),
            label: resolvedLabel,
            confidence: resolvedConfidence,
          } satisfies ModelBox;
        })
        .filter((box): box is ModelBox => Boolean(box));

      if (mapped.length === 0) {
        setBoxes([]);
        setPrediction(null);
        setLatestDetections([]);
        setError(null);
        return;
      }

      mapped.sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0));

      const timestamp = Date.now();
      const detectionsForState: PredictionState[] = mapped.map(det => {
        const nickname = (det.label ?? labelFromResult ?? 'unknown').trim();
        const key = nickname.toLowerCase();
        const person = peopleIndex.get(key);

        return {
          label: nickname,
          confidence: det.confidence ?? confidence ?? null,
          fullName: person?.full_name,
          studentId: person?.student_id,
          personId: person?.id,
          lastCheckinAt: null,
          at: timestamp,
        } satisfies PredictionState;
      });

      const savedLabels = savedLabelsRef.current;
      const recordedMap = new Map<string, string>();

      const eligible = detectionsForState.filter(det => det.label !== 'unknown' && det.confidence != null && det.confidence >= MIN_SAVE_CONFIDENCE);

      for (const det of eligible) {
        const lastSaved = savedLabels.get(det.label);
        const timeSinceLast = lastSaved ? timestamp - lastSaved : Number.POSITIVE_INFINITY;
        if (timeSinceLast < 1000) {
          continue;
        }

        try {
          const imageUrl = await uploadSnapshot(blob);
          const detectedAtIso = new Date(timestamp).toISOString();
          const res = await fetch('/api/checkins', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              label: det.label,
              confidence: det.confidence,
              snapshotUrl: imageUrl,
              modelVersion: 'facenet-vggface2',
              personId: det.personId ?? null,
              detectedAt: detectedAtIso,
            }),
          });

          if (res.ok) {
            const body = await res.json().catch(() => ({}));
            const savedAt = body?.record?.checked_at ?? detectedAtIso;
            recordedMap.set(det.label, savedAt);
            savedLabels.set(det.label, timestamp);
          } else {
            const errText = await res.text().catch(() => 'unknown error');
            console.error('failed to persist checkin', res.status, errText);
          }
        } catch (saveErr) {
          console.error('save checkin error', saveErr);
        }
      }

      const decoratedDetections = detectionsForState.map(det => {
        const recordedAt = recordedMap.get(det.label);
        return recordedAt ? { ...det, lastCheckinAt: recordedAt } : det;
      });

      setBoxes(mapped);
      setPrediction(decoratedDetections[0] ?? null);
      setLatestDetections(decoratedDetections);

      setError(null);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setError(message);
      setBoxes([]);
      setPrediction(null);
      setLatestDetections([]);
    } finally {
      busyRef.current = false;
      setProcessing(false);
    }
  }, [blobToDataUrl, camReady, captureBlob, peopleIndex]);

  useEffect(() => {
    if (!camReady) {
      if (pollTimerRef.current) {
        clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      return;
    }

    let cancelled = false;

    const tick = async () => {
      if (cancelled) return;
      await runInference();
      if (cancelled) return;
      pollTimerRef.current = setTimeout(tick, 1000);
    };

    tick();

    return () => {
      cancelled = true;
      if (pollTimerRef.current) {
        clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [camReady, runInference]);

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between">
        <h1 className="text-3xl md:text-4xl font-bold">หน้าเช็คชื่อ</h1>
        <div className="text-right text-sm md:text-base text-slate-300">
          <div>
            {new Intl.DateTimeFormat('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit' }).format(now)}
          </div>
          <div>
            {new Intl.DateTimeFormat('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(now)}
          </div>
        </div>
      </div>

      {error && <div className="rounded-lg bg-rose-500/15 text-rose-200 px-4 py-3">{error}</div>}

      <div className="grid gap-6 items-start" style={{ gridTemplateColumns: 'minmax(720px, 1fr) 320px' }}>
        <div className="space-y-4">
          <div
            className="relative rounded-2xl overflow-hidden shadow-lg bg-black/30"
            style={{ width: '100%', maxWidth: '960px', aspectRatio: '16 / 9' }}
          >
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className="w-full h-full block object-cover"
              style={MIRROR_DISPLAY ? { transform: 'scaleX(-1)' } : undefined}
            />
            <canvas
              ref={overlayRef}
              className="absolute inset-0 pointer-events-none"
              style={MIRROR_DISPLAY ? { transform: 'scaleX(-1)' } : undefined}
            />

            {prediction && (
              <div className="absolute bottom-4 left-4 bg-black/60 backdrop-blur px-4 py-2 rounded-xl text-sm text-emerald-200">
                <div className="font-semibold text-base">{prediction.label}</div>
                {prediction.confidence != null && (
                  <div className="text-xs text-emerald-100/80">
                    ความมั่นใจ {(prediction.confidence * 100).toFixed(1)}%
                  </div>
                )}
                <div className="text-xs text-slate-200/70">
                  อัปเดต {new Date(prediction.at).toLocaleTimeString('th-TH', {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <span
              className={`inline-flex items-center rounded-full px-3 py-1 text-sm font-medium ${
                camReady
                  ? 'bg-emerald-600/20 text-emerald-300'
                  : starting
                  ? 'bg-amber-600/20 text-amber-300'
                  : 'bg-rose-600/20 text-rose-300'
              }`}
            >
              {camReady ? 'กล้องพร้อมใช้งาน' : starting ? 'กำลังเปิดกล้อง…' : 'กล้องยังไม่พร้อม'}
            </span>

            <span className="inline-flex items-center rounded-full px-3 py-1 text-sm font-medium bg-white/10 text-slate-100">
              {processing ? 'กำลังประมวลผลภาพ…' : 'ระบบตรวจจับอัตโนมัติทำงานอยู่'}
            </span>

            <button
              onClick={startCamera}
              type="button"
              className="px-3 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-slate-100 text-sm disabled:opacity-50"
              disabled={starting}
            >
              รีเฟรชกล้อง
            </button>
          </div>
        </div>

        <aside className="space-y-4 w-full max-w-sm">
          <div className="rounded-2xl bg-white/5 border border-white/10 p-4 h-[420px] flex flex-col">
            <h2 className="font-semibold text-lg text-white mb-3 shrink-0">ตรวจพบในเฟรมปัจจุบัน</h2>
            {latestDetections.length === 0 ? (
              <p className="text-slate-300 text-sm">ยังไม่พบใบหน้าที่ชัดเจน</p>
            ) : (
              <div className="space-y-3 overflow-y-auto pr-1">
                {latestDetections.map((item, index) => (
                  <div key={`${item.label}-${item.at}-${index}`} className="rounded-xl bg-white/8 border border-white/10 px-3 py-2">
                    <div className="flex items-center justify-between">
                      <span className="text-emerald-200 font-semibold text-base">{item.label}</span>
                      {item.lastCheckinAt && (
                        <span className="text-xs text-slate-300">
                          {new Date(item.lastCheckinAt).toLocaleString('th-TH', {
                            day: '2-digit',
                            month: '2-digit',
                            year: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                          })}
                        </span>
                      )}
                    </div>
                    {item.confidence != null && (
                      <div className="text-xs text-emerald-100/80">
                        ความมั่นใจ {(item.confidence * 100).toFixed(1)}%
                      </div>
                    )}
                    <div className="text-xs text-slate-200/80">
                      ชื่อจริง {item.fullName ?? 'ไม่พบข้อมูล'}
                    </div>
                    <div className="text-xs text-slate-200/70">
                      รหัสนิสิต {item.studentId ?? 'ไม่ทราบ'}
                    </div>
                    {item.lastCheckinAt && (
                      <div className="text-xs text-slate-200/60">
                        เวลา Supabase{' '}
                        {new Date(item.lastCheckinAt).toLocaleString('th-TH', {
                          day: '2-digit',
                          month: '2-digit',
                          year: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
