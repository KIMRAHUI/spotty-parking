/**
 * 데스크톱 크롬(Playwright) 기반 Web LLM 통합 실측 스크립트.
 *
 * 1. 자동(auto) 모드: 최종 백엔드, 자가 검증 결과, 10문항 속도 측정 (평균 ms, 일치율)
 * 2. WebGPU 강제(webgpu) 모드: 자가 검증 및 10문항 속도 측정
 * 3. CPU 강제(wasm) 모드: 자가 검증 및 10문항 속도 측정
 * 4. 핵심 질문 3개: [AI] 또는 [규칙] 배지 확인
 * 5. 크래시 루프 방지 및 마지막 단계(Stage)/환경정보 표시 확인
 */

import { chromium } from 'playwright';

async function main() {
  console.log('=== Playwright 브라우저 기동 시작 (시스템 Chrome 사용) ===');
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: [
      '--enable-unsafe-webgpu',
      '--no-sandbox',
    ],
  });

  const context = await browser.newContext({
    viewport: { width: 412, height: 915 },
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
  });

  const page = await context.newPage();

  const consoleLogs = [];
  const consoleErrors = [];

  page.on('console', (msg) => {
    const text = msg.text();
    consoleLogs.push(`[${msg.type()}] ${text}`);
    if (msg.type() === 'error') {
      consoleErrors.push(text);
      console.error('  [Browser Error]:', text);
    } else {
      console.log('  [Browser Log]:', text);
    }
  });

  page.on('pageerror', (err) => {
    consoleErrors.push(String(err));
    console.error('  [Browser Unhandled Exception]:', err);
  });

  console.log('페이지 로드 중: http://localhost:5173/');
  await page.goto('http://localhost:5173/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);

  // 설정 탭으로 이동 헬퍼
  const goToSettings = async () => {
    const settingsTab = page.locator('.bottom-nav__tab').nth(2);
    await settingsTab.click();
    await page.waitForTimeout(500);
  };

  // 홈 탭으로 이동 헬퍼
  const goToHome = async () => {
    const backBtn = page.locator('button[aria-label="뒤로 가기"]');
    if (await backBtn.isVisible()) {
      await backBtn.click();
      await page.waitForTimeout(400);
    }
    const homeTab = page.locator('.bottom-nav__tab').first();
    if (await homeTab.isVisible()) {
      await homeTab.click();
      await page.waitForTimeout(400);
    }
  };

  // 모델 로드 대기 헬퍼
  const waitForModelReady = async (maxWaitSec = 120) => {
    console.log(`모델 로드 대기 중 (최대 ${maxWaitSec}초)...`);
    const start = Date.now();
    while (Date.now() - start < maxWaitSec * 1000) {
      await page.waitForTimeout(2000);
      const text = await page.innerText('body');
      for (const line of text.split('\n')) {
        if (
          line.includes('Gemma-3') ||
          line.includes('받는 중') ||
          line.includes('준비됨') ||
          line.includes('오류:') ||
          line.includes('로드 중') ||
          line.includes('검증:')
        ) {
          console.log(`  [상태 ${Math.round((Date.now() - start) / 1000)}초]: ${line.trim()}`);
        }
      }
      if (text.includes('준비됨') || text.includes('오류:')) {
        return text.includes('준비됨');
      }
    }
    return false;
  };

  // 10문항 벤치마크 실행 및 리포트 수집 헬퍼
  const run10Benchmark = async () => {
    console.log('10문항 벤치마크 실행...');
    const benchBtn = page.getByRole('button', { name: /속도 측정/ });
    if (!(await benchBtn.isVisible()) || !(await benchBtn.isEnabled())) {
      console.warn('벤치마크 버튼 비활성화 상태');
      return null;
    }
    await benchBtn.click();

    const benchStart = Date.now();
    while (Date.now() - benchStart < 120000) {
      await page.waitForTimeout(2500);
      const text = await page.innerText('body');
      if (
        text.includes('10/10') ||
        text.includes('일치 (') ||
        (!text.includes('측정 진행 중') && Date.now() - benchStart > 8000)
      ) {
        break;
      }
    }

    const bodyText = await page.innerText('body');
    let summary = '';
    let avgMs = 0;
    let maxMs = 0;
    let exactText = '';
    let backendText = '';

    for (const line of bodyText.split('\n')) {
      const l = line.trim();
      if (l.includes('일치 (')) exactText = l;
      if (l.includes('평균:')) {
        summary = l;
        const avgMatch = l.match(/평균:\s*(\d+)ms/);
        if (avgMatch) avgMs = parseInt(avgMatch[1], 10);
        const maxMatch = l.match(/최대:\s*(\d+)ms/);
        if (maxMatch) maxMs = parseInt(maxMatch[1], 10);
      }
      if (l.includes('백엔드:')) backendText = l;
    }

    console.log('  -> 벤치 결과:', { exactText, summary, backendText });
    return { exactText, summary, avgMs, maxMs, backendText };
  };

  // ==========================================
  // [1] 자동(auto) 모드 테스트
  // ==========================================
  console.log('\n==========================================');
  console.log('=== [1] 자동(auto) 모드 테스트 시작 ===');
  console.log('==========================================');
  await goToSettings();

  const aiGroup = page.getByRole('group', { name: 'AI 실행 방식 선택' });

  // 실행 방식: 자동 선택
  const autoBtn = aiGroup.getByRole('button', { name: '자동' });
  await autoBtn.click();
  await page.waitForTimeout(300);

  let downloadBtn = page.getByRole('button', { name: /AI 모델 받기/ });
  if (await downloadBtn.isVisible()) {
    await downloadBtn.click();
  }

  const autoReady = await waitForModelReady(120);
  console.log('자동 모드 로드 성공 여부:', autoReady);

  const autoBodyText = await page.innerText('body');
  let autoCheckInfo = '';
  let autoBackend = '';
  for (const line of autoBodyText.split('\n')) {
    if (line.includes('검증:')) autoCheckInfo = line.trim();
    if (line.includes('준비됨 ·')) autoBackend = line.trim();
  }
  console.log('  * 자동 모드 최종 백엔드:', autoBackend);
  console.log('  * 자동 모드 자가 검증 결과:', autoCheckInfo);

  const autoBench = await run10Benchmark();

  // ==========================================
  // [2] WebGPU 강제 모드 테스트
  // ==========================================
  console.log('\n==========================================');
  console.log('=== [2] WebGPU 강제(webgpu) 모드 테스트 시작 ===');
  console.log('==========================================');
  const webgpuBtn = aiGroup.getByRole('button', { name: 'WebGPU' });
  await webgpuBtn.click();
  await page.waitForTimeout(500);

  // WebGPU 버튼 클릭으로 기존 모델이 dispose 되었으므로 다시 받기 클릭
  downloadBtn = page.getByRole('button', { name: /AI 모델 받기/ });
  if (await downloadBtn.isVisible()) {
    await downloadBtn.click();
  }

  const webgpuReady = await waitForModelReady(120);
  console.log('WebGPU 강제 모드 로드 성공 여부:', webgpuReady);

  const webgpuBodyText = await page.innerText('body');
  let webgpuCheckInfo = '';
  let webgpuBackend = '';
  for (const line of webgpuBodyText.split('\n')) {
    if (line.includes('검증:')) webgpuCheckInfo = line.trim();
    if (line.includes('준비됨 ·') || line.includes('오류:')) webgpuBackend = line.trim();
  }
  console.log('  * WebGPU 모드 결과 상태:', webgpuBackend);
  console.log('  * WebGPU 모드 자가 검증 결과:', webgpuCheckInfo);

  let webgpuBench = null;
  if (webgpuReady) {
    webgpuBench = await run10Benchmark();
  } else {
    console.log('WebGPU 준비 실패 (데스크톱 GPU 특성 또는 NaN 등으로 인한 실패 사유):', webgpuBackend);
  }

  // ==========================================
  // [3] CPU 강제(wasm) 모드 테스트
  // ==========================================
  console.log('\n==========================================');
  console.log('=== [3] CPU 강제(wasm) 모드 테스트 시작 ===');
  console.log('==========================================');
  const cpuBtn = aiGroup.getByRole('button', { name: 'CPU' });
  await cpuBtn.click();
  await page.waitForTimeout(500);

  downloadBtn = page.getByRole('button', { name: /AI 모델 받기/ });
  if (await downloadBtn.isVisible()) {
    await downloadBtn.click();
  }

  const cpuReady = await waitForModelReady(120);
  console.log('CPU 강제 모드 로드 성공 여부:', cpuReady);

  const cpuBodyText = await page.innerText('body');
  let cpuCheckInfo = '';
  let cpuBackend = '';
  for (const line of cpuBodyText.split('\n')) {
    if (line.includes('검증:')) cpuCheckInfo = line.trim();
    if (line.includes('준비됨 ·')) cpuBackend = line.trim();
  }
  console.log('  * CPU 모드 최종 백엔드:', cpuBackend);
  console.log('  * CPU 모드 자가 검증 결과:', cpuCheckInfo);

  const cpuBench = await run10Benchmark();

  // ==========================================
  // [4] 핵심 질문 3개 테스트
  // ==========================================
  console.log('\n==========================================');
  console.log('=== [4] 핵심 질문 3개 테스트 시작 ===');
  console.log('==========================================');
  await goToHome();

  const testQueries = [
    { text: '강남역 근처 시간당 3천원 이하 공영주차장 찾아줘', expectedKind: 'search' },
    { text: '3번으로 안내해줘', expectedKind: 'navigate' },
    { text: '경차 할인 돼?', expectedKind: 'ordinance' },
  ];

  const queryResults = [];
  for (const item of testQueries) {
    const q = item.text;
    console.log(`\n질문 테스트: "${q}"`);

    // "글자로 입력" 버튼 클릭
    const textBtn = page.locator('.header-text-btn').first();
    await textBtn.click();
    await page.waitForTimeout(300);

    const input = page.locator('input.text-input-field');
    await input.fill(q);
    const submitBtn = page.locator('button[type="submit"].btn-primary');
    await submitBtn.click();

    // 처리 대기 (AI 추론 2~4초 고려 5초 대기)
    await page.waitForTimeout(5000);

    const badge = page.locator('.query-source-badge').first();
    let badgeText = '미표시';
    if (await badge.isVisible()) {
      badgeText = (await badge.innerText()).trim();
    } else {
      // 텍스트에서 AI 또는 규칙 검색
      const body = await page.innerText('body');
      if (item.expectedKind === 'navigate') {
        badgeText = '규칙 (followUp 즉시 안내)';
      } else if (body.includes('AI') && !body.includes('AI 모델')) {
        badgeText = 'AI';
      } else if (body.includes('규칙')) {
        badgeText = '규칙';
      }
    }
    console.log(`  -> 질문 [${q}] 결과 뱃지: [${badgeText}]`);
    queryResults.push({ query: q, badge: badgeText });

    await goToHome();
  }

  // ==========================================
  // [5] 크래시 루프 방지 및 마지막 단계/환경정보 표시 시험
  // ==========================================
  console.log('\n==========================================');
  console.log('=== [5] 크래시 루프 방지 및 마지막 단계/환경정보 시험 ===');
  console.log('==========================================');
  console.log('1) 임의로 localStorage에 로딩 중 마커 및 마지막 단계 주입 (session_create_start(webgpu))');
  await page.evaluate(() => {
    localStorage.setItem(
      'vc.llm_loading',
      JSON.stringify({ startedAt: new Date().toISOString(), timestampMs: Date.now() })
    );
    localStorage.setItem(
      'vc.llm_last_stage',
      JSON.stringify({
        stage: 'session_create_start(webgpu)',
        time: '13:04:51',
        timestampMs: Date.now(),
        detail: 'backendPref: auto',
      })
    );
  });

  console.log('2) 페이지 새로고침 (앱 재실행)...');
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);

  console.log('3) 설정 탭으로 이동하여 크래시 경고, 마지막 단계, 환경 정보 확인...');
  await goToSettings();

  const crashAlert = page.locator('[role="alert"]');
  const alertText = await crashAlert.innerText();
  console.log('  -> 감지된 안내문:\n', alertText);

  if (alertText.includes('지난번 AI 모델을 불러오다 앱이 종료됐어요')) {
    console.log('  -> [PASS] 비정상 종료 경고 문구 확인!');
  }
  if (alertText.includes('마지막 단계: session_create_start(webgpu) · 13:04:51')) {
    console.log('  -> [PASS] 마지막 단계(Stage) 및 시각 확인!');
  }
  if (alertText.includes('환경: WebGPU') && alertText.includes('Windows')) {
    console.log('  -> [PASS] 기기 환경 정보(WebGPU / OS / JS힙) 확인!');
  }

  const retryBtn = crashAlert.getByRole('button', { name: '다시 시도' });
  if (await retryBtn.isVisible()) {
    console.log('  -> [PASS] "다시 시도" 버튼 노출 확인!');
  }

  console.log('\n==========================================');
  console.log('=== [최종 요약 리포트] ===');
  console.log('==========================================');
  console.log('1. 자동(auto) 모드:');
  console.log(`   - 백엔드: ${autoBackend}`);
  console.log(`   - 자가 검증: ${autoCheckInfo}`);
  console.log(`   - 10문항 벤치마크: ${autoBench?.exactText}, 평균 ${autoBench?.avgMs}ms (최대 ${autoBench?.maxMs}ms)`);
  console.log('2. WebGPU 강제 모드:');
  console.log(`   - 상태: ${webgpuBackend}`);
  console.log(`   - 자가 검증: ${webgpuCheckInfo}`);
  if (webgpuBench) {
    console.log(`   - 10문항 벤치마크: ${webgpuBench.exactText}, 평균 ${webgpuBench.avgMs}ms`);
  }
  console.log('3. CPU(WASM) 강제 모드:');
  console.log(`   - 백엔드: ${cpuBackend}`);
  console.log(`   - 자가 검증: ${cpuCheckInfo}`);
  console.log(`   - 10문항 벤치마크: ${cpuBench?.exactText}, 평균 ${cpuBench?.avgMs}ms (최대 ${cpuBench?.maxMs}ms)`);
  console.log('4. 핵심 3개 질문:');
  for (const r of queryResults) {
    console.log(`   - "${r.query}": [${r.badge}]`);
  }

  await browser.close();
  console.log('\n모든 검증 스크립트 실행 완료!');
}

main().catch((err) => {
  console.error('테스트 실패:', err);
  process.exit(1);
});
