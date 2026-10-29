/**
 * "찾아볼게요" 음성 완충 및 질문 3개 [AI] 배지/지연시간 검증 스크립트.
 */

import { chromium } from 'playwright';

async function main() {
  console.log('=== Playwright 브라우저 기동 (음성 흐름 및 AI 배지 검증) ===');
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--enable-unsafe-webgpu', '--no-sandbox'],
  });

  const context = await browser.newContext({
    viewport: { width: 412, height: 915 },
  });

  const page = await context.newPage();

  const ttsEvents = [];
  page.on('console', (msg) => {
    const text = msg.text();
    if (text.includes('[TTS]') || text.includes('[App]') || text.includes('찾아볼게요')) {
      console.log('  [Console]:', text);
      ttsEvents.push({ time: Date.now(), text });
    }
  });

  console.log('페이지 로드 중: http://localhost:5173/');
  await page.goto('http://localhost:5173/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);

  // 설정 탭으로 이동하여 모델 로드 확인
  const settingsTab = page.locator('.bottom-nav__tab').nth(2);
  await settingsTab.click();
  await page.waitForTimeout(500);

  // 모델 로드 시작 버튼이 보이면 클릭
  const downloadBtn = page.getByRole('button', { name: /AI 모델 받기/ });
  if (await downloadBtn.isVisible()) {
    console.log('AI 모델 받기 클릭...');
    await downloadBtn.click();
  }

  console.log('모델 준비 대기 중 (최대 60초)...');
  const startWait = Date.now();
  while (Date.now() - startWait < 60000) {
    await page.waitForTimeout(2000);
    const body = await page.innerText('body');
    if (body.includes('준비됨')) {
      console.log('  -> 모델 준비 완료 확인!');
      break;
    }
  }

  // 홈 탭으로 복귀
  const homeTab = page.locator('.bottom-nav__tab').first();
  await homeTab.click();
  await page.waitForTimeout(500);

  const testQueries = [
    { text: '강남역 근처 시간당 3천원 이하 공영주차장 찾아줘', name: '질문 1 (주차장 검색)' },
    { text: '3번으로 안내해줘', name: '질문 2 (후속 길안내)' },
    { text: '경차 할인 돼?', name: '질문 3 (조례 질의)' },
  ];

  const results = [];

  for (const item of testQueries) {
    console.log(`\n==========================================`);
    console.log(`테스트: ${item.name} - "${item.text}"`);
    console.log(`==========================================`);

    // "글자로 입력" 클릭
    const textBtn = page.locator('.header-text-btn').first();
    await textBtn.click();
    await page.waitForTimeout(300);

    const input = page.locator('input.text-input-field');
    await input.fill(item.text);

    const ttsBefore = ttsEvents.length;
    const submitBtn = page.locator('button[type="submit"].btn-primary');
    await submitBtn.click();

    // 처리 대기 (AI 추론 2~4초 + 음성 발화 대기 6초)
    await page.waitForTimeout(6000);

    // 새롭게 발생한 TTS 이벤트 확인
    const newEvents = ttsEvents.slice(ttsBefore);
    const hasWaitPhrase = newEvents.some((e) => e.text.includes('찾아볼게요'));
    console.log(`  -> "찾아볼게요" 발화 여부: ${hasWaitPhrase ? '발화됨 (OK)' : '없음 (후속 질의 또는 규칙)'}`);

    // 배지 텍스트 확인
    const badge = page.locator('.query-source-badge').first();
    let badgeText = '미표시';
    if (await badge.isVisible()) {
      badgeText = (await badge.innerText()).trim();
    }
    console.log(`  -> 결과 뱃지 텍스트: [${badgeText}]`);

    results.push({
      name: item.name,
      query: item.text,
      badgeText,
      hasWaitPhrase,
    });

    // 지도 화면이면 뒤로가기
    const backBtn = page.locator('button[aria-label="뒤로 가기"]');
    if (await backBtn.isVisible()) {
      await backBtn.click();
      await page.waitForTimeout(400);
    }
    // 홈 탭 복귀
    if (await homeTab.isVisible()) {
      await homeTab.click();
      await page.waitForTimeout(400);
    }
  }

  console.log('\n==========================================');
  console.log('=== [음성 흐름 및 AI 배지 테스트 최종 요약] ===');
  console.log('==========================================');
  for (const r of results) {
    console.log(`- ${r.name}: 뱃지=[${r.badgeText}], "찾아볼게요"=${r.hasWaitPhrase ? 'O' : 'X'}`);
  }

  await browser.close();
  console.log('\n검증 완료!');
}

main().catch((err) => {
  console.error('실패:', err);
  process.exit(1);
});
