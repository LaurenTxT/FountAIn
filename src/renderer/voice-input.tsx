import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, Mic, Square } from 'lucide-react';
import type { Invoke } from './ui';

interface VoiceTranscribeResponse {
  text: string;
  language?: string;
  durationMs: number;
  device?: string;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4',
  ];
  return candidates.find(type => MediaRecorder.isTypeSupported(type));
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function VoiceInputButton({
  invoke,
  disabled,
  onStart,
  onPartial,
  onText,
}: {
  invoke: Invoke;
  disabled?: boolean;
  onStart?: () => void;
  onPartial?: (text: string) => void;
  onText: (text: string) => void;
}) {
  const [phase, setPhase] = useState<'idle' | 'recording' | 'transcribing'>('idle');
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState('');
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const liveTimerRef = useRef<number | null>(null);
  const liveInFlightRef = useRef(false);
  const lastLiveBytesRef = useRef(0);
  const sessionIdRef = useRef(0);
  const mimeRef = useRef('audio/webm');

  const stopStream = () => {
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
  };

  const clearTimers = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (liveTimerRef.current !== null) {
      window.clearInterval(liveTimerRef.current);
      liveTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      sessionIdRef.current++;
      clearTimers();
      try { recorderRef.current?.stop(); } catch {}
      stopStream();
    };
  }, []);

  async function runPartial(sessionId: number) {
    if (liveInFlightRef.current || !onPartial) return;
    if (sessionIdRef.current !== sessionId) return;
    const chunks = chunksRef.current;
    if (!chunks.length) return;
    const totalBytes = chunks.reduce((sum, b) => sum + b.size, 0);
    if (totalBytes < 1200 || totalBytes === lastLiveBytesRef.current) return;
    lastLiveBytesRef.current = totalBytes;
    liveInFlightRef.current = true;
    try {
      const blob = new Blob(chunks, { type: mimeRef.current });
      const buf = await blob.arrayBuffer();
      if (sessionIdRef.current !== sessionId) return;
      const audioBase64 = arrayBufferToBase64(buf);
      const result = await invoke<VoiceTranscribeResponse>('voice.transcribe', {
        audioBase64,
        mimeType: mimeRef.current,
        partial: true,
      });
      if (sessionIdRef.current !== sessionId) return;
      const text = (result?.text ?? '').trim();
      if (text) onPartial(text);
    } catch {
      // Ignore transient partial errors; final pass will handle reporting.
    } finally {
      liveInFlightRef.current = false;
    }
  }

  async function startRecording() {
    setError('');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('当前环境不支持麦克风录音');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mimeType = pickMimeType();
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorderRef.current = recorder;
      mimeRef.current = recorder.mimeType || mimeType || 'audio/webm';
      chunksRef.current = [];
      lastLiveBytesRef.current = 0;
      liveInFlightRef.current = false;
      const sessionId = ++sessionIdRef.current;
      onStart?.();

      recorder.ondataavailable = ev => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        clearTimers();
        stopStream();
        const blobType = mimeRef.current;
        const blob = new Blob(chunksRef.current, { type: blobType });
        chunksRef.current = [];
        if (blob.size < 400) {
          setPhase('idle');
          setSeconds(0);
          return;
        }
        setPhase('transcribing');
        void (async () => {
          try {
            const buf = await blob.arrayBuffer();
            const audioBase64 = arrayBufferToBase64(buf);
            const result = await invoke<VoiceTranscribeResponse>('voice.transcribe', {
              audioBase64,
              mimeType: blobType,
              partial: false,
            });
            const text = (result?.text ?? '').trim();
            if (text) {
              onText(text);
            } else {
              setError('未识别到清晰语音');
            }
          } catch (err) {
            setError((err as Error).message || '语音转写失败');
          } finally {
            setPhase('idle');
            setSeconds(0);
          }
        })();
      };

      recorder.start(250);
      setSeconds(0);
      setPhase('recording');
      timerRef.current = window.setInterval(() => {
        setSeconds(prev => prev + 1);
      }, 1000);
      if (onPartial) {
        liveTimerRef.current = window.setInterval(() => {
          void runPartial(sessionId);
        }, 900);
      }
    } catch (err) {
      stopStream();
      setPhase('idle');
      const msg = (err as Error).message || '';
      if (/Permission|NotAllowed|denied/i.test(msg)) {
        setError('麦克风权限被拒绝，请在系统设置中允许访问麦克风');
      } else if (/NotFound/i.test(msg)) {
        setError('未检测到可用的麦克风设备');
      } else {
        setError(msg || '无法开启麦克风');
      }
    }
  }

  function stopRecording() {
    sessionIdRef.current++;
    clearTimers();
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    } else {
      stopStream();
      setPhase('idle');
    }
  }

  function onClick() {
    if (phase === 'idle') {
      void startRecording();
    } else if (phase === 'recording') {
      stopRecording();
    }
  }

  const label =
    phase === 'recording'
      ? `正在实时听写（${formatDuration(seconds)}），点击停止`
      : phase === 'transcribing'
        ? '正在精修最终文字…'
        : error || '实时语音输入（本地 Whisper 边说边出字）';

  return (
    <button
      type="button"
      className={`composer-tool voice-input-btn ${phase === 'recording' ? 'recording' : ''} ${phase === 'transcribing' ? 'transcribing' : ''} ${error ? 'has-error' : ''}`}
      aria-label={label}
      aria-pressed={phase === 'recording'}
      title={label}
      disabled={disabled || phase === 'transcribing'}
      onClick={onClick}
    >
      {phase === 'recording' ? (
        <>
          <Square size={12} fill="currentColor" />
          <span className="voice-input-timer">{formatDuration(seconds)}</span>
        </>
      ) : phase === 'transcribing' ? (
        <LoaderCircle size={15} className="spin" />
      ) : (
        <Mic size={16} />
      )}
    </button>
  );
}
