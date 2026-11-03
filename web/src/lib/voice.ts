// 브라우저 내장 음성 기능: 음성 인식(Web Speech API), 마이크 소리 크기(Web Audio), 음성 답변(speechSynthesis).

import { normalizeTranscript } from './transcript'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Rec = any

export function sttSupported(): boolean {
  return typeof window !== 'undefined' && !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition)
}

export interface ListenHandlers {
  /** 소리가 들어오기 시작함 (아이폰은 말하는 도중 중간 결과를 거의 안 보내므로 이것으로 '말하는 중'을 안다) */
  onSpeechStart?: () => void
  onInterim: (text: string) => void
  onFinal: (text: string) => void
  onError: (code: string) => void
  onEnd: () => void
}

// 아이폰 사파리는 음성 인식이 마이크를 잡고 있는 동안(또는 놓은 직후) 말하기를 소리 없이 버린다.
// 그래서 지금 켜져 있는 인식과 마지막으로 꺼진 시각을 기억해 두고, 말하기 전에 마이크가 풀릴 때까지 기다린다.
let activeRec: Rec | null = null

// 개발자 모드(?dev=1) 화면에 보여 줄 최근 음성 이벤트 기록 (아이폰은 콘솔을 보기 어렵다)
const voiceLogLines: string[] = []
export function vlog(msg: string): void {
  const d = new Date()
  const t = `${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}.${String(Math.floor(d.getMilliseconds() / 100))}`
  voiceLogLines.push(`${t} ${msg}`)
  if (voiceLogLines.length > 20) voiceLogLines.shift()
}
export function getVoiceLog(): string[] {
  return voiceLogLines.slice()
}
let lastRecEndAt = 0
const MIC_RELEASE_GAP_MS = 350
const MIC_RELEASE_MAX_WAIT_MS = 1500

// 아이폰은 말하기(speechSynthesis)가 막 끝났거나 끊긴 직후 음성 인식을 켜면 소리를 주지 않는다.
// 말하기가 끝났거나 끊긴 시각을 기억해 두고, 최소 400ms(최대 1초) 지난 뒤에 rec.start() 한다.
let lastSpeakEndAt = 0
const SPEAK_RELEASE_GAP_MS = 400
const SPEAK_RELEASE_MAX_WAIT_MS = 1000

