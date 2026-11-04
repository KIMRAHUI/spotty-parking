/**
 * Gemma-3-270m-it LoRA v2 ONNX 모델 기반 스마트 조건 추출기.
 *
 * - 규칙 추출기(extractQuery)를 베이스라인으로 즉시 준비해 두고,
 * - 모델이 준비되어 있으면 Web Worker에 비동기 질의(최대 3초 타임아웃).
 * - 모델 출력(컴팩트 JSON)을 파싱/검증/지명표준화(findPlace)하여 유효하면 모델 결과 채택,
 * - 모델 준비 전/실패/시간 초과/꺼짐 시에는 조용히 규칙 결과로 대체합니다.
 */

import { extractQuery, findPlace } from './extract';
import { normalizeTranscript } from './transcript';
import type { Intent, ParkingQuery } from './types';
import {
  getLlmStats,
  saveLlmStats,
  setLlmLoadingMarker,
  clearLlmLoadingMarker,
  getLlmLoadingMarker,
  getLlmBackendPref,
  setLlmBackendPref,
  saveLlmLastStage,
  getLlmLastStage,
  clearLlmLastStage,
  getLlmCrashCount,
  incrementLlmCrashCount,
  clearLlmCrashCount,
  type BackendPref,
  type LlmStageInfo,
  type RuleReason,
  saveRecentQueryLog,
} from './store';

export const APP_START_TIME = typeof window !== 'undefined'
  ? new Date().toTimeString().split(' ')[0]
  : '00:00:00';

export const DEFAULT_LLM_TIMEOUT_MS = 6000;

export type QuerySource = 'llm' | 'rule';

export interface SmartExtractResult {
  query: ParkingQuery;
  source: QuerySource;
  latencyMs: number;
  ruleReason?: RuleReason;
  rawOutput?: string;
}

export function formatRuleReason(reason?: RuleReason): string {
  switch (reason) {
    case 'ready_not_yet':
      return '준비 안 됨';
    case 'loading':
      return '불러오는 중';
    case 'disabled':
      return 'AI 꺼짐';
    case 'timeout':
      return '시간 초과';
    case 'invalid_output':
      return '잘못된 출력';
    case 'error':
      return '오류';
    case 'worker_missing':
      return '워커 없음';
    case 'my_parking':
      return '내 주차장';
    default:
      return '';
  }
}

export interface LlmStatus {
  ready: boolean;
  loading: boolean;
  progress: number;
  backend: 'webgpu' | 'wasm';
  backendPref: BackendPref;
  statusText: string;
  stage?: string;
  stageDetail?: string;
  selfCheckInfo?: string;
  lastStageInfo?: LlmStageInfo | null;
  error?: string;
  downloadTimeMs?: number;
  loadTimeMs?: number;
  crashed?: boolean;
}

let worker: Worker | null = null;
const initialLoadingMarker = getLlmLoadingMarker();
const initialCrashed = Boolean(initialLoadingMarker);
const initialLastStage = getLlmLastStage();
const initialBackendPref = getLlmBackendPref();

let willAutoRetryCrash = false;
let isConsecutiveCrashed = false;

if (initialCrashed) {
  const count = getLlmCrashCount();
  if (count === 0) {
    // 1번째 크래시: 다음 접속 때 자동으로 한 번만 더 시도
    incrementLlmCrashCount();
    clearLlmLoadingMarker();
    willAutoRetryCrash = true;
    isConsecutiveCrashed = false;
  } else {
    // 2번 연속 꺼짐: 자동 불러오기를 멈춤. 횟수를 2 이상으로 올려 두어야 다음 접속에도 계속 멈춘다
    // (안 올리면 다음 접속에서 다시 자동 불러오기 → 꺼짐이 번갈아 반복된다)
    if (count < 2) incrementLlmCrashCount();
    clearLlmLoadingMarker();
    willAutoRetryCrash = false;
    isConsecutiveCrashed = true;
  }
} else {
  // 로딩 마커가 없는데 이미 2회 이상 크래시 기록이 남아있는 경우 방어
  if (getLlmCrashCount() >= 2) {
    isConsecutiveCrashed = true;
  }
}

const currentStatus: LlmStatus = {
  ready: false,
  loading: false,
  progress: 0,
  backend: 'wasm',
  backendPref: initialBackendPref,
  statusText: isConsecutiveCrashed ? 'AI 모델을 불러오지 못해 기본 모드로 동작 중이에요' : '기본 모드',
  crashed: isConsecutiveCrashed,
  lastStageInfo: initialLastStage,
};

