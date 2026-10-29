import { useEffect, useRef, useState } from 'react'
import { createFurBall, type FurBall as FurBallInstance, type FurMode } from '../lib/furBall'

export type FurBallMode = FurMode

export interface FurBallProps {
  mode: FurMode
  level?: number | (() => number)
  size?: number
}

export default function FurBall({ mode, level = 0, size = 220 }: FurBallProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const furRef = useRef<FurBallInstance | null>(null)
  const levelPropRef = useRef<number | (() => number)>(level)
  levelPropRef.current = level

  const [webglFailed, setWebglFailed] = useState(false)
  const fallbackRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || webglFailed) return

    let instance: FurBallInstance
    try {
      instance = createFurBall(canvas)
      instance.resize(size)
      instance.setMode(mode)
      furRef.current = instance
    } catch {
      setWebglFailed(true)
      return
    }

    let rafId = 0
    const tick = () => {
      const src = levelPropRef.current
      const val = typeof src === 'function' ? src() : src
      instance.setLevel(val)
      rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(rafId)
      instance.dispose()
      furRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [webglFailed])

  useEffect(() => {
    furRef.current?.setMode(mode)
  }, [mode])

  useEffect(() => {
    furRef.current?.resize(size)
  }, [size])

  // WebGL 실패 시 CSS 털공(하늘색 방사형 그라디언트 원 + 같은 크기 변화)
  useEffect(() => {
    if (!webglFailed) return
    let rafId = 0
    let scale = 1
    let curLevel = 0
    const start = performance.now()
    const tick = (now: number) => {
      const el = fallbackRef.current
      if (el) {
        const t = (now - start) / 1000
        const src = levelPropRef.current
        const target = typeof src === 'function' ? src() : src
        curLevel += (target - curLevel) * 0.18
        const breathe = Math.sin(t * 1.6) * 0.025
        const want =
          mode === 'listening'
            ? 1 + curLevel * 0.18
            : mode === 'speaking'
              ? 1 + curLevel * 0.12
              : 1 + breathe
        scale += (want - scale) * 0.15
        el.style.transform = `scale(${scale.toFixed(4)})`
      }
      rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [webglFailed, mode])

  if (webglFailed) {
    return (
      <div
        ref={fallbackRef}
        className={`furball-fallback furball-fallback--${mode}`}
        style={{ width: size, height: size }}
        aria-label="음성 안내 캐릭터"
      />
    )
  }

  return (
    <div
      className="furball-canvas-wrap"
      style={{ width: size, height: size }}
      aria-label="음성 안내 캐릭터"
    >
      <canvas ref={canvasRef} width={size} height={size} />
    </div>
  )
}
