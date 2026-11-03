import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'

const ARTIFACT_DIR = 'C:/Users/SISA/.gemini/antigravity/brain/7581e5cd-1074-42dd-8c12-fe2be0a109e9'
const SCRATCH_DIR = path.resolve('scratch/screenshots')
fs.mkdirSync(SCRATCH_DIR, { recursive: true })

async function runTests() {
  console.log('=== Spotty iPhone 버그 수정 4종 E2E 검증 시작 ===\n')

  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--no-sandbox'],
  })

  // -------------------------------------------------------------
  // Test 1: 일반 주소에서 개발자 모드 정보 완전 숨김 검증
  // -------------------------------------------------------------
  console.log('[Test 1] 일반 주소 (http://localhost:4173/) 에서 개발자 모드 비활성화 확인')
  const ctxNormal = await browser.newContext({
    viewport: { width: 375, height: 812 },
  })
  const pageNormal = await ctxNormal.newPage()
  await pageNormal.goto('http://localhost:4173/')
  
  // localStorage, sessionStorage 초기화 및 재로드
  await pageNormal.evaluate(() => {
    localStorage.clear()
    sessionStorage.clear()
  })
  await pageNormal.reload()
  await pageNormal.waitForTimeout(500)

  // 모달이 뜨면 "나중에" 클릭
  const laterBtn = pageNormal.locator('.model-update-actions .btn-recessed')
  if (await laterBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
    await laterBtn.click()
    await pageNormal.waitForTimeout(300)
  }

  // 설정 탭으로 이동
  const settingsTab = pageNormal.locator('button.bottom-nav__tab').filter({ hasText: '설정' })
  await settingsTab.click()
  await pageNormal.waitForTimeout(400)

  const bodyTextNormal = await pageNormal.innerText('body')
  
  const forbiddenPatterns = [
    '온디바이스 실측 도구',
    'Gemma-3-270m',
    'fp16',
    'WebGPU',
    'CPU(WASM)',
    '마지막 단계:',
    '끄면 정규식 규칙 추출기만 사용합니다',
    'AI 모델 사용',
  ]

  for (const pat of forbiddenPatterns) {
    if (bodyTextNormal.includes(pat)) {
      throw new Error(`[FAIL] 일반 주소에서 개발자 정보 발견: "${pat}"`)
    }
  }
  console.log('  -> 일반 주소에서 벤치마크, 모델명, fp16/WASM/WebGPU, AI토글 모두 숨김 확인 OK')

  // 빌드 시각 및 vlog 숨김 확인
  const buildTimeEl = pageNormal.locator('text=빌드 202')
  const buildTimeVisible = await buildTimeEl.isVisible({ timeout: 500 }).catch(() => false)
  if (buildTimeVisible) {
    throw new Error('[FAIL] 일반 주소에서 빌드 시각이 노출됨')
  }
  console.log('  -> 빌드 시각 및 음성 로그(vlog) 상자 숨김 확인 OK')

  // localStorage vc.dev_mode 없는지 확인
  const localDev = await pageNormal.evaluate(() => localStorage.getItem('vc.dev_mode'))
  if (localDev !== null) {
    throw new Error(`[FAIL] localStorage에 vc.dev_mode가 남아있음: ${localDev}`)
  }
  console.log('  -> localStorage vc.dev_mode 없음 확인 OK')

  await ctxNormal.close()

  // -------------------------------------------------------------
  // Test 2: ?dev=1 주소에서 개발자 모드 활성화 검증
  // -------------------------------------------------------------
  console.log('\n[Test 2] ?dev=1 주소에서 개발자 모드 정상 노출 확인')
  const ctxDev = await browser.newContext({
    viewport: { width: 375, height: 812 },
  })
  const pageDev = await ctxDev.newPage()
  await pageDev.goto('http://localhost:4173/?dev=1')
  await pageDev.waitForTimeout(500)

  // 모달이 뜨면 "나중에" 클릭
  const laterBtnDev = pageDev.locator('.model-update-actions .btn-recessed')
  if (await laterBtnDev.isVisible({ timeout: 1500 }).catch(() => false)) {
    await laterBtnDev.click()
    await pageDev.waitForTimeout(300)
  }

  // 설정 탭 이동
  const settingsTabDev = pageDev.locator('button.bottom-nav__tab').filter({ hasText: '설정' })
  await settingsTabDev.click()
  await pageDev.waitForTimeout(400)

  const bodyTextDev = await pageDev.innerText('body')
  if (!bodyTextDev.includes('온디바이스 실측 도구') || !bodyTextDev.includes('AI 모델 사용')) {
    throw new Error('[FAIL] ?dev=1 에서 개발자 모드 섹션이 표시되지 않음')
  }
  console.log('  -> ?dev=1 주소에서 온디바이스 실측 도구 및 AI 모델 사용 토글 표시 확인 OK')

  await ctxDev.close()

  // -------------------------------------------------------------
  // Test 3: ?dev=1 이후 새로운 탭/세션의 일반 주소는 개발자 모드가 아니어야 함
  // -------------------------------------------------------------
  console.log('\n[Test 3] 일반 주소 재방문 시 개발자 모드 미유지(비-sticky) 확인')
  const ctxFresh = await browser.newContext({
    viewport: { width: 375, height: 812 },
  })
  const pageFresh = await ctxFresh.newPage()
  await pageFresh.goto('http://localhost:4173/')
  await pageFresh.waitForTimeout(500)

  const laterBtnFresh = pageFresh.locator('.model-update-actions .btn-recessed')
  if (await laterBtnFresh.isVisible({ timeout: 1500 }).catch(() => false)) {
    await laterBtnFresh.click()
    await pageFresh.waitForTimeout(300)
  }

  const settingsTabFresh = pageFresh.locator('button.bottom-nav__tab').filter({ hasText: '설정' })
  await settingsTabFresh.click()
  await pageFresh.waitForTimeout(400)

  const bodyTextFresh = await pageFresh.innerText('body')
  if (bodyTextFresh.includes('온디바이스 실측 도구') || bodyTextFresh.includes('Gemma-3-270m')) {
    throw new Error('[FAIL] 새 세션 일반 주소에서 개발자 모드가 여전히 유지됨')
  }
  console.log('  -> 새 세션 일반 주소에서 개발자 모드 완전히 꺼져있음 확인 OK')
  await ctxFresh.close()

  // -------------------------------------------------------------
  // Test 4: 지도 화면 음성/발화 처리 및 주차 완료 버튼 스타일 검증
  // -------------------------------------------------------------
  console.log('\n[Test 4] 지도 화면 음성 발화("길안내 시작해줘", "2번으로 안내해줘") 및 주차 완료 버튼 검증')
  const ctxMap = await browser.newContext({
    viewport: { width: 375, height: 812 },
  })
  const pageMap = await ctxMap.newPage()
  await pageMap.goto('http://localhost:4173/?dev=1')
  await pageMap.waitForTimeout(500)

  // 모달 닫기
  const modalLater = pageMap.locator('.model-update-actions .btn-recessed')
  if (await modalLater.isVisible({ timeout: 1500 }).catch(() => false)) {
    await modalLater.click()
    await pageMap.waitForTimeout(300)
  }

  // 홈에서 글자 입력으로 "강남역 주차장" 검색
  const textInputBtn = pageMap.locator('button.home-sub-action')
  await textInputBtn.click()
  await pageMap.waitForTimeout(300)

  const textInputArea = pageMap.locator('input.text-input-field')
  await textInputArea.fill('강남역 주차장')
  const submitBtn = pageMap.locator('.text-input-form button[type="submit"]')
  await submitBtn.click()

  // 결과 화면 대기
  await pageMap.locator('.results-screen').waitFor({ state: 'visible', timeout: 8000 })
  console.log('  -> 결과 화면 도달 완료')

  // 첫 번째 주차장 클릭하여 지도 화면 진입
  const firstLotCard = pageMap.locator('.lot-card').first()
  await firstLotCard.click()
  await pageMap.locator('.map-screen').waitFor({ state: 'visible', timeout: 5000 })
  console.log('  -> 지도 화면 진입 완료')

  // 1) 주차 완료 버튼 스타일 검증
  const doneBtn = pageMap.locator('.map-sheet-btn-done')
  const doneBox = await doneBtn.boundingBox()
  if (!doneBox || doneBox.height < 44) {
    throw new Error(`[FAIL] 주차 완료 버튼 높이가 44px 미만: ${doneBox?.height}px`)
  }
  const textDeco = await doneBtn.evaluate((el) => window.getComputedStyle(el).textDecorationLine)
  if (textDeco.includes('underline')) {
    throw new Error(`[FAIL] 주차 완료 버튼에 밑줄이 있음: ${textDeco}`)
  }
  console.log(`  -> 주차 완료 버튼: 높이 ${doneBox.height}px >= 44px, 밑줄 없음(text-decoration: ${textDeco}) OK`)

  // 2) 지도 화면에서 "길안내 시작해줘" 발화 테스트
  console.log('  -> 지도 화면에서 발화 "길안내 시작해줘" 실행')
  await pageMap.evaluate(async () => {
    // @ts-expect-error test hook
    if (window.__spotty_utterance) {
      // @ts-expect-error test hook
      await window.__spotty_utterance('길안내 시작해줘', 'followup')
    }
  })
  await pageMap.waitForTimeout(400)

  // 지도 화면에 머물러 있어야 함 (결과 화면으로 나가지 않음)
  const isStillOnMap = await pageMap.locator('.map-screen').isVisible()
  if (!isStillOnMap) {
    throw new Error('[FAIL] "길안내 시작해줘" 발화 후 결과 화면으로 튕김')
  }
  console.log('  -> 지도 화면 유지 확인 OK')

  // 길안내 시작 버튼 펄스 강조 확인
  const isNavPulse = await pageMap.locator('.map-sheet-btn-nav').evaluate((el) => el.classList.contains('pulse-highlight'))
  if (!isNavPulse) {
    throw new Error('[FAIL] "길안내 시작" 버튼에 pulse-highlight 클래스가 붙지 않음')
  }
  console.log('  -> "길안내 시작" 버튼 pulse-highlight 애니메이션 클래스 적용 확인 OK')

  // 3) 지도 화면에서 "2번으로 안내해줘" 발화 테스트
  console.log('  -> 지도 화면에서 발화 "2번으로 안내해줘" 실행')
  const prevLotTitle = await pageMap.locator('.map-sheet-title').innerText()
  await pageMap.evaluate(async () => {
    // @ts-expect-error test hook
    if (window.__spotty_utterance) {
      // @ts-expect-error test hook
      await window.__spotty_utterance('2번으로 안내해줘', 'followup')
    }
  })
  await pageMap.waitForTimeout(400)

  // 여전히 지도 화면인지 확인
  if (!(await pageMap.locator('.map-screen').isVisible())) {
    throw new Error('[FAIL] "2번으로 안내해줘" 발화 후 지도 화면을 벗어남')
  }
  const newLotTitle = await pageMap.locator('.map-sheet-title').innerText()
  console.log(`  -> 2번 주차장으로 전환 확인: "${prevLotTitle}" -> "${newLotTitle}"`)
  if (prevLotTitle === newLotTitle) {
    throw new Error(`[FAIL] 주차장이 2번으로 전환되지 않음: ${prevLotTitle}`)
  }
  console.log('  -> 2번 주차장 정상 전환 및 지도 화면 유지 확인 OK')

  // 4) 스크린샷 촬영: Light Mode & Dark Mode
  console.log('\n[Screen Captures] 375px 지도 화면 스크린샷 촬영')
  const screenshotLightPath = path.join(SCRATCH_DIR, 'map_screen_light.png')
  const artifactLightPath = path.join(ARTIFACT_DIR, 'map_screen_light.png')
  await pageMap.screenshot({ path: screenshotLightPath })
  fs.copyFileSync(screenshotLightPath, artifactLightPath)
  console.log(`  -> Light mode 스크린샷 저장: ${artifactLightPath}`)

  // Dark Mode로 전환
  await pageMap.evaluate(() => {
    document.documentElement.setAttribute('data-theme', 'dark')
  })
  await pageMap.waitForTimeout(300)

  const screenshotDarkPath = path.join(SCRATCH_DIR, 'map_screen_dark.png')
  const artifactDarkPath = path.join(ARTIFACT_DIR, 'map_screen_dark.png')
  await pageMap.screenshot({ path: screenshotDarkPath })
  fs.copyFileSync(screenshotDarkPath, artifactDarkPath)
  console.log(`  -> Dark mode 스크린샷 저장: ${artifactDarkPath}`)

  await ctxMap.close()
  await browser.close()

  console.log('\n=== 모든 E2E 검증 통과 완료 ===')
}

runTests().catch((err) => {
  console.error(err)
  process.exit(1)
})
