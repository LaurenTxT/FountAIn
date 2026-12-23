import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

export interface VoiceTranscribeParams {
  audioBase64: string;
  mimeType?: string;
  language?: string;
  model?: string;
  partial?: boolean;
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
import json, sys, traceback

model = None
loaded_spec = None
active_device = "cpu"
force_cpu = False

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

def decode_audio_16k(path):
    import av, numpy as np
    container = av.open(path)
    try:
        resampler = av.audio.resampler.AudioResampler(format="s16", layout="mono", rate=16000)
        chunks = []
        for frame in container.decode(audio=0):
            for out in resampler.resample(frame):
                arr = out.to_ndarray()
                chunks.append(arr.reshape(-1))
        for out in resampler.resample(None):
            arr = out.to_ndarray()
            chunks.append(arr.reshape(-1))
    finally:
        container.close()
    if not chunks:
        return np.zeros(0, dtype=np.float32)
    return np.concatenate(chunks).astype(np.float32) / 32768.0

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
        audio_path = req["path"]
        model_name = req.get("model") or "small"
        lang = req.get("language") or None
        is_partial = bool(req.get("partial"))
        m = load_model(model_name)
        audio = decode_audio_16k(audio_path)
        if audio.size == 0:
            text = ""
            info = None
        else:
            def run_decode(mdl):
                segs, inf = mdl.transcribe(
                    audio,
                    language=lang or "zh",
                    initial_prompt="以下是简体中文与英文混合的日常对话，请使用简体中文标点。",
                    beam_size=1 if is_partial else 5,
                    condition_on_previous_text=not is_partial,
                    vad_filter=not is_partial,
                    vad_parameters={"min_silence_duration_ms": 400},
                )
                return "".join(seg.text for seg in segs).strip(), inf
            try:
                text, info = run_decode(m)
            except Exception as infer_err:
                if active_device == "cuda" and any(k in str(infer_err).lower() for k in ("cublas", "cudnn", "cuda", "dll", "shared object")):
                    m = load_model(model_name, cpu_only=True)
                    text, info = run_decode(m)
                else:
                    raise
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
    const cleanEnv = { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' };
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

  async transcribeFile(filePath: string, model: string, language?: string, partial?: boolean) {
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
      const payload = JSON.stringify({ id, path: filePath, model, language, partial: Boolean(partial) }) + '\n';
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

export async function transcribeVoiceAudio(params: VoiceTranscribeParams): Promise<VoiceTranscribeResult> {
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
  const model = (params.model || process.env.FOUNTAIN_WHISPER_MODEL || 'small').trim();
  const ext = extForMime(params.mimeType);
  const tmpFile = path.join(os.tmpdir(), `fountain-voice-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
  const started = Date.now();
  await fs.writeFile(tmpFile, buffer);
  try {
    const out = await worker.transcribeFile(tmpFile, model, params.language, params.partial);
    return {
      text: out.text,
      language: out.language,
      device: out.device,
      durationMs: Date.now() - started,
    };
  } finally {
    await fs.unlink(tmpFile).catch(() => {});
  }
}
