import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

export interface VoiceTranscribeParams {
  audioBase64?: string;
  mimeType?: string;
  language?: string;
  model?: string;
  partial?: boolean;
  /** Streaming session id: appends raw 16kHz Int16 PCM deltas in-memory without temp files. */
  sessionId?: string;
  /** Finalize and clear an active streaming session. */
  final?: boolean;
  /** Pre-load the Whisper model into VRAM/RAM without transcribing audio. */
  warmup?: boolean;
}

export interface VoiceTranscribeResult {
  text: string;
  language?: string;
  durationMs: number;
  device?: string;
}

const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const IDLE_TIMEOUT_MS = 5 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 120 * 1000;

const WORKER_SCRIPT = `
import base64, json, os, site, sys, traceback

# Register pip-installed NVIDIA CUDA/cuDNN DLL directories on Windows so ctranslate2 uses GPU automatically.
if os.name == "nt":
    dll_dirs = []
    for sp in (list(site.getsitepackages()) + [site.getusersitepackages()]):
        for sub in ("nvidia/cublas/bin", "nvidia/cudnn/bin", "nvidia/cuda_nvrtc/bin"):
            cand = os.path.join(sp, *sub.split("/"))
            if os.path.isdir(cand):
                dll_dirs.append(cand)
    for d in dll_dirs:
        try:
            os.add_dll_directory(d)
        except Exception:
            pass
    if dll_dirs:
        os.environ["PATH"] = os.pathsep.join(dll_dirs) + os.pathsep + os.environ.get("PATH", "")

import numpy as np

model = None
loaded_spec = None
active_device = "cpu"
force_cpu = False
sessions = {}

def load_model(name, cpu_only=False):
    global model, loaded_spec, active_device, force_cpu
    if cpu_only:
        force_cpu = True
    if model is not None and loaded_spec == name and (not force_cpu or active_device == "cpu"):
        return model
    from faster_whisper import WhisperModel
    devices = (("cpu", "int8"),) if force_cpu else (("cuda", "float16"), ("cpu", "int8"))
    last_err = None
    for offline in (True, False):
        for dev, ctype in devices:
            try:
                m = WhisperModel(name, device=dev, compute_type=ctype, local_files_only=offline)
                model = m
                loaded_spec = name
                active_device = dev
                return m
            except Exception as exc:
                last_err = exc
    raise last_err if last_err is not None else RuntimeError("failed to load whisper model")

def decode_audio_16k(audio_path):
    import av
    container = av.open(audio_path)
    try:
        resampler = av.audio.resampler.AudioResampler(format="s16", layout="mono", rate=16000)
        chunks = []
        for frame in container.decode(audio=0):
            for out in resampler.resample(frame):
                chunks.append(out.to_ndarray().reshape(-1))
        for out in resampler.resample(None):
            chunks.append(out.to_ndarray().reshape(-1))
    finally:
        container.close()
    if not chunks:
        return np.zeros(0, dtype=np.float32)
    return np.concatenate(chunks).astype(np.float32) / 32768.0

import re
HALLUCINATION_RE = re.compile(
    r"(?:字幕\\s*(?:by|提供|制作|组)|索兰娅|索蘭婭|请不吝点赞|請不吝點讚|订阅\\s*转发|感謝觀看|感谢观看|谢谢观看|謝謝觀看|amara\\.org|优优独播剧场|中文字幕|字幕志愿者|明镜与点点)",
    re.IGNORECASE,
)

def transcribe_array(m, model_name, audio, lang, is_partial):
    if audio.size < 1600:
        return "", None
    # Reject background hum / near-silence before calling Whisper.
    if float(np.sqrt(np.mean(audio * audio))) < 0.006:
        return "", None
    def run_decode(mdl):
        segs, inf = mdl.transcribe(
            audio,
            language=lang or "zh",
            beam_size=1 if is_partial else 5,
            best_of=1 if is_partial else 5,
            condition_on_previous_text=not is_partial,
            vad_filter=not is_partial,
            vad_parameters={"min_silence_duration_ms": 400},
            without_timestamps=is_partial,
            no_speech_threshold=0.55,
            log_prob_threshold=-0.8,
            compression_ratio_threshold=2.2,
        )
        parts = []
        for seg in segs:
            if getattr(seg, "no_speech_prob", 0.0) > 0.6:
                continue
            if getattr(seg, "avg_logprob", 0.0) < -1.0:
                continue
            t = (seg.text or "").strip()
            if not t or HALLUCINATION_RE.search(t):
                continue
            parts.append(t)
        return "".join(parts).strip(), inf
    try:
        return run_decode(m)
    except Exception as infer_err:
        if active_device == "cuda" and any(k in str(infer_err).lower() for k in ("cublas", "cudnn", "cuda", "dll", "shared object")):
            m = load_model(model_name, cpu_only=True)
            return run_decode(m)
        raise

sys.stdout.write(json.dumps({"ready": True}) + "\\n")
sys.stdout.flush()

for raw in sys.stdin:
    raw = raw.strip()
    if not raw:
        continue
    req_id = None
    try:
        req = json.loads(raw)
        req_id = req.get("id")
        model_name = req.get("model") or "small"
        lang = req.get("language") or None
        m = load_model(model_name)

        if req.get("warmup"):
            resp = {"id": req_id, "ok": True, "text": "", "device": active_device}
            sys.stdout.write(json.dumps(resp, ensure_ascii=True) + "\\n")
            sys.stdout.flush()
            continue

        sid = req.get("sessionId")
        is_final = bool(req.get("final"))
        is_partial = bool(req.get("partial")) and not is_final
        pcm_b64 = req.get("pcmBase64")

        if sid:
            st = sessions.setdefault(sid, {"committed": "", "buf": np.zeros(0, dtype=np.float32)})
            if pcm_b64:
                raw_bytes = base64.b64decode(pcm_b64)
                if len(raw_bytes) >= 2:
                    delta = np.frombuffer(raw_bytes[:len(raw_bytes) - (len(raw_bytes) % 2)], dtype=np.int16).astype(np.float32) / 32768.0
                    st["buf"] = np.concatenate([st["buf"], delta]) if st["buf"].size else delta

            # Sliding-window commit: when buffer exceeds 8s, freeze the settled prefix before a pause so streaming stays O(1) fast.
            if not is_final and st["buf"].size > 16000 * 8:
                # Look for the quietest 0.25s window between 3s and 6.5s to split cleanly without cutting a word.
                best_pos = 16000 * 5
                best_rms = 1e9
                win = 4000
                for pos in range(16000 * 3, min(st["buf"].size - win, 16000 * 7), 1600):
                    seg = st["buf"][pos:pos + win]
                    rms = float(np.sqrt(np.mean(seg * seg)))
                    if rms < best_rms:
                        best_rms = rms
                        best_pos = pos + win // 2
                head = st["buf"][:best_pos]
                st["buf"] = st["buf"][best_pos:]
                head_txt, _ = transcribe_array(m, model_name, head, lang, False)
                if head_txt:
                    st["committed"] = (st["committed"] + head_txt).strip()

            tail_txt, info = transcribe_array(m, model_name, st["buf"], lang, is_partial)
            full_text = (st["committed"] + tail_txt).strip()
            if is_final:
                sessions.pop(sid, None)
            resp = {
                "id": req_id,
                "ok": True,
                "text": full_text,
                "language": getattr(info, "language", None),
                "device": active_device,
            }
        else:
            audio = decode_audio_16k(req["path"])
            text, info = transcribe_array(m, model_name, audio, lang, is_partial)
            resp = {
                "id": req_id,
                "ok": True,
                "text": text,
                "language": getattr(info, "language", None),
                "device": active_device,
            }
    except Exception as exc:
        resp = {
            "id": req_id,
            "ok": False,
            "error": str(exc),
            "trace": traceback.format_exc(),
        }
    sys.stdout.write(json.dumps(resp, ensure_ascii=True) + "\\n")
    sys.stdout.flush()
`;