const statusListeners = new Set<(status: LlmStatus) => void>();
const pendingRequests = new Map<
  string,
  {
    resolve: (val: { rawOutput: string; latencyMs: number } | null) => void;
    timer: number;
  }
>();

let requestCounter = 0;
let loadStartTimestamp = 0;

function notifyStatus() {
  const stats = getLlmStats();
  const statusWithStats: LlmStatus = {
    ...currentStatus,
    downloadTimeMs: stats.downloadTimeMs,
    loadTimeMs: stats.loadTimeMs,
  };
  for (const listener of statusListeners) {
    listener(statusWithStats);
  }
}

/** LLM Worker 인스턴스를 초기화하고 이벤트 리스너를 바인딩한다. */
export function getLlmWorker(): Worker | null {
  if (typeof window === 'undefined') return null;
  if (!worker) {
    try {
      worker = new Worker(new URL('./llm.worker.ts', import.meta.url), {
        type: 'module',
      });

      worker.addEventListener('message', (event: MessageEvent) => {
        const { data } = event;
        if (!data || typeof data !== 'object') return;

        switch (data.type) {
          case 'stage': {
            currentStatus.stage = data.stage;
            currentStatus.stageDetail = data.detail;
            saveLlmLastStage(data.stage, data.detail);
            currentStatus.lastStageInfo = getLlmLastStage();
            notifyStatus();
            break;
          }

          case 'status': {
            const wasLoading = currentStatus.loading;
            currentStatus.ready = Boolean(data.ready);
            currentStatus.loading = Boolean(data.loading);
            currentStatus.backend = data.backend === 'webgpu' ? 'webgpu' : 'wasm';
            currentStatus.backendPref = (data.backendPref as BackendPref) || getLlmBackendPref();
            if (data.selfCheckInfo) {
              currentStatus.selfCheckInfo = data.selfCheckInfo;
            }
            currentStatus.error = data.error;

            if (currentStatus.ready) {
              clearLlmLoadingMarker();
              clearLlmLastStage();
              clearLlmCrashCount();
              currentStatus.crashed = false;
              currentStatus.lastStageInfo = null;
              currentStatus.statusText = `준비됨 (${currentStatus.backend === 'webgpu' ? 'WebGPU' : 'CPU(WASM)'})`;
              if (wasLoading && loadStartTimestamp > 0) {
                const elapsed = Math.round(performance.now() - loadStartTimestamp);
                const stats = getLlmStats();
                if (!stats.hasDownloaded) {
                  // 첫 다운로드 완료
                  saveLlmStats({ hasDownloaded: true, downloadTimeMs: elapsed });
                } else {
                  // 브라우저 캐시에서 로드 완료
                  saveLlmStats({ loadTimeMs: elapsed });
                }
                loadStartTimestamp = 0;
              }
            } else if (currentStatus.loading) {
              currentStatus.statusText = '모델 로드 중...';
            } else if (currentStatus.error) {
              clearLlmLoadingMarker();
              currentStatus.statusText = `오류: ${currentStatus.error}`;
            } else {
              currentStatus.statusText = '모델 없음';
            }
            notifyStatus();
            break;
          }

          case 'progress': {
            currentStatus.progress = typeof data.progress === 'number' ? data.progress : 0;
            currentStatus.statusText = data.statusText || `${currentStatus.progress}% 다운로드 중...`;
            notifyStatus();
            break;
          }

          case 'extract_result': {
            const pending = pendingRequests.get(data.id);
            if (pending) {
              window.clearTimeout(pending.timer);
              pendingRequests.delete(data.id);
              pending.resolve({
                rawOutput: data.rawOutput || '',
                latencyMs: data.latencyMs || 0,
              });
            }
            break;
          }

          case 'extract_error': {
            const pending = pendingRequests.get(data.id);
            if (pending) {
              window.clearTimeout(pending.timer);
              pendingRequests.delete(data.id);
              pending.resolve(null);
            }
            break;
          }
        }
      });

      // 초기 상태 점검 요청
      worker.postMessage({ type: 'check_status' });

      // 받아 둔 모델이 있으면 앱을 켜자마자(첫 화면에서) 바로 불러온다.
      // 불러오는 약 1분 동안은 반응이 느릴 수 있어 첫 화면에 "AI 준비 중…"을 표시한다 (App.tsx).
      const stats = getLlmStats();
      if (stats.hasDownloaded && !stats.disabled && (willAutoRetryCrash || !currentStatus.crashed)) {
        if (isReturnAfterReload()) {
          // 카카오맵에서 돌아와 새로 연 페이지: 모델을 올리는 약 1분 동안 아이폰 음성 인식이 끊긴다 (11/04 실측, 듣기 3초 만에 aborted).
          // 복귀 대화("다른 주차장 찾을까요?", 기준 묻기)는 규칙만으로 되므로, 조용해질 때까지 미룬다 → resumeDeferredModelLoad()
          autoLoadDeferred = true;
          console.log('[LLM] 복귀 후 새로 연 페이지 → 모델 불러오기를 미룸');
        } else {
          if (willAutoRetryCrash) console.log('[LLM] 지난번 크래시 발생 후 1회 자동 재시도 로드');
          startLoadModel();
        }
      }
    } catch (e) {
      console.warn('[LLM] Worker 생성 실패:', e);
      worker = null;
    }
  }
  return worker;
}

