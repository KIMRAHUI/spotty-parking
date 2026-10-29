import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'

const SCREENSHOT_DIR = path.resolve('scratch/screenshots')
fs.mkdirSync(SCREENSHOT_DIR, { recursive: true })

async function main() {
  console.log('=== [Spotty] 릴리즈 전체 검증 및 스크린샷 촬영 시작 ===')

  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--no-sandbox'],
  })

  // 390px 너비 (아이폰 기준)
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  })

  const page = await context.newPage()

  // 1. 브랜드명 및 타이틀 확인
  await page.goto('http://localhost:5173/?dev=0', { waitUntil: 'networkidle' })
  await page.waitForTimeout(500)

  const title = await page.title()
  console.log(`- 페이지 타이틀: "${title}"`)
  if (!title.includes('Spotty')) throw new Error('타이틀에 Spotty 미포함')

  const headerTitle = await page.locator('.app-header__title').innerText()
  console.log(`- 헤더 타이틀: "${headerTitle}"`)
  if (!headerTitle.includes('Spotty')) throw new Error('헤더 타이틀에 Spotty 미포함')

  const homeTagline = await page.locator('text=말하면 빈자리를 찾아주는 털공, Spotty').isVisible()
  console.log(`- 홈 소개 문구 노출: ${homeTagline ? '성공' : '실패'}`)
  if (!homeTagline) throw new Error('홈 소개 문구 미노출')

  // 2. 일반 사용자 모드 설정 화면 검증 (?dev=0)
  const settingsTab = page.locator('.bottom-nav__tab').nth(2)
  await settingsTab.click()
  await page.waitForTimeout(500)

  const devHeaderVisibleNormal = await page.locator('text=개발자 모드 (?dev=1)').isVisible()
  console.log(`- 일반 모드에서 개발자 섹션 숨김 여부: ${!devHeaderVisibleNormal ? '성공 (숨김)' : '실패 (노출됨)'}`)
  if (devHeaderVisibleNormal) throw new Error('일반 사용자 화면에 개발자 모드가 노출됨')

  const kakaoBlockVisible = await page.getByText('카카오 계정', { exact: true }).isVisible()
  console.log(`- 카카오 계정 상태 카드 노출: ${kakaoBlockVisible ? '성공' : '실패'}`)
  if (!kakaoBlockVisible) throw new Error('카카오 계정 카드 미노출')

  // 3. 개발자 모드 설정 화면 검증 (?dev=1)
  await page.goto('http://localhost:5173/?dev=1', { waitUntil: 'networkidle' })
  await page.waitForTimeout(500)
  await settingsTab.click()
  await page.waitForTimeout(500)

  const devHeaderVisibleDev = await page.locator('text=개발자 모드 (?dev=1)').isVisible()
  console.log(`- 개발자 모드에서 개발자 섹션 노출 여부: ${devHeaderVisibleDev ? '성공 (노출됨)' : '실패'}`)
  if (!devHeaderVisibleDev) throw new Error('?dev=1 설정 시 개발자 모드가 노출되지 않음')

  const benchBlockVisible = await page.locator('text=온디바이스 실측 도구').isVisible()
  const recentLogsBlockVisible = await page.locator('text=최근 질문 5개 진단 로그').isVisible()
  console.log(`- 벤치마크 및 최근 로그 노출 여부: ${benchBlockVisible && recentLogsBlockVisible ? '성공' : '실패'}`)
  if (!benchBlockVisible || !recentLogsBlockVisible) throw new Error('개발자 도구 항목 미노출')

  // 4. 즐겨찾기 저장 및 "지난번 만족한 곳" 흐름 테스트 (비로그인 기기 저장)
  console.log('\n--- 즐겨찾기 저장 및 검색 연동 테스트 ---')
  const homeTab = page.locator('.bottom-nav__tab').first()
  await homeTab.click()
  await page.waitForTimeout(500)

  // 텍스트 입력으로 검색
  await page.locator('.header-text-btn').first().click()
  await page.waitForTimeout(300)
  await page.locator('input.text-input-field').fill('강남역 공영주차장 찾아줘')
  await page.locator('button[type="submit"].btn-primary').click()
  await page.waitForTimeout(1500)

  // 결과에서 1번 주차장 클릭하여 지도로 이동
  await page.locator('.lot-card').first().click()
  await page.waitForTimeout(500)

  // 주차 완료 버튼 클릭
  const finishParkingBtn = page.getByRole('button', { name: '주차 완료' })
  await finishParkingBtn.click()
  await page.waitForTimeout(500)

  // 만족도 화면에서 "좋았어요" 클릭
  const likedBtn = page.getByRole('button', { name: '좋았어요' })
  await likedBtn.click()
  await page.waitForTimeout(500)

  // 저장 시트 확인: "카카오로 로그인하고 저장" 버튼 확인 (.btn-kakao 클래스)
  const saveSheetTitle = await page.locator('#save-sheet-title').innerText()
  console.log(`- 저장 시트 타이틀: "${saveSheetTitle.replace('\n', ' ')}"`)
  const kakaoBtn = page.locator('.btn-kakao').first()
  const kakaoBtnText = await kakaoBtn.innerText()
  console.log(`- 저장 시트 카카오 버튼 텍스트: "${kakaoBtnText}"`)
  if (!kakaoBtnText.includes('카카오로 로그인하고 저장')) {
    throw new Error('비로그인 시 카카오 로그인하고 저장 텍스트 불일치')
  }

  // 5. 7개 화면 라이트 / 다크 모드 390px 스크린샷 촬영
  console.log('\n--- 7개 화면 스크린샷 촬영 (390px 폭, 라이트/다크) ---')
  const screens = [
    { id: '1', name: '01_home' },
    { id: '2', name: '02_thinking' },
    { id: '3', name: '03_results' },
    { id: '4', name: '04_map' },
    { id: '5', name: '05_satisfaction' },
    { id: '6', name: '06_save_sheet' },
    { id: '7', name: '07_settings' },
  ]

  for (const theme of ['light', 'dark']) {
    console.log(`[테마: ${theme}]`)
    for (const sc of screens) {
      const url = `http://localhost:5173/?screen=${sc.id}&theme=${theme}&dev=1`
      await page.goto(url, { waitUntil: 'networkidle' })
      await page.waitForTimeout(600)
      const filename = path.join(SCREENSHOT_DIR, `${sc.name}_${theme}.png`)
      await page.screenshot({ path: filename, fullPage: true })
      console.log(`  -> 촬영 완료: ${path.basename(filename)}`)
    }
  }

  await browser.close()
  console.log('\n=== 모든 검증 및 스크린샷 완료! ===')
}

main().catch((err) => {
  console.error('[오류]', err)
  process.exit(1)
})