interface PendingRequest {
  resolve: (value: { text: string; language?: string; device?: string }) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

class WhisperWorker {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private pending = new Map<number, PendingRequest>();
  private nextId = 1;
  private idleTimer: NodeJS.Timeout | null = null;
  private readyPromise: Promise<void> | null = null;

  private touchIdle() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.dispose(), IDLE_TIMEOUT_MS);
    this.idleTimer.unref?.();
  }

  private ensure(): Promise<void> {
    if (this.proc && !this.proc.killed && this.readyPromise) {
      this.touchIdle();
      return this.readyPromise;
    }
    const python = process.env.FOUNTAIN_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
    const cleanEnv: NodeJS.ProcessEnv = { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' };
    for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy']) {
      const val = cleanEnv[key];
      if (val && !/^https?:\/\/[^/\s]+/i.test(val) && !/^socks[45]h?:\/\/[^/\s]+/i.test(val)) {
        delete cleanEnv[key];
      }
    }
    const proc = spawn(python, ['-u', '-c', WORKER_SCRIPT], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: cleanEnv,
    });
    this.proc = proc;

    let stderrBuf = '';
    proc.stderr.on('data', chunk => {
      stderrBuf = (stderrBuf + String(chunk)).slice(-1500);
    });

    const rl = readline.createInterface({ input: proc.stdout });
    const readyPromise = new Promise<void>((resolve, reject) => {
      let settled = false;
      const fail = (err: Error) => {
        if (!settled) {
          settled = true;
          reject(err);
        }
      };

      const startupTimer = setTimeout(() => {
        fail(new Error('语音识别服务启动超时，请确认本机已安装 Python 与 faster-whisper。'));
      }, 20000);

      rl.on('line', line => {
        const trimmed = line.trim();
        if (!trimmed) return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(trimmed) as Record<string, unknown>;
        } catch {
          return;
        }
        if (msg.ready) {
          if (!settled) {
            settled = true;
            clearTimeout(startupTimer);
            resolve();
          }
          return;
        }
        const id = typeof msg.id === 'number' ? msg.id : -1;
        const entry = this.pending.get(id);
        if (!entry) return;
        this.pending.delete(id);
        clearTimeout(entry.timer);
        if (msg.ok) {
          entry.resolve({
            text: String(msg.text ?? ''),
            language: typeof msg.language === 'string' ? msg.language : undefined,
            device: typeof msg.device === 'string' ? msg.device : undefined,
          });
        } else {
          const rawErr = String(msg.error ?? '语音转写失败');
          if (/No module named ['"]faster_whisper['"]/i.test(rawErr)) {
            entry.reject(new Error('本机尚未安装 faster-whisper，请运行: python -m pip install faster-whisper'));
          } else {
            entry.reject(new Error(rawErr));
          }
        }
      });

      proc.on('error', err => {
        clearTimeout(startupTimer);
        fail(new Error(`无法启动 Python 语音识别进程：${err.message}`));
        this.rejectAll(new Error(`语音识别进程异常退出：${err.message}`));
        this.proc = null;
        this.readyPromise = null;
      });

      proc.on('exit', code => {
        clearTimeout(startupTimer);
        const detail = stderrBuf.trim() ? `（${stderrBuf.trim().slice(0, 200)}）` : '';
        const err = new Error(`语音识别进程已退出（code=${code ?? 'unknown'}）${detail}`);
        fail(err);
        this.rejectAll(err);
        this.proc = null;
        this.readyPromise = null;
      });
    });

    this.readyPromise = readyPromise;
    this.touchIdle();
    return readyPromise;
  }

  private rejectAll(err: Error) {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(err);
    }
    this.pending.clear();
  }

  async send(payloadObj: Record<string, unknown>) {
    await this.ensure();
    if (!this.proc || this.proc.killed) {
      throw new Error('语音识别进程不可用，请重试。');
    }
    const id = this.nextId++;
    this.touchIdle();
    return new Promise<{ text: string; language?: string; device?: string }>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('语音转写超时（首次使用会自动下载模型，请稍后重试）。'));
      }, REQUEST_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, timer });
      const payload = JSON.stringify({ id, ...payloadObj }) + '\n';
      this.proc!.stdin.write(payload, err => {
        if (err) {
          clearTimeout(timer);
          this.pending.delete(id);
          reject(new Error(`发送音频任务失败：${err.message}`));
        }
      });
    });
  }

  dispose() {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    if (this.proc && !this.proc.killed) {
      this.proc.kill();
    }
    this.proc = null;
    this.readyPromise = null;
    this.rejectAll(new Error('语音识别进程已释放。'));
  }
}