/** 모델 다운로드 및 로드를 시작한다. */
let autoLoadDeferred = false;

function isReturnAfterReload(): boolean {
  try {
    return sessionStorage.getItem('vc.returnAfterReload') === '1';
  } catch {
    return false;
  }
}

/** 미뤄 둔 모델 불러오기가 있는지 */
export function isModelLoadDeferred(): boolean {
  return autoLoadDeferred;
}

/** 미뤄 둔 모델 불러오기를 지금 시작 (앱이 조용할 때 App.tsx 가 부른다) */
export function resumeDeferredModelLoad(): void {
  if (!autoLoadDeferred) return;
  autoLoadDeferred = false;
  console.log('[LLM] 미뤄 둔 모델 불러오기 시작');
  startLoadModel();
}

export function startLoadModel(backendPref?: BackendPref): void {
  autoLoadDeferred = false;
  const w = getLlmWorker();
  if (!w) return;
  if (currentStatus.ready || currentStatus.loading) return;

  const pref = backendPref ?? getLlmBackendPref();

  // 로드 시작 직전 표시 기록 (시각 포함)
  setLlmLoadingMarker();
  saveLlmLastStage('init_start', `backendPref: ${pref}`);
  currentStatus.lastStageInfo = getLlmLastStage();
  currentStatus.crashed = false;
  currentStatus.backendPref = pref;

  loadStartTimestamp = performance.now();
  currentStatus.loading = true;
  currentStatus.progress = 0;
  currentStatus.statusText = '다운로드 시작...';
  notifyStatus();

  w.postMessage({ type: 'load', backendPref: pref });
}

/** 크래시 상태를 초기화하고 모델 로드를 명시적으로 재시도한다. */
export function retryLoadModel(backendPref?: BackendPref): void {
  clearLlmLoadingMarker();
  clearLlmLastStage();
  clearLlmCrashCount();
  currentStatus.crashed = false;
  currentStatus.lastStageInfo = null;
  startLoadModel(backendPref);
}

/** AI 실행 방식을 변경한다. */
export function changeBackendPref(pref: BackendPref): void {
  setLlmBackendPref(pref);
  currentStatus.backendPref = pref;
  notifyStatus();
}

/** 현재 실행 중인 모델 메모리를 해제한다 (테스트 및 모드 전환용). */
export function disposeLlm(): void {
  if (worker) {
    worker.postMessage({ type: 'dispose' });
    currentStatus.ready = false;
    currentStatus.loading = false;
    currentStatus.statusText = '모델 없음';
    notifyStatus();
  }
}

/** 구 모델(570MB) 캐시 정리를 명시적으로 요청한다. */
export function cleanOldModelCache(): void {
  const w = getLlmWorker();
  w?.postMessage({ type: 'clean_cache' });
}

/** 모델 상태 구독 함수 */
export function subscribeLlmStatus(listener: (status: LlmStatus) => void): () => void {
  statusListeners.add(listener);
  // 즉시 현재 상태 전달
  const stats = getLlmStats();
  listener({
    ...currentStatus,
    downloadTimeMs: stats.downloadTimeMs,
    loadTimeMs: stats.loadTimeMs,
  });
  return () => {
    statusListeners.delete(listener);
  };
}

/** 모델이 현재 사용 가능한지 확인한다. */
export function isLlmReady(): boolean {
  const stats = getLlmStats();
  if (stats.disabled) return false;
  return currentStatus.ready && worker !== null;
}

/** 모델 준비 상태와 구체적인 미준비 사유를 판정 */
export function checkLlmReadiness(): { ready: boolean; reason?: RuleReason } {
  const stats = getLlmStats();
  if (stats.disabled) return { ready: false, reason: 'disabled' };
  if (currentStatus.loading) return { ready: false, reason: 'loading' };
  if (!worker) return { ready: false, reason: 'worker_missing' };
  if (!currentStatus.ready) return { ready: false, reason: 'ready_not_yet' };
  return { ready: true };
}

