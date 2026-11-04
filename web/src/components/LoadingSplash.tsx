import { useEffect, useState } from 'react'

/**
 * AI 모델을 메모리에 올리는 동안 보여 주는 가벼운 로딩 화면.
 * 3D 털공(Three.js) 대신 같은 털공 그림(furball-512.png) + CSS 애니메이션만 써서,
 * 폰의 계산 자원을 모델 불러오기에 양보한다. 털공이 통통 튀면서 데굴데굴 굴러간다.
 * 털공이 굴러가는 바닥 선이 진행 정도에 따라 채워지고(막대를 따로 두지 않음), 아래에 로고와 같은 글꼴로 "Spotty 로딩 중" 한 줄 (11/04).
 *
 * 막대 계산: 파일 받기/읽기 진행률(0~100)은 막대의 앞 60%를 채운다.
 * 파일을 다 읽은 뒤 메모리에 올리는 단계(약 1분)는 진행률을 알 수 없어서,
 * 60% → 95% 를 천천히 다가가게 채운다(멈춘 것처럼 보이지 않게). 준비가 끝나면 이 화면이 사라진다.
 */
interface LoadingSplashProps {
  /** 파일 받기 진행률 0~100 */
  progress: number
}

export default function LoadingSplash({ progress }: LoadingSplashProps) {
  const fileDone = progress >= 100
  const [warmPct, setWarmPct] = useState(0)

  useEffect(() => {
    if (!fileDone) {
      setWarmPct(0)
      return
    }
    const startedAt = Date.now()
    const timer = window.setInterval(() => {
      const sec = (Date.now() - startedAt) / 1000
      setWarmPct(35 * (1 - Math.exp(-sec / 25)))   // 25초에 약 63%, 60초에 약 91% 지점까지
    }, 250)
    return () => window.clearInterval(timer)
  }, [fileDone])

  const pct = fileDone ? 60 + warmPct : Math.max(0, Math.min(progress, 100)) * 0.6

  return (
    <div className="loading-splash" role="status" aria-live="polite" aria-label="Spotty 준비 중">
      <div className="loading-splash__stage">
        <div className="loading-splash__roller" aria-hidden="true">
          <div className="loading-splash__bouncer">
            <img className="loading-splash__ball" src="/furball-512.png" alt="" width={112} height={112} draggable={false} />
          </div>
          <div className="loading-splash__shadow" />
        </div>
        <div
          className="loading-splash__ground"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(pct)}
          aria-label="준비 진행"
        >
          <div className="loading-splash__ground-fill" style={{ width: `${pct}%` }} />
        </div>
      </div>
      <p className="loading-splash__label">Spotty 로딩 중</p>
    </div>
  )
}
