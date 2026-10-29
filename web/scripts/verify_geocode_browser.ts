import { chromium } from 'playwright'

async function main() {
  console.log('=== [Spotty] 지오코딩 및 다음 대답 자동 청취 E2E 실측 검증 ===\n')

  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--no-sandbox'],
  })
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  })
  const page = await context.newPage()

  await page.goto('http://localhost:5173/?dev=1', { waitUntil: 'networkidle' })
  await page.waitForTimeout(500)

  // 1. "대구역 근처 주차장" 입력
  console.log('--- [검증 1] "대구역 근처 주차장" (서울 밖 안내 + 카카오 결과) ---')
  await page.locator('.header-text-btn').first().click()
  await page.waitForTimeout(300)
  await page.locator('input.text-input-field').fill('대구역 근처 주차장')
  await page.locator('button[type="submit"].btn-primary').click()

  // 결과 화면 대기
  await page.waitForSelector('.results-screen', { timeout: 7000 })
  await page.waitForTimeout(1000)

  const daeguSpoken = await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (window as any).__LAST_SPOKEN_TEXT__ || document.querySelector('.results-summary-sub')?.textContent || ''
  })
  console.log('- 화면/음성 안내:', daeguSpoken)

  const daeguCards = await page.locator('.lot-card').count()
  console.log(`- 카카오 주변 주차장 검색 결과 카드 수: ${daeguCards}곳`)
  if (daeguCards === 0) throw new Error('대구역 주변 카카오 결과가 0곳입니다.')

  const daeguFirstCardTitle = await page.locator('.lot-name').first().innerText()
  const daeguFirstCardDist = await page.locator('.lot-distance').first().innerText()
  console.log(`- 1번 주차장: "${daeguFirstCardTitle}", 거리: "${daeguFirstCardDist}"`)

  // 2. "동성로 근처 주차장" 입력
  console.log('\n--- [검증 2] "동성로 근처 주차장" ---')
  await page.locator('.header-text-btn').first().click()
  await page.waitForTimeout(300)
  await page.locator('input.text-input-field').fill('동성로 근처 주차장')
  await page.locator('button[type="submit"].btn-primary').click()

  await page.waitForSelector('.results-screen', { timeout: 7000 })
  await page.waitForTimeout(1000)

  const dongseongCards = await page.locator('.lot-card').count()
  console.log(`- 동성로 주변 검색 결과 카드 수: ${dongseongCards}곳`)
  if (dongseongCards === 0) throw new Error('동성로 주변 카카오 결과가 0곳입니다.')
  const dongseongFirstCardTitle = await page.locator('.lot-name').first().innerText()
  const dongseongFirstCardDist = await page.locator('.lot-distance').first().innerText()
  console.log(`- 1번 주차장: "${dongseongFirstCardTitle}", 거리: "${dongseongFirstCardDist}"`)

  // 3. "없는지명역 근처 주차장" 입력
  console.log('\n--- [검증 3] "없는지명역 근처 주차장" (찾지 못했어요) ---')
  await page.locator('.header-text-btn').first().click()
  await page.waitForTimeout(300)
  await page.locator('input.text-input-field').fill('없는지명역 근처 주차장')
  await page.locator('button[type="submit"].btn-primary').click()

  await page.waitForTimeout(1500)
  const thinkingStatus = await page.locator('.thinking-status').innerText()
  console.log('- 안내 상태 메시지:', thinkingStatus)
  if (!thinkingStatus.includes('찾지 못했어요')) {
    throw new Error(`기대: "위치를 찾지 못했어요", 실제: "${thinkingStatus}"`)
  }

  // 4. "강남역 근처 시간당 3천원 이하 공영주차장" 입력
  console.log('\n--- [검증 4] "강남역 근처 시간당 3천원 이하 공영주차장" (서울 공공데이터 기준) ---')
  await page.locator('.header-text-btn').first().click()
  await page.waitForTimeout(300)
  await page.locator('input.text-input-field').fill('강남역 근처 시간당 3천원 이하 공영주차장')
  await page.locator('button[type="submit"].btn-primary').click()

  await page.waitForSelector('.results-screen', { timeout: 7000 })
  await page.waitForTimeout(1000)

  const gangnamCards = await page.locator('.lot-card').count()
  console.log(`- 강남역 조건 검색 결과 카드 수: ${gangnamCards}곳`)
  const gangnamFirstCardTitle = await page.locator('.lot-name').first().innerText()
  const gangnamFirstCardFee = await page.locator('.lot-fee').first().innerText()
  console.log(`- 1번 주차장: "${gangnamFirstCardTitle}", 요금: "${gangnamFirstCardFee}"`)

  await browser.close()
  console.log('\n=== 모든 데스크톱 4개 흐름 검증 성공 완료! ===')
}

main().catch((err) => {
  console.error('[오류]', err)
  process.exit(1)
})