/** 현재 모델 상태 동기 반환 */
export function getLlmStatus(): LlmStatus {
  const stats = getLlmStats();
  return {
    ...currentStatus,
    downloadTimeMs: stats.downloadTimeMs,
    loadTimeMs: stats.loadTimeMs,
  };
}

/** LLM 출력(컴팩트 JSON)을 파싱하고 스키마 검증 및 지명 보정을 수행한다. */
export function parseLlmOutput(raw: string): ParkingQuery | null {
  if (!raw || typeof raw !== 'string') return null;

  // 1. 코드블록 감싸기(```json ... ```) 제거
  let text = raw.trim();
  const codeBlockMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (codeBlockMatch) {
    text = codeBlockMatch[1].trim();
  }

  // 2. 첫 { ... } 추출
  const startIdx = text.indexOf('{');
  const endIdx = text.lastIndexOf('}');
  if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
    return null;
  }
  const jsonStr = text.slice(startIdx, endIdx + 1);

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(jsonStr);
  } catch {
    return null;
  }

  if (typeof parsed !== 'object' || parsed === null) return null;

  // 3. 의도(intent) 필수 검증
  const intent = parsed.intent;
  if (intent !== 'search_parking' && intent !== 'parking_rule' && intent !== 'out_of_scope') {
    return null;
  }

  // 4. 빠진 필드는 ParkingQuery 기본값(null, false)으로 채우기 & 타입 검증
  const areaVal = typeof parsed.area === 'string' && parsed.area.trim() ? parsed.area.trim() : null;
  const placeNameVal = typeof parsed.place_name === 'string' && parsed.place_name.trim() ? parsed.place_name.trim() : null;
  const operatorVal = parsed.operator_type === '공영' || parsed.operator_type === '민영' ? parsed.operator_type : null;
  const radiusVal = typeof parsed.radius_m === 'number' && !isNaN(parsed.radius_m) ? Math.round(parsed.radius_m) : null;
  const maxFeeVal = typeof parsed.max_fee_per_hour === 'number' && !isNaN(parsed.max_fee_per_hour) ? Math.round(parsed.max_fee_per_hour) : null;
  const targetRefVal = typeof parsed.target_ref === 'string' && parsed.target_ref.trim() ? parsed.target_ref.trim() : null;

  const query: ParkingQuery = {
    intent: intent as Intent,
    area: areaVal,
    place_name: placeNameVal,
    near_me: Boolean(parsed.near_me),
    radius_m: radiusVal,
    max_fee_per_hour: maxFeeVal,
    free_only: Boolean(parsed.free_only),
    operator_type: operatorVal,
    open_now: Boolean(parsed.open_now),
    open_24h: Boolean(parsed.open_24h),
    has_space_now: Boolean(parsed.has_space_now),
    exclude_current: Boolean(parsed.exclude_current),
    target_ref: targetRefVal,
  };

  // 5. area는 findPlace로 표준화 (파이썬 postprocess.py와 동일한 역할)
  if (query.area) {
    const stdArea = findPlace(query.area);
    if (stdArea) {
      query.area = stdArea;
    }
  }

  return query;
}

/** Worker에 추론을 요청하고 timeoutMs 내에 raw 출력을 반환받는다. */
export function requestLlmExtract(
  text: string,
  timeoutMs = DEFAULT_LLM_TIMEOUT_MS,
): Promise<{ rawOutput: string; latencyMs: number } | null> {
  const w = getLlmWorker();
  if (!w || !isLlmReady()) {
    return Promise.resolve(null);
  }

  const id = `req_${++requestCounter}_${Date.now()}`;

  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      pendingRequests.delete(id);
      resolve(null);
    }, timeoutMs);

    pendingRequests.set(id, { resolve, timer });
    w.postMessage({ type: 'extract', id, text });
  });
}

/**
 * 스마트 조건 추출기 (메인 엔트리포인트).
 *
 * 1. 규칙 기반 extractQuery를 즉시 실행.
 * 2. 모델이 준비되어 있고 활성화된 경우 Worker에 동시 질의 (기본 6초 타임아웃).
 * 3. 모델이 제한시간 내에 유효한 ParkingQuery를 반환하면 모델 결과 채택, 아니면 규칙 결과 반환.
 * 4. 사유별 판정 및 최근 질문 로그(5개)를 기록하여 모바일 Safari 디버깅 지원.
 */
