// 브라우저 내장 음성 기능: 음성 인식(Web Speech API), 마이크 소리 크기(Web Audio), 음성 답변(speechSynthesis).

import { normalizeTranscript } from './transcript'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Rec = any

export function sttSupported(): boolean {
  return typeof window !== 'undefined' && !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition)
}

export interface ListenHandlers {
  onInterim: (text: string) => void
  onFinal: (text: string) => void
  onError: (code: string) => void
  onEnd: () => void
}

/** 한 번 말하면 끝나는 턴제 인식. 반환값으로 중지할 수 있다. */
export function listen(h: ListenHandlers): () => void {
  const Ctor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
  if (!Ctor) {
    console.warn('[STT] SpeechRecognition 지원 안 됨')
    h.onError('not-supported')
    return () => {}
  }
  const rec: Rec = new Ctor()
  rec.lang = 'ko-KR'
  rec.interimResults = true
  rec.continuous = false
  rec.maxAlternatives = 1
  let finalSent = false

  rec.onstart = () => {
    console.log('[STT] recognition 시작됨 (onstart)')
  }

  rec.onaudiostart = () => {
    console.log('[STT] 오디오 입력 감지 시작 (onaudiostart)')
  }

  rec.onspeechstart = () => {
    console.log('[STT] 음성 발화 감지됨 (onspeechstart)')
  }

  rec.onresult = (e: any) => {
    let interim = ''
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i]
      if (r.isFinal && !finalSent) {
        finalSent = true
        console.log('[STT] onFinal 수신:', r[0].transcript)
        h.onFinal(normalizeTranscript(r[0].transcript.trim()))
      } else interim += r[0].transcript
    }
    if (interim) h.onInterim(normalizeTranscript(interim.trim()))
  }

  rec.onerror = (e: any) => {
    const code = e.error ?? 'unknown'
    console.warn('[STT] recognition 오류 발생 (onerror):', code, e)
    h.onError(code)
  }

  rec.onend = () => {
    console.log('[STT] recognition 종료됨 (onend)')
    h.onEnd()
  }

  try {
    console.log('[STT] rec.start() 호출')
    rec.start()
  } catch (err: unknown) {
    const errStr = err instanceof Error ? `${err.name}: ${err.message}` : String(err)
    console.warn('[STT] rec.start() 동기 예외 발생 (iOS 사용자 터치 제스처 필요):', errStr)
    h.onError('not-allowed')
  }

  return () => {
    try {
      rec.stop()
    } catch {
      /* already stopped */
    }
  }
}

/** 마이크 소리 크기 0~1. 안드로이드에서 음성 인식과 마이크를 다투면 실패할 수 있어, 실패해도 조용히 넘어간다. */
export class MicLevel {
  private ctx: AudioContext | null = null
  private stream: MediaStream | null = null
  private raf = 0
  level = 0

  async start(): Promise<boolean> {
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
      this.ctx = new AudioContext()
      const src = this.ctx.createMediaStreamSource(this.stream)
      const an = this.ctx.createAnalyser()
      an.fftSize = 512
      src.connect(an)
      const buf = new Float32Array(an.fftSize)
      const tick = () => {
        an.getFloatTimeDomainData(buf)
        let sum = 0
        for (const v of buf) sum += v * v
        const rms = Math.sqrt(sum / buf.length)
        this.level = Math.min(1, rms * 6)
        this.raf = requestAnimationFrame(tick)
      }
      tick()
      return true
    } catch {
      this.stop()
      return false
    }
  }

  stop() {
    cancelAnimationFrame(this.raf)
    this.stream?.getTracks().forEach((t) => t.stop())
    this.ctx?.close().catch(() => {})
    this.ctx = null
    this.stream = null
    this.level = 0
  }
}

let koVoice: SpeechSynthesisVoice | null = null
function pickVoice() {
  if (koVoice || typeof speechSynthesis === 'undefined') return koVoice
  koVoice = speechSynthesis.getVoices().find((v) => v.lang?.toLowerCase().startsWith('ko')) ?? null
  return koVoice
}
if (typeof speechSynthesis !== 'undefined') speechSynthesis.onvoiceschanged = () => pickVoice()

export function ttsSupported() {
  return typeof speechSynthesis !== 'undefined'
}

/** 아이폰 Safari 는 사용자가 직접 누른 순간에 한 번 말해 보지 않으면, 이후 자동 음성 안내를 막는다. 소리 없는 빈 문장으로 미리 열어 둔다. */
export function unlockSpeech(): void {
  if (!ttsSupported()) return
  try {
    const u = new SpeechSynthesisUtterance(' ')
    u.volume = 0
    u.lang = 'ko-KR'
    speechSynthesis.speak(u)
  } catch {
    /* 지원하지 않는 환경은 무시 */
  }
}

/** 말하기. 단어 경계마다 onPulse 를 불러 털공을 움직인다. 음성이 없는 환경에서는 글자 수로 시간을 흉내 낸다. */
export function speak(text: string, opts: { rate: number; onPulse: () => void; onEnd: () => void }): () => void {
  let done = false
  const finish = () => {
    if (done) return
    done = true
    console.log('[TTS] 말하기 완료/종료:', text.slice(0, 30))
    opts.onEnd()
  }
  if (!ttsSupported()) {
    console.log('[TTS] TTS 미지원 환경, 타이머 대체')
    const timer = setTimeout(finish, Math.min(6000, 400 + text.length * 60))
    return () => {
      clearTimeout(timer)
      finish()
    }
  }
  speechSynthesis.cancel()
  const u = new SpeechSynthesisUtterance(text)
  u.lang = 'ko-KR'
  u.rate = opts.rate
  const v = pickVoice()
  if (v) u.voice = v
  u.onboundary = () => opts.onPulse()
  u.onend = finish
  u.onerror = finish
  console.log('[TTS] 말하기 시작 (speechSynthesis.speak):', text.slice(0, 30))
  speechSynthesis.speak(u)
  // 일부 기기는 onend 가 오지 않는다 → 안전장치
  const guard = setTimeout(finish, 2500 + text.length * 120)
  return () => {
    clearTimeout(guard)
    speechSynthesis.cancel()
    finish()
  }
}
