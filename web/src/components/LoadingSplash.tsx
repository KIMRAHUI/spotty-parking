/**
 * AI 모델을 메모리에 올리는 동안 보여 주는 가벼운 로딩 화면.
 * 3D 털공(Three.js) 대신 같은 털공 그림(furball-512.png) + CSS 애니메이션만 써서,
 * 폰의 계산 자원을 모델 불러오기에 양보한다. 털공이 통통 튀면서 데굴데굴 굴러간다.
 * 11/04: 아래 글자(준비하고 있어요, 진행률)는 빼고 털공만 보여 준다 (사용자 요청). 화면 읽기용 이름만 남김.
 */
export default function LoadingSplash() {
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
    </div>
  )
}