export async function extractQuerySmart(
  rawText: string,
  timeoutMs = DEFAULT_LLM_TIMEOUT_MS,
): Promise<SmartExtractResult> {
  // 음성 및 글자 입력 공통 전처리 적용 (한글 숫자 및 시간당 요금 환산)
  const cleanedText = normalizeTranscript(rawText);

  // 규칙 추출기는 즉시 동기 실행하여 대비
  const startRule = performance.now();
  const ruleResult = extractQuery(cleanedText);
  const ruleLatency = Math.round(performance.now() - startRule);

  const readiness = checkLlmReadiness();
  const nowTime = new Date().toTimeString().split(' ')[0];

  // 모델이 준비되지 않았거나 꺼져 있으면 즉시 규칙 반환
  if (!readiness.ready) {
    saveRecentQueryLog({
      id: `q_${Date.now()}`,
      time: nowTime,
      query: rawText,
      source: 'rule',
      latencyMs: ruleLatency,
      ruleReason: readiness.reason,
      statusText: currentStatus.statusText,
      workerReady: currentStatus.ready,
      workerLoading: currentStatus.loading,
      hasWorker: worker !== null,
      appStartedAt: APP_START_TIME,
      backend: currentStatus.backend,
    });
    return {
      query: ruleResult,
      source: 'rule',
      latencyMs: ruleLatency,
      ruleReason: readiness.reason,
    };
  }

  try {
    const llmRes = await requestLlmExtract(cleanedText, timeoutMs);
    if (!llmRes) {
      // 6초 초과 타임아웃
      saveRecentQueryLog({
        id: `q_${Date.now()}`,
        time: nowTime,
        query: rawText,
        source: 'rule',
        latencyMs: timeoutMs,
        ruleReason: 'timeout',
        statusText: currentStatus.statusText,
        workerReady: currentStatus.ready,
        workerLoading: currentStatus.loading,
        hasWorker: worker !== null,
        appStartedAt: APP_START_TIME,
        backend: currentStatus.backend,
      });
      return {
        query: ruleResult,
        source: 'rule',
        latencyMs: timeoutMs,
        ruleReason: 'timeout',
      };
    }

    const parsed = parseLlmOutput(llmRes.rawOutput);
    // 모델이 가게 이름을 놓쳤고 지역도 없는데 규칙이 가게 이름을 찾았으면 보탠다 ("미남장어 수성점 주차장")
    if (parsed && parsed.intent === 'search_parking' && !parsed.place_name && !parsed.area && ruleResult.place_name) {
      parsed.place_name = ruleResult.place_name;
    }
    if (parsed) {
      saveRecentQueryLog({
        id: `q_${Date.now()}`,
        time: nowTime,
        query: rawText,
        source: 'llm',
        latencyMs: llmRes.latencyMs,
        statusText: currentStatus.statusText,
        workerReady: currentStatus.ready,
        workerLoading: currentStatus.loading,
        hasWorker: worker !== null,
        appStartedAt: APP_START_TIME,
        backend: currentStatus.backend,
      });
      return {
        query: parsed,
        source: 'llm',
        latencyMs: llmRes.latencyMs,
        rawOutput: llmRes.rawOutput,
      };
    } else {
      // JSON 파싱 실패 또는 의도 불일치
      saveRecentQueryLog({
        id: `q_${Date.now()}`,
        time: nowTime,
        query: rawText,
        source: 'rule',
        latencyMs: llmRes.latencyMs,
        ruleReason: 'invalid_output',
        statusText: currentStatus.statusText,
        workerReady: currentStatus.ready,
        workerLoading: currentStatus.loading,
        hasWorker: worker !== null,
        appStartedAt: APP_START_TIME,
        backend: currentStatus.backend,
      });
      return {
        query: ruleResult,
        source: 'rule',
        latencyMs: llmRes.latencyMs,
        ruleReason: 'invalid_output',
      };
    }
  } catch (err) {
    console.warn('[LLM] extractQuerySmart 추론 실패, 규칙으로 폴백:', err);
    saveRecentQueryLog({
      id: `q_${Date.now()}`,
      time: nowTime,
      query: rawText,
      source: 'rule',
      latencyMs: ruleLatency,
      ruleReason: 'error',
      statusText: currentStatus.statusText,
      workerReady: currentStatus.ready,
      workerLoading: currentStatus.loading,
      hasWorker: worker !== null,
      appStartedAt: APP_START_TIME,
      backend: currentStatus.backend,
    });
    return {
      query: ruleResult,
      source: 'rule',
      latencyMs: ruleLatency,
      ruleReason: 'error',
    };
  }
}

// 브라우저 환경에서 페이지 로드 즉시 Worker를 생성하고 캐시된 모델이 있으면 자동 로드 시작
if (typeof window !== 'undefined') {
  getLlmWorker();
}
