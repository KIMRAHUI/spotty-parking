import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'

const SCREENSHOT_DIR = path.resolve('scratch/screenshots')
fs.mkdirSync(SCREENSHOT_DIR, { recursive: true })

async function main() {
  console.log('=== [Spotty] 아이폰 실사용 피드백 반영 6가지 검증 및 375px 스크린샷 촬영 시작 ===')

  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--no-sandbox'],
  })

  // 1. 첫 방문 모달 확인 (375px 너비)
  console.log('\n1. 첫 방문 모달 ("업데이트가 있어요") 확인')
  const context1 = await browser.newContext({
    viewport: { width: 375, height: 812 },
  })
  const page1 = await context1.newPage()

  // clean localStorage
  await page1.goto('http://localhost:4173/?dev=0')
  await page1.evaluate(() => {
    localStorage.clear()
    sessionStorage.clear()
  })
  await page1.reload()

  // 500ms 후 모달 등장 대기
  const modalTitleLoc = page1.locator('#model-update-title')
  await modalTitleLoc.waitFor({ state: 'visible', timeout: 3000 })
  const modalTitle = await modalTitleLoc.innerText()
  console.log(`- 모달 타이틀: "${modalTitle}"`)
  if (!modalTitle.includes('업데이트가 있어요')) {
    throw new Error(`모달 타이틀 불일치: ${modalTitle}`)
  }

  const modalDesc = await page1.locator('.model-update-modal .modal-sheet__desc').innerText()
  console.log(`- 모달 설명: "${modalDesc}"`)
  if (!modalDesc.includes('더 정확하게 알아듣는 AI 모델')) {
    throw new Error(`모달 설명 불일치: ${modalDesc}`)
  }

  const primaryBtn = page1.locator('.model-update-actions .btn-primary')
  const recessedBtn = page1.locator('.model-update-actions .btn-recessed')
  console.log(`- [지금 받기] 버튼 텍스트: "${await primaryBtn.innerText()}"`)
  console.log(`- [나중에] 버튼 텍스트: "${await recessedBtn.innerText()}"`)

  // 스크린샷 1: 첫 방문 모달
  await page1.screenshot({ path: path.join(SCREENSHOT_DIR, '01_model_update_modal_light.png') })
  console.log('  -> 01_model_update_modal_light.png 저장 완료')

  // [지금 받기] 클릭 -> 다운로드 진행바 확인
  await primaryBtn.click()
  await page1.waitForTimeout(400)

  const progressLoc = page1.locator('.model-update-progress')
  const hasProgress = await progressLoc.isVisible()
  console.log(`- 다운로드 진행바 표시: ${hasProgress ? '확인됨' : '미표시'}`)
  if (hasProgress) {
    console.log(`- 진행 상태 문구: "${await progressLoc.innerText()}"`)
  }
  await page1.screenshot({ path: path.join(SCREENSHOT_DIR, '02_model_update_downloading.png') })
  console.log('  -> 02_model_update_downloading.png 저장 완료')

  await context1.close()

  // 2. 검색 -> 결과 화면 (하단 탭 숨김 & 마이크 1개만) & "1번으로 안내해줘" -> 지도 화면 (버튼 3개)
  console.log('\n2. 검색 및 지도 화면 버튼 단순화 확인')
  const context2 = await browser.newContext({
    viewport: { width: 375, height: 812 },
  })
  const page2 = await context2.newPage()

  // 당일 모달 닫힘 상태로 시작하여 메인 화면에서 시작
  await page2.goto('http://localhost:4173/?dev=0')
  await page2.evaluate(() => {
    localStorage.setItem('vc.model_dismissed_date', new Date().toISOString().slice(0, 10))
  })
  await page2.reload()
  await page2.waitForTimeout(600)

  // 만약 모달이 떠 있다면 [나중에] 클릭
  const laterBtn = page2.locator('.model-update-actions .btn-recessed')
  if (await laterBtn.isVisible()) {
    await laterBtn.click()
    await page2.waitForTimeout(300)
  }

  // 글자로 입력 열기
  const openTextBtn = page2.getByRole('button', { name: '글자로 입력', exact: true })
  await openTextBtn.click()
  await page2.waitForTimeout(300)

  // '강남역' 입력 후 제출
  const inputField = page2.locator('.text-input-field')
  await inputField.fill('강남역')
  await page2.keyboard.press('Enter')

  // 결과 화면 대기
  await page2.locator('.results-screen').waitFor({ state: 'visible', timeout: 5000 })
  console.log('- 결과 화면 표시 성공')

  // 결과 화면에서 하단 탭 내비게이션 숨김 확인
  const bottomNavVisible = await page2.locator('.bottom-nav').isVisible()
  console.log(`- 결과 화면에서 하단 탭 네비 숨김 여부: ${!bottomNavVisible ? '성공 (숨김)' : '실패 (보임)'}`)
  if (bottomNavVisible) {
    throw new Error('결과 화면에서 하단 탭 네비가 보이고 있습니다.')
  }

  // 마이크 버튼이 전체 화면에서 딱 1개(voice-prompt-bar 안의 것)만 존재하는지 확인
  const micButtonsCount = await page2.locator('.voice-prompt-btn').count()
  console.log(`- 결과 화면 내 음성 프롬프트 마이크 버튼 수: ${micButtonsCount}개 (기대: 1개)`)
  if (micButtonsCount !== 1) {
    throw new Error(`마이크 버튼 수 불일치: ${micButtonsCount}`)
  }

  await page2.screenshot({ path: path.join(SCREENSHOT_DIR, '03_search_results.png') })
  console.log('  -> 03_search_results.png 저장 완료')

  // "1번으로 안내해줘" 입력 제출 -> navconfirm 없이 즉시 지도 화면 진입 확인
  console.log('\n3. "1번으로 안내해줘" 실행 -> 즉시 지도 화면 진입 확인')
  await openTextBtn.click()
  await page2.waitForTimeout(300)
  await inputField.fill('1번으로 안내해줘')
  await page2.keyboard.press('Enter')

  // 지도 화면 하단 시트 대기
  const mapSheetLoc = page2.locator('.map-bottom-sheet')
  await mapSheetLoc.waitFor({ state: 'visible', timeout: 5000 })
  console.log('- 지도 화면 하단 시트 표시 성공')

  // 플로팅 길안내 버튼(showManualNavButton)이 완전히 제거되었는지 확인
  const manualNavFloating = await page2.locator('.floating-nav-card').isVisible()
  console.log(`- 플로팅 길안내 버튼 제거 여부: ${!manualNavFloating ? '성공 (완전 제거됨)' : '실패'}`)
  if (manualNavFloating) {
    throw new Error('플로팅 길안내 버튼이 남아 있습니다.')
  }

  // 지도 시트 터치 요소 3개 확인: [길안내 시작], [마이크 버튼], "주차 완료"
  const navBtn = mapSheetLoc.locator('.map-sheet-btn-nav')
  const navBtnText = await navBtn.innerText()
  console.log(`- 1) [길안내 시작] 버튼: "${navBtnText}"`)

  const mapMicBtn = mapSheetLoc.locator('.map-mic-btn')
  const mapMicVisible = await mapMicBtn.isVisible()
  console.log(`- 2) [마이크 버튼] 노출 여부: ${mapMicVisible ? '성공' : '실패'}`)

  const doneBtn = mapSheetLoc.locator('.map-sheet-btn-done')
  const doneBtnText = await doneBtn.innerText()
  console.log(`- 3) "주차 완료" 버튼: "${doneBtnText}"`)

  if (!navBtnText.includes('길안내 시작') || !mapMicVisible || !doneBtnText.includes('주차 완료')) {
    throw new Error('지도 화면 하단 시트 버튼 3개 구성 불일치')
  }

  await page2.screenshot({ path: path.join(SCREENSHOT_DIR, '04_map_screen_3_buttons.png') })
  console.log('  -> 04_map_screen_3_buttons.png 저장 완료')

  // 4. 주차 완료 -> 만족도 화면 -> "좋았어요" -> 저장 시트 문구 확인
  console.log('\n4. 저장 시트 ("주차장 저장하기", "카카오 로그인 후 내 주차장에 저장돼요") 확인')
  await doneBtn.click()
  await page2.waitForTimeout(500)

  // 만족도 화면에서 "좋았어요" 클릭
  const goodFeedbackBtn = page2.getByRole('button', { name: '좋았어요' })
  await goodFeedbackBtn.waitFor({ state: 'visible', timeout: 5000 })
  await goodFeedbackBtn.click()
  await page2.waitForTimeout(500)

  // 저장 시트 노출 확인
  const saveSheetLoc = page2.locator('.modal-sheet')
  const saveBtn = saveSheetLoc.locator('.btn-primary')
  const saveBtnText = await saveBtn.innerText()
  console.log(`- 저장 시트 버튼 텍스트: "${saveBtnText}" (기대: "주차장 저장하기")`)
  if (!saveBtnText.includes('주차장 저장하기')) {
    throw new Error(`저장 시트 버튼 텍스트 불일치: ${saveBtnText}`)
  }

  const saveHint = saveSheetLoc.locator('.save-sheet-hint')
  const saveHintText = await saveHint.innerText()
  console.log(`- 비로그인 안내 캡션: "${saveHintText}" (기대: "카카오 로그인 후 내 주차장에 저장돼요")`)
  if (!saveHintText.includes('카카오 로그인 후 내 주차장에 저장돼요')) {
    throw new Error(`비로그인 캡션 불일치: ${saveHintText}`)
  }

  await page2.screenshot({ path: path.join(SCREENSHOT_DIR, '05_save_sheet_non_logged_in.png') })
  console.log('  -> 05_save_sheet_non_logged_in.png 저장 완료')

  // 5. 다크 모드 캡처
  console.log('\n5. 다크 모드 확인')
  await page2.evaluate(() => {
    document.documentElement.classList.add('dark')
    localStorage.setItem('theme', 'dark')
  })
  await page2.waitForTimeout(300)
  await page2.screenshot({ path: path.join(SCREENSHOT_DIR, '06_save_sheet_dark.png') })
  console.log('  -> 06_save_sheet_dark.png 저장 완료')

  // 홈 화면 이동 후 다크 모드 촬영
  await page2.goto('http://localhost:4173/?dev=0')
  await page2.evaluate(() => {
    document.documentElement.classList.add('dark')
    localStorage.setItem('theme', 'dark')
    localStorage.setItem('vc.model_dismissed_date', new Date().toISOString().slice(0, 10))
  })
  await page2.reload()
  await page2.waitForTimeout(600)
  await page2.screenshot({ path: path.join(SCREENSHOT_DIR, '07_home_dark.png') })
  console.log('  -> 07_home_dark.png 저장 완료')

  // 6. 내 주차장 화면 및 설정 화면 AI 모델 섹션 확인
  console.log('\n6. 내 주차장 화면 및 설정 화면 AI 모델 섹션 확인')
  // Tab 2: 내 주차장
  const myTab = page2.locator('.bottom-nav__tab').nth(2)
  await myTab.click()
  await page2.waitForTimeout(500)

  const myParkingSection = await page2.locator('text=내 주차장').first().isVisible()
  console.log(`- 내 주차장 화면 "내 주차장" 명칭 노출: ${myParkingSection ? '확인됨' : '미노출'}`)

  // Tab 3: 설정
  const settingsTab = page2.locator('.bottom-nav__tab').nth(3)
  await settingsTab.click()
  await page2.waitForTimeout(500)

  const aiModelSection = await page2.locator('text=AI 모델').first().isVisible()
  console.log(`- 설정 화면 "AI 모델" 섹션 노출: ${aiModelSection ? '확인됨' : '미노출'}`)

  await page2.screenshot({ path: path.join(SCREENSHOT_DIR, '08_settings_dark.png') })
  console.log('  -> 08_settings_dark.png 저장 완료')

  await context2.close()
  await browser.close()
  console.log('\n=== 모든 시나리오 검증 및 스크린샷 촬영 성공! ===')
}

main().catch((err) => {
  console.error('검증 실패:', err)
  process.exit(1)
})