/** 한 번 말하면 끝나는 턴제 인식. 반환값으로 중지할 수 있다. */
export function listen(h: ListenHandlers): () => void {
  const Ctor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
  if (!Ctor) {
    console.warn('[STT] SpeechRecognition 지원 안 됨')
    h.onError('not-supported')
    return () => {}
  }

  // listen() 시작 전에 말하기가 진행 중이거나 대기 중이면 끊고 시각 기록
  if (typeof speechSynthesis !== 'undefined' && (speechSynthesis.speaking || speechSynthesis.pending)) {
    try {
      speechSynthesis.cancel()
    } catch {
      /* ignore */
    }
    lastSpeakEndAt = Date.now()
    vlog('말하기 끊음')
  }

  let stopped = false
  let waitTimer: ReturnType<typeof setTimeout> | null = null
  let rec: Rec = null

  const cleanup = () => {
    stopped = true
    if (waitTimer) {
      clearTimeout(waitTimer)
      waitTimer = null
    }
    if (rec) {
      try {
        rec.abort()
      } catch {
        /* already stopped */
      }
    }
  }

  const startReqAt = Date.now()
  vlog('듣기 요청')

  const proceedStart = () => {
    waitTimer = null
    if (stopped) return

    const waited = Date.now() - startReqAt
    const sinceSpeak = Date.now() - lastSpeakEndAt

    // 최소 400ms 지날 때까지 대기 (최대 1초)
    if (sinceSpeak < SPEAK_RELEASE_GAP_MS && waited < SPEAK_RELEASE_MAX_WAIT_MS) {
      waitTimer = setTimeout(proceedStart, 50)
      return
    }

    if (waited > 0) {
      console.log(`[STT] 말하기 끊고 ${waited}ms 뒤 듣기 시작`)
      vlog(`${waited}ms 뒤 듣기 시작`)
    } else {
      vlog('듣기 시작')
    }

    rec = new Ctor()
    rec.lang = 'ko-KR'
    rec.interimResults = true
    rec.continuous = false
    rec.maxAlternatives = 1
    let finalSent = false

    rec.onstart = () => {
      console.log('[STT] recognition 시작됨 (onstart)')
      vlog('듣기 켜짐')
    }

    rec.onaudiostart = () => {
      console.log('[STT] 오디오 입력 감지 시작 (onaudiostart)')
    }

    rec.onsoundstart = () => {
      vlog('소리 감지')
      h.onSpeechStart?.()
    }

    rec.onspeechstart = () => {
      console.log('[STT] 음성 발화 감지됨 (onspeechstart)')
      vlog('말소리 감지')
      h.onSpeechStart?.()
    }

    rec.onresult = (e: any) => {
      let interim = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i]
        if (r.isFinal && !finalSent) {
          finalSent = true
          console.log('[STT] onFinal 수신:', r[0].transcript)
          vlog(`인식: ${r[0].transcript}`)
          h.onFinal(normalizeTranscript(r[0].transcript.trim()))
        } else interim += r[0].transcript
      }
      if (interim) h.onInterim(normalizeTranscript(interim.trim()))
    }

    rec.onerror = (e: any) => {
      const code = e.error ?? 'unknown'
      console.warn('[STT] recognition 오류 발생 (onerror):', code, e)
      vlog(`듣기 오류: ${code}`)
      h.onError(code)
    }

    rec.onend = () => {
      console.log('[STT] recognition 종료됨 (onend)')
      vlog('듣기 꺼짐')
      if (activeRec === rec) activeRec = null
      lastRecEndAt = Date.now()
      h.onEnd()
    }

    try {
      console.log('[STT] rec.start() 호출')
      activeRec = rec
      rec.start()
    } catch (err: unknown) {
      const errStr = err instanceof Error ? `${err.name}: ${err.message}` : String(err)
      console.warn('[STT] rec.start() 동기 예외 발생 (iOS 사용자 터치 제스처 필요):', errStr)
      if (activeRec === rec) activeRec = null
      vlog(`듣기 시작 실패: ${errStr}`)
      h.onError('not-allowed')
    }
  }

  const sinceSpeak = Date.now() - lastSpeakEndAt
  if (sinceSpeak < SPEAK_RELEASE_GAP_MS) {
    waitTimer = setTimeout(proceedStart, Math.max(0, SPEAK_RELEASE_GAP_MS - sinceSpeak))
  } else {
    proceedStart()
  }

  // 멈출 때는 abort: stop 은 남은 소리를 마저 처리하느라 마이크를 늦게 놓아 바로 이어지는 음성 안내를 막는다
  return cleanup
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
  let stopped = false
  let guard: ReturnType<typeof setTimeout> | null = null
  let waitTimer: ReturnType<typeof setTimeout> | null = null

  // 이전 말하기가 남아 있을 때만 끊는다 (아이폰은 cancel 직후 바로 speak 하면 새 문장을 버리기도 한다)
  const hadPending = speechSynthesis.speaking || speechSynthesis.pending
  if (hadPending) speechSynthesis.cancel()

  const doSpeak = () => {
    if (stopped) return
    const u = new SpeechSynthesisUtterance(text)
    u.lang = 'ko-KR'
    u.rate = opts.rate
    const v = pickVoice()
    if (v) u.voice = v
    u.onboundary = () => opts.onPulse()
    u.onend = () => {
      lastSpeakEndAt = Date.now()
      vlog('말하기 끝')
      finish()
    }
    u.onerror = (e) => {
      lastSpeakEndAt = Date.now()
      console.warn('[TTS] 말하기 오류:', (e as SpeechSynthesisErrorEvent).error)
      vlog(`말하기 오류: ${(e as SpeechSynthesisErrorEvent).error}`)
      finish()
    }
    console.log('[TTS] 말하기 시작 (speechSynthesis.speak):', text.slice(0, 30))
    vlog(`말하기: ${text.slice(0, 14)}`)
    speechSynthesis.speak(u)
    // 일부 기기는 onend 가 오지 않는다 → 안전장치.
    // 단, 아이폰 한국어 음성은 글자당 0.2초 가까이 걸려 시간만 보고 끝내면 말하는 도중에 마이크가 켜져 말이 끊긴다.
    // 예상 시간이 지나면 실제로 아직 말하고 있는지 확인하고, 말하는 중이면 최대 시간까지 더 기다린다.
    const speakStartedAt = Date.now()
    const hardMaxMs = 8000 + text.length * 400
    const checkDone = () => {
      if (done || stopped) return
      const stillSpeaking = speechSynthesis.speaking || speechSynthesis.pending
      if (stillSpeaking && Date.now() - speakStartedAt < hardMaxMs) {
        guard = setTimeout(checkDone, 400)
        return
      }
      console.log('[TTS] onend 없이 안전장치로 종료')
      lastSpeakEndAt = Date.now()
      vlog('말하기 안전장치 종료')
      finish()
    }
    guard = setTimeout(checkDone, 1500 + (text.length * 200) / opts.rate)
  }

  // 마이크가 풀릴 때까지 기다린 뒤 말한다
  const startedWaitAt = Date.now()
  const waitForMic = () => {
    if (stopped) return
    if (activeRec) {
      try {
        activeRec.abort()
      } catch {
        /* 이미 끝남 */
      }
    }
    const waited = Date.now() - startedWaitAt
    const sinceEnd = Date.now() - lastRecEndAt
    const micBusy = activeRec !== null || sinceEnd < MIC_RELEASE_GAP_MS
    if (micBusy && waited < MIC_RELEASE_MAX_WAIT_MS) {
      waitTimer = setTimeout(waitForMic, 60)
      return
    }
    if (waited > 0) {
      console.log(`[TTS] 마이크 해제 대기 ${waited}ms 후 말하기`)
      vlog(`마이크 해제 대기 ${waited}ms${activeRec ? ' (아직 켜짐)' : ''}`)
    }
    doSpeak()
  }
  if (activeRec !== null || Date.now() - lastRecEndAt < MIC_RELEASE_GAP_MS || hadPending) {
    waitTimer = setTimeout(waitForMic, hadPending ? 80 : 0)
  } else {
    doSpeak()
  }

  return () => {
    stopped = true
    if (waitTimer) clearTimeout(waitTimer)
    if (guard) clearTimeout(guard)
    if (typeof speechSynthesis !== 'undefined' && (speechSynthesis.speaking || speechSynthesis.pending)) {
      try {
        speechSynthesis.cancel()
      } catch {
        /* ignore */
      }
      lastSpeakEndAt = Date.now()
      vlog('말하기 끊음')
    }
    finish()
  }
}
