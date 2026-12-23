import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, Mic, Square } from 'lucide-react';
import type { Invoke } from './ui';

interface VoiceTranscribeResponse {
  text: string;
  language?: string;
  durationMs: number;
  device?: string;
}

function int16ChunksToBase64(chunks: Int16Array[]): string {
  let total = 0;
  for (const c of chunks) total += c.length;
  const merged = new Int16Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }
  const bytes = new Uint8Array(merged.buffer);
  const step = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function downsampleTo16k(input: Float32Array, inputRate: number): Int16Array {
  if (inputRate <= 16000) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  const ratio = inputRate / 16000;
  const outLen = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    const avg = end > start ? sum / (end - start) : input[start] ?? 0;
    const clamped = Math.max(-1, Math.min(1, avg));
    out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  return out;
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
  const [level, setLevel] = useState(0);
  const [error, setError] = useState('');

  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const procRef = useRef<ScriptProcessorNode | null>(null);
  const pcmQueueRef = useRef<Int16Array[]>([]);
  const timerRef = useRef<number | null>(null);
  const liveTimerRef = useRef<number | null>(null);
  const liveInFlightRef = useRef(false);
  const sessionKeyRef = useRef('');
  const seqRef = useRef(0);
  const onPartialRef = useRef(onPartial);
  const onTextRef = useRef(onText);
  onPartialRef.current = onPartial;
  onTextRef.current = onText;

  // Pre-warm the local Whisper GPU worker once in the background when the room mounts
  // so clicking the mic streams text immediately without waiting for cold model load.
  useEffect(() => {
    if (disabled) return;
    const t = window.setTimeout(() => {
      void invoke('voice.transcribe', { warmup: true }).catch(() => {});
    }, 1200);
    return () => window.clearTimeout(t);
  }, [disabled, invoke]);

  const teardownAudio = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (liveTimerRef.current !== null) {
      window.clearInterval(liveTimerRef.current);
      liveTimerRef.current = null;
    }
    try { procRef.current?.disconnect(); } catch {}
    procRef.current = null;
    try { void ctxRef.current?.close(); } catch {}
    ctxRef.current = null;
    streamRef.current?.getTracks().forEach(t => t.stop());
    streamRef.current = null;
    setLevel(0);
  };

  useEffect(() => {
    return () => {
      seqRef.current++;
      teardownAudio();
    };
  }, []);

  async function flushPartial(seq: number, sessionId: string) {
    if (liveInFlightRef.current || seqRef.current !== seq || !onPartialRef.current) return;
    if (!pcmQueueRef.current.length) return;
    const batch = pcmQueueRef.current;
    pcmQueueRef.current = [];
    liveInFlightRef.current = true;
    try {
      const audioBase64 = int16ChunksToBase64(batch);
      const res = await invoke<VoiceTranscribeResponse>('voice.transcribe', {
        sessionId,
        audioBase64,
        mimeType: 'audio/pcm',
        partial: true,
      });
      if (seqRef.current !== seq) return;
      const text = (res?.text ?? '').trim();
      if (text) onPartialRef.current?.(text);
    } catch {
      // Transient partial errors will be surfaced on final pass if fatal.
    } finally {
      liveInFlightRef.current = false;
    }
  }

  async function startRecording() {
    setError('');
    if (!navigator.mediaDevices?.getUserMedia || typeof AudioContext === 'undefined') {
      setError('当前环境不支持实时麦克风录音');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;

      const ctx = new AudioContext();
      ctxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      procRef.current = processor;

      const sessionId = `vs-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      sessionKeyRef.current = sessionId;
      const seq = ++seqRef.current;
      pcmQueueRef.current = [];
      liveInFlightRef.current = false;
      onStart?.();

      processor.onaudioprocess = ev => {
        if (seqRef.current !== seq) return;
        const input = ev.inputBuffer.getChannelData(0);
        let sumSq = 0;
        for (let i = 0; i < input.length; i++) sumSq += input[i] * input[i];
        const rms = Math.sqrt(sumSq / input.length);
        setLevel(Math.min(1, rms * 6.5));
        pcmQueueRef.current.push(downsampleTo16k(input, ctx.sampleRate));
      };

      source.connect(processor);
      // Connect to a silent gain node so onaudioprocess fires without audio feedback.
      const mute = ctx.createGain();
      mute.gain.value = 0;
      processor.connect(mute);
      mute.connect(ctx.destination);

      setSeconds(0);
      setPhase('recording');
      timerRef.current = window.setInterval(() => setSeconds(prev => prev + 1), 1000);
      liveTimerRef.current = window.setInterval(() => {
        void flushPartial(seq, sessionId);
      }, 300);
    } catch (err) {
      teardownAudio();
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
    const sessionId = sessionKeyRef.current;
    seqRef.current++;
    const tailChunks = pcmQueueRef.current;
    pcmQueueRef.current = [];
    teardownAudio();
    if (!sessionId) {
      setPhase('idle');
      return;
    }
    setPhase('transcribing');
    void (async () => {
      try {
        const audioBase64 = tailChunks.length ? int16ChunksToBase64(tailChunks) : '';
        const res = await invoke<VoiceTranscribeResponse>('voice.transcribe', {
          sessionId,
          audioBase64,
          mimeType: 'audio/pcm',
          final: true,
        });
        const text = (res?.text ?? '').trim();
        if (text) {
          onTextRef.current(text);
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
  }

  function onClick() {
    if (phase === 'idle') void startRecording();
    else if (phase === 'recording') stopRecording();
  }

  const label =
    phase === 'recording'
      ? `正在实时听写（${formatDuration(seconds)}），点击停止`
      : phase === 'transcribing'
        ? '正在精修最终文字…'
        : error || '实时语音输入（RTX 4070 本地 Whisper 边说边出字）';

  const bars = [0.55, 1.0, 0.78, 0.48].map((weight, idx) => {
    const h = Math.round(4 + Math.min(1, level * weight + (level > 0.05 ? 0.15 : 0)) * 10);
    return <span key={idx} className="voice-wave-bar" style={{ height: `${h}px` }} />;
  });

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
          <Square size={10} fill="currentColor" />
          <span className="voice-wave" aria-hidden="true">{bars}</span>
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
