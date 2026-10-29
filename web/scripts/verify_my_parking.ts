import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'

const SCREENSHOT_DIR = path.resolve('scratch/screenshots')
fs.mkdirSync(SCREENSHOT_DIR, { recursive: true })

async function main() {
  console.log('=== [Spotty] MY 탭 및 내 주차장 음성 안내 전체 검증 시작 ===')

  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--no-sandbox'],
  })

  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  })

  const page = await context.newPage()

  // [Flow 4] 빈 저장 목록 테스트
  console.log('\n--- [Flow 4] 저장 목록이 비어 있을 때 "내 주차장 찾아줘" ---')
  await page.goto('http://localhost:5173/?dev=1', { waitUntil: 'networkidle' })
  await page.waitForTimeout(500)

  // localStorage favorites 비우기
  await page.evaluate(() => {
    localStorage.removeItem('vc.favorites')
  })
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForTimeout(500)

  // 텍스트 입력창 열기
  await page.locator('.header-text-btn').first().click()
  await page.waitForTimeout(300)
  await page.locator('input.text-input-field').fill('내 주차장 찾아줘')
  await page.locator('button[type="submit"].btn-primary').click()
  await page.waitForTimeout(1000)

  const emptyStatus = await page.locator('.thinking-status').innerText()
  console.log(`- 빈 상태 상태 메시지: "${emptyStatus}"`)
  if (!emptyStatus.includes('저장된 주차장 없음')) {
    throw new Error('빈 저장 목록에서 "저장된 주차장 없음" 처리 실패')
  }

  // 데모 즐겨찾기 7곳 등록 (도곡초교, 역삼문화공원 등 포함)
  console.log('\n--- 테스트용 즐겨찾기 7곳 등록 ---')
  await page.evaluate(() => {
    const sampleFavs = [
      {
        lotId: '1441342',
        name: '도곡초교 공영주차장',
        address: '강남구 대치동 924-10',
        destCell: '37.49:127.05',
        savedAt: new Date(Date.now() - 10000).toISOString(),
      },
      {
        lotId: '1441360',
        name: '역삼문화공원 제2호 주차장',
        address: '강남구 역삼동 635',
        destCell: '37.50:127.02',
        savedAt: new Date(Date.now() - 20000).toISOString(),
      },
      {
        lotId: '3246348',
        name: '역삼문화공원 제1호 주차장',
        address: '강남구 역삼동 635-1',
        destCell: '37.50:127.02',
        savedAt: new Date(Date.now() - 30000).toISOString(),
      },
      {
        lotId: '1441345',
        name: '대치2동 공영주차장',
        address: '강남구 대치동 965',
        destCell: '37.50:127.06',
        savedAt: new Date(Date.now() - 40000).toISOString(),
      },
      {
        lotId: '1441349',
        name: '논현로 노상공영주차장',
        address: '강남구 논현동 123',
        destCell: '37.51:127.03',
        savedAt: new Date(Date.now() - 50000).toISOString(),
      },
      {
        lotId: '1441355',
        name: '삼성로 노상공영주차장',
        address: '강남구 삼성동 456',
        destCell: '37.51:127.05',
        savedAt: new Date(Date.now() - 60000).toISOString(),
      },
      {
        lotId: '1441359',
        name: '압구정로 공영주차장',
        address: '강남구 신사동 789',
        destCell: '37.52:127.02',
        savedAt: new Date(Date.now() - 70000).toISOString(),
      },
    ]
    localStorage.setItem('vc.favorites', JSON.stringify(sampleFavs))
  })
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForTimeout(500)

  // [Flow 1] "내 주차장 찾아줘" -> 결과 카드 및 배지 [내 주차장 · 규칙]
  console.log('\n--- [Flow 1] "내 주차장 찾아줘" (거리순 최대 3곳 + 배지) ---')
  await page.locator('.header-text-btn').first().click()
  await page.waitForTimeout(300)
  await page.locator('input.text-input-field').fill('내 주차장 찾아줘')
  await page.locator('button[type="submit"].btn-primary').click()
  await page.waitForTimeout(1000)

  const cardsCount = await page.locator('.lot-card').count()
  console.log(`- 결과 카드 수: ${cardsCount}곳 (최대 3곳이어야 함)`)
  if (cardsCount !== 3) throw new Error(`기대 카드 수 3곳 != 실제 ${cardsCount}곳`)

  const devBadgeText = await page.locator('.query-source-badge').innerText()
  console.log(`- 개발자 모드 배지 텍스트: "${devBadgeText}"`)
  if (!devBadgeText.includes('내 주차장 · 규칙')) {
    throw new Error('배지가 "내 주차장 · 규칙"으로 표시되지 않음')
  }

  // [Flow 2] "내 주차장 중에 강남역 근처" & "내 주차장 중에 홍대입구역 근처"
  console.log('\n--- [Flow 2] "내 주차장 중에 강남역 근처" (지명 필터) ---')
  await page.locator('.header-text-btn').first().click()
  await page.waitForTimeout(300)
  await page.locator('input.text-input-field').fill('내 주차장 중에 강남역 근처')
  await page.locator('button[type="submit"].btn-primary').click()
  await page.waitForTimeout(1000)

  const gangnamMatchCards = await page.locator('.lot-card').count()
  console.log(`- 강남역 1.5km 반경 매칭 카드 수: ${gangnamMatchCards}곳`)
  if (gangnamMatchCards === 0) throw new Error('강남역 저장 주차장 매칭 실패')

  console.log('\n--- [Flow 2-2] 저장 없는 지역 "내 주차장 중에 홍대입구역 근처" -> 제안 -> "응" ---')
  await page.locator('.header-text-btn').first().click()
  await page.waitForTimeout(300)
  await page.locator('input.text-input-field').fill('내 주차장 중에 홍대입구역 근처')
  await page.locator('button[type="submit"].btn-primary').click()
  await page.waitForTimeout(1000)

  const noMatchStatus = await page.locator('.thinking-status').innerText()
  console.log(`- 저장 없는 지명 상태 메시지: "${noMatchStatus}"`)
  if (!noMatchStatus.includes('홍대입구역 저장 주차장 없음')) {
    throw new Error('저장 없는 지명 안내 실패')
  }

  // "응" 답변으로 일반 검색 연동
  await page.locator('.header-text-btn').first().click()
  await page.waitForTimeout(300)
  await page.locator('input.text-input-field').fill('응')
  await page.locator('button[type="submit"].btn-primary').click()
  await page.waitForTimeout(1500)

  const generalSearchResultCards = await page.locator('.lot-card').count()
  console.log(`- "응" 답변 후 홍대입구역 일반 검색 결과 카드 수: ${generalSearchResultCards}곳`)
  if (generalSearchResultCards === 0) throw new Error('제안 응답 후 일반 검색 전환 실패')

  // [Flow 3] "도곡초교 주차장으로 가줘" -> 지도/길안내 화면 즉시 전환
  console.log('\n--- [Flow 3] "도곡초교 주차장으로 가줘" (저장 명칭 매칭 -> 즉시 지도) ---')
  await page.locator('.header-text-btn').first().click()
  await page.waitForTimeout(300)
  await page.locator('input.text-input-field').fill('도곡초교 주차장으로 가줘')
  await page.locator('button[type="submit"].btn-primary').click()
  await page.waitForTimeout(1000)

  const mapScreenVisible = await page.locator('.map-screen').isVisible()
  const mapLotTitle = await page.locator('.map-sheet-title').innerText()
  console.log(`- 지도 화면 전환 여부: ${mapScreenVisible ? '성공' : '실패'}, 주차장명: "${mapLotTitle}"`)
  if (!mapScreenVisible || !mapLotTitle.includes('도곡초교')) {
    throw new Error('저장된 주차장 명칭 발화 시 즉시 지도 이동 실패')
  }

  // 지도 화면에서는 하단 탭이 숨겨지므로, 뒤로 가기를 눌러 결과 화면으로 복귀
  await page.locator('button[aria-label="뒤로 가기"]').click()
  await page.waitForTimeout(500)

  // [MY 탭 검증]
  console.log('\n--- [MY 탭] 하단 탭 메뉴, 5개 표시 + 더 보기 + 항목 클릭 + 삭제 ---')
  const bottomTabs = page.locator('.bottom-nav__tab')
  const tabCount = await bottomTabs.count()
  console.log(`- 하단 탭 개수: ${tabCount}개 (음성 안내 / 주차장 / MY / 설정)`)
  if (tabCount !== 4) throw new Error(`기대 4개 탭 != 실제 ${tabCount}개`)

  const myTab = bottomTabs.nth(2)
  const myTabText = await myTab.innerText()
  console.log(`- 3번째 탭 텍스트: "${myTabText.trim()}"`)
  if (!myTabText.includes('MY')) throw new Error('3번째 탭이 MY가 아님')

  // MY 탭 클릭
  await myTab.click()
  await page.waitForTimeout(500)

  const myScreenVisible = await page.locator('.my-screen').isVisible()
  console.log(`- MY 화면 표시 여부: ${myScreenVisible ? '성공' : '실패'}`)
  if (!myScreenVisible) throw new Error('MY 화면 미표시')

  // 카카오 계정 카드 확인
  const kakaoCardText = await page.locator('.setting-block').first().innerText()
  console.log(`- 카카오 계정 카드 내용:\n${kakaoCardText.trim()}`)
  if (!kakaoCardText.includes('카카오 계정') || !kakaoCardText.includes('좋았어요')) {
    throw new Error('카카오 계정 안내 문구 불일치')
  }

  // 초기 5개 표시 확인
  const initialFavItemsCount = await page.locator('.fav-item').count()
  console.log(`- 초기 표시된 저장 목록 개수: ${initialFavItemsCount}곳 (기대: 5곳)`)
  if (initialFavItemsCount !== 5) throw new Error('초기 5개 제한 미적용')

  // "더 보기" 버튼 확인 및 클릭
  const moreBtn = page.getByRole('button', { name: /더 보기/ })
  const moreBtnText = await moreBtn.innerText()
  console.log(`- 더 보기 버튼 텍스트: "${moreBtnText}"`)
  if (!moreBtnText.includes('남은 2곳')) throw new Error('더 보기 남은 개수 불일치')

  await moreBtn.click()
  await page.waitForTimeout(300)
  const expandedFavItemsCount = await page.locator('.fav-item').count()
  console.log(`- 더 보기 후 저장 목록 개수: ${expandedFavItemsCount}곳 (기대: 7곳)`)
  if (expandedFavItemsCount !== 7) throw new Error('더 보기 5개 추가 실패')

  // 항목 클릭하여 지도 이동 테스트
  console.log('\n--- MY 탭 항목 클릭 -> 지도 화면 이동 및 길안내 버튼 확인 ---')
  await page.locator('.fav-item').first().click()
  await page.waitForTimeout(500)

  const fromMyMapVisible = await page.locator('.map-screen').isVisible()
  const kakaoNavBtnVisible = await page.getByRole('button', { name: /길안내/ }).isVisible()
  console.log(`- 지도 화면 전환: ${fromMyMapVisible ? '성공' : '실패'}, 길안내 버튼: ${kakaoNavBtnVisible ? '성공' : '실패'}`)
  if (!fromMyMapVisible || !kakaoNavBtnVisible) throw new Error('MY 탭에서 지도로 이동 실패')

  // 다시 MY 탭으로 복귀 (지도 화면에서 뒤로 가기를 누르면 MY 화면으로 복귀)
  await page.locator('button[aria-label="뒤로 가기"]').click()
  await page.waitForTimeout(500)

  const countBeforeDelete = await page.locator('.fav-item').count()
  await page.locator('.fav-remove-btn').first().click()
  await page.waitForTimeout(500)
  const countAfterDelete = await page.locator('.fav-item').count()
  console.log(`- 단건 삭제 전: ${countBeforeDelete}곳 -> 삭제 후: ${countAfterDelete}곳`)
  if (countAfterDelete !== countBeforeDelete - 1) throw new Error('단건 삭제 실패')

  // 스크린샷 촬영: MY 화면 (라이트 / 다크)
  console.log('\n--- MY 화면 390px 스크린샷 촬영 (라이트/다크) ---')
  for (const theme of ['light', 'dark']) {
    await page.goto(`http://localhost:5173/?screen=my&theme=${theme}&dev=1`, { waitUntil: 'networkidle' })
    await page.waitForTimeout(600)
    const filename = path.join(SCREENSHOT_DIR, `08_my_${theme}.png`)
    await page.screenshot({ path: filename, fullPage: true })
    console.log(`  -> 촬영 완료: ${path.basename(filename)}`)
  }

  await browser.close()
  console.log('\n=== 모든 검증 및 스크린샷 성공 완료! ===')
}

main().catch((err) => {
  console.error('[오류]', err)
  process.exit(1)
})
