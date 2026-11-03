/**
 * AI 모델을 메모리에 올리는 동안 보여 주는 가벼운 로딩 화면.
 * 3D 털공(Three.js) 대신 같은 털공 그림(furball-512.png) + CSS 애니메이션만 써서,
 * 폰의 계산 자원을 모델 불러오기에 양보한다. 털공이 통통 튀면서 데굴데굴 굴러간다.
 */

interface LoadingSplashProps {
  /** 파일 받기 진행률 0~100 (캐시에서 읽을 때는 금방 100 이 되고, 그 뒤 메모리에 올리는 시간이 더 길다) */
  progress: number
  /** 기다리지 않고 바로 시작 (그동안은 규칙으로 답함) */
  onSkip: () => void
}

export default function LoadingSplash({ progress, onSkip }: LoadingSplashProps) {
  const done = progress >= 100
  return (
    <div className="loading-splash" role="status" aria-live="polite" aria-label="Spotty 준비 중">
      <div className="loading-splash__stage" aria-hidden="true">
        <div className="loading-splash__roller">
          <div className="loading-splash__bouncer">
            <img className="loading-splash__ball" src="/furball-512.png" alt="" width={112} height={112} draggable={false} />
          </div>
          <div className="loading-splash__shadow" />
        </div>
        <div className="loading-splash__ground" />
      </div>

      <h2 className="loading-splash__title">Spotty가 준비하고 있어요</h2>
      <p className="loading-splash__desc tabular">
        {done ? '털공을 깨우는 중이에요. 거의 다 됐어요' : `준비 중 ${progress}%`}
      </p>

      <button type="button" className="loading-splash__skip" onClick={onSkip}>
        기다리지 않고 바로 시작하기
      </button>
    </div>
  )
}