const worker = new WhisperWorker();

function extForMime(mimeType?: string): string {
  const m = (mimeType ?? '').toLowerCase();
  if (m.includes('wav')) return '.wav';
  if (m.includes('ogg')) return '.ogg';
  if (m.includes('mp4') || m.includes('m4a')) return '.m4a';
  if (m.includes('mpeg') || m.includes('mp3')) return '.mp3';
  return '.webm';
}

const NODE_HALLUCINATION_RE = /(?:字幕\s*(?:by|提供|制作|组)\s*[^\s，。,.!?！？]*|索兰娅|索蘭婭|请不吝点赞[\s\S]{0,20}|請不吝點讚[\s\S]{0,20}|感谢观看|感謝觀看|谢谢观看|謝謝觀看|amara\.org|优优独播剧场|字幕志愿者|明镜与点点)/gi;

function sanitizeVoiceText(text: string): string {
  return text.replace(NODE_HALLUCINATION_RE, '').replace(/\s{2,}/g, ' ').trim();
}

export async function transcribeVoiceAudio(params: VoiceTranscribeParams): Promise<VoiceTranscribeResult> {
  const model = (params?.model || process.env.FOUNTAIN_WHISPER_MODEL || 'small').trim();
  const started = Date.now();

  if (params?.warmup) {
    const out = await worker.send({ warmup: true, model });
    return { text: '', device: out.device, durationMs: Date.now() - started };
  }

  if (params?.sessionId) {
    const b64 = typeof params.audioBase64 === 'string' ? params.audioBase64.trim() : '';
    const out = await worker.send({
      sessionId: params.sessionId,
      pcmBase64: b64 || undefined,
      model,
      language: params.language,
      partial: Boolean(params.partial),
      final: Boolean(params.final),
    });
    return {
      text: sanitizeVoiceText(out.text),
      language: out.language,
      device: out.device,
      durationMs: Date.now() - started,
    };
  }

  const b64 = typeof params?.audioBase64 === 'string' ? params.audioBase64.trim() : '';
  if (!b64) {
    throw new Error('没有收到录音数据。');
  }
  const buffer = Buffer.from(b64, 'base64');
  if (!buffer.length) {
    throw new Error('录音数据为空。');
  }
  if (buffer.length > MAX_AUDIO_BYTES) {
    throw new Error('录音文件过大（超过 25 MB），请分段录制。');
  }
  const ext = extForMime(params.mimeType);
  const tmpFile = path.join(os.tmpdir(), `fountain-voice-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
  await fs.writeFile(tmpFile, buffer);
  try {
    const out = await worker.send({
      path: tmpFile,
      model,
      language: params.language,
      partial: Boolean(params.partial),
    });
    return {
      text: sanitizeVoiceText(out.text),
      language: out.language,
      device: out.device,
      durationMs: Date.now() - started,
    };
  } finally {
    await fs.unlink(tmpFile).catch(() => {});
  }
}
