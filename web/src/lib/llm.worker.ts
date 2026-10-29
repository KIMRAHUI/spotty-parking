/**
 * Gemma-3-270m-it LoRA v2 ONNX Web Worker.
 *
 * 메인 스레드(화면, 털공 Three.js 렌더링)의 블로킹을 방지하기 위해
 * 모델 다운로드, 컴파일 및 추론을 전담하는 백그라운드 워커입니다.
 */

import { pipeline, env, type TextGenerationPipeline } from '@huggingface/transformers';
import { SYSTEM_PROMPT } from './prompt';
import type { BackendPref } from './store';

// 브라우저 및 원격 저장소 환경 설정
env.allowLocalModels = false;

const MODEL_ID = 'kimrahui/parking-gemma-270m-v2-ko-onnx';
const OLD_MODEL_REPO = 'kimrahui/parking-gemma-270m-v2-onnx';

let generator: TextGenerationPipeline | null = null;
let currentBackend: 'webgpu' | 'wasm' = 'wasm';
let currentBackendPref: BackendPref = 'auto';
let isLoading = false;
let isReady = false;
let lastSelfCheckInfo: string | undefined = undefined;

/** 구 모델(570MB) 캐시가 남아있으면 삭제하여 저장 공간 확보 */
async function cleanOldModelCache(): Promise<void> {
  if (typeof caches === 'undefined') return;
  try {
    const keys = await caches.keys();
    for (const key of keys) {
      const cache = await caches.open(key);
      const requests = await cache.keys();
      for (const req of requests) {
        if (req.url.includes(OLD_MODEL_REPO)) {
          await cache.delete(req);
        }
      }
    }
  } catch (e) {
    console.warn('[llm.worker] 구 모델 캐시 정리 오류:', e);
  }
}

/** 메모리 누수 및 두 벌 동시 적재 방지를 위해 기존 generator 인스턴스를 안전하게 해제 */
async function disposeGenerator(): Promise<void> {
  if (generator) {
    try {
      const g = generator as unknown as {
        dispose?: () => Promise<void> | void;
        model?: { dispose?: () => Promise<void> | void };
        tokenizer?: { dispose?: () => Promise<void> | void };
      };
      if (typeof g.dispose === 'function') {
        await g.dispose();
      } else if (g.model && typeof g.model.dispose === 'function') {
        await g.model.dispose();
      }
    } catch (e) {
      console.warn('[llm.worker] generator dispose 실패 (무시):', e);
    }
    generator = null;
  }
}

// WebGPU 지원 여부 감지
async function detectDevice(): Promise<'webgpu' | 'wasm'> {
  if (typeof navigator !== 'undefined' && 'gpu' in navigator) {
    try {
      const gpu = (navigator as unknown as { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
      if (gpu && typeof gpu.requestAdapter === 'function') {
        const adapter = await gpu.requestAdapter();
        if (adapter) {
          return 'webgpu';
        }
      }
    } catch {
      // WebGPU 어댑터 요청 실패 시 wasm 폴백
    }
  }
  return 'wasm';
}

/** 세부 단계(Stage)를 메인 스레드로 통보 */
function postStage(stage: string, detail?: string) {
  self.postMessage({
    type: 'stage',
    stage,
    detail,
    backend: currentBackend,
  });
}

function postStatus(error?: string) {
  self.postMessage({
    type: 'status',
    ready: isReady,
    loading: isLoading,
    backend: currentBackend,
    backendPref: currentBackendPref,
    selfCheckInfo: lastSelfCheckInfo,
    error,
  });
}

interface SelfCheckResult {
  success: boolean;
  rawOutput: string;
  latencyMs: number;
  errorReason?: string;
}

/** 실제 extract와 동일한 질문-생성 파이프라인으로 자가 검증 */
async function runSelfCheck(gen: TextGenerationPipeline): Promise<SelfCheckResult> {
  const start = performance.now();
  const testQuery = '강남역 근처 주차장 찾아줘';
  const prompt = `${SYSTEM_PROMPT}\n\n질문: ${testQuery}`;

  let promptInput = prompt;
  if (gen.tokenizer && typeof gen.tokenizer.apply_chat_template === 'function') {
    try {
      const templated = gen.tokenizer.apply_chat_template(
        [{ role: 'user', content: prompt }],
        { tokenize: false, add_generation_prompt: true }
      );
      if (typeof templated === 'string') {
        promptInput = templated.replace(/^<bos>/, '');
      }
    } catch (tmplErr) {
      console.warn('[llm.worker] selfcheck apply_chat_template fallback:', tmplErr);
    }
  }

  try {
    const output = await gen(promptInput, {
      max_new_tokens: 64,
      do_sample: false,
      return_full_text: false,
    });
    const latencyMs = Math.round(performance.now() - start);

    let rawOutput = '';
    if (Array.isArray(output) && output.length > 0) {
      const first = output[0];
      if (typeof first === 'object' && first !== null) {
        if ('generated_text' in first) {
          const g = first.generated_text;
          if (Array.isArray(g)) {
            const lastMsg = g[g.length - 1];
            rawOutput = typeof lastMsg === 'object' && lastMsg !== null && 'content' in lastMsg
              ? String(lastMsg.content)
              : JSON.stringify(lastMsg);
          } else {
            rawOutput = String(g);
          }
        } else {
          rawOutput = JSON.stringify(first);
        }
      }
    }

    if (!rawOutput) {
      return { success: false, rawOutput: '', latencyMs, errorReason: '출력이 비어 있음' };
    }
    if (rawOutput.includes('NaN')) {
      return { success: false, rawOutput, latencyMs, errorReason: '출력에 NaN 포함' };
    }

    const match = rawOutput.match(/\{[\s\S]*\}/);
    if (!match) {
      return { success: false, rawOutput, latencyMs, errorReason: 'JSON 블록 미발견' };
    }

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(match[0]);
    } catch (jsonErr) {
      return { success: false, rawOutput, latencyMs, errorReason: `JSON 파싱 실패: ${String(jsonErr)}` };
    }

    if (parsed.intent !== 'search_parking') {
      return {
        success: false,
        rawOutput,
        latencyMs,
        errorReason: `intent 불일치 (기대: search_parking, 실제: ${String(parsed.intent)})`,
      };
    }

    return { success: true, rawOutput, latencyMs };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - start);
    const msg = err instanceof Error ? err.message : String(err);
    return { success: false, rawOutput: '', latencyMs, errorReason: `추론 예외: ${msg}` };
  }
}

/** 모델 로드 함수 */
async function loadModel(backendPref: BackendPref = 'auto') {
  if (isReady && generator) {
    postStatus();
    return;
  }
  if (isLoading) {
    return;
  }

  isLoading = true;
  currentBackendPref = backendPref;
  postStatus();

  try {
    postStage('download_start', `backendPref: ${backendPref}`);

    // 이전 대용량 모델(570MB) 캐시가 있으면 먼저 삭제하여 디스크 및 메모리 공간 확보
    await cleanOldModelCache();

    // 혹시 남아있을지 모르는 기존 인스턴스 정리
    await disposeGenerator();

    const detected = await detectDevice();
    let targetBackend: 'webgpu' | 'wasm' = 'wasm';
    if (backendPref === 'webgpu') {
      targetBackend = 'webgpu';
    } else if (backendPref === 'wasm') {
      targetBackend = 'wasm';
    } else {
      // auto = CPU(WASM) 바로 사용.
      // WebGPU 는 테스트한 데스크톱·아이폰 모두 fp16 출력이 비어 실패했고,
      // 실패 후 WASM 으로 다시 올리면 아이폰 사파리에서 메모리 두 벌로 페이지가 꺼진다 (WORKLOG 10/28).
      // WebGPU 는 설정에서 직접 골랐을 때만 시도한다.
      void detected
      targetBackend = 'wasm';
    }
    currentBackend = targetBackend;

    const fileProgress: Record<string, number> = {};
    const createPipeline = pipeline as unknown as (...args: unknown[]) => Promise<TextGenerationPipeline>;

    const createWithBackend = async (backend: 'webgpu' | 'wasm'): Promise<TextGenerationPipeline> => {
      postStage(`session_create_start(${backend})`);
      const p = await createPipeline('text-generation', MODEL_ID, {
        dtype: 'fp16',
        device: backend,
        progress_callback: (data: { status?: string; file?: string; progress?: number }) => {
          if (data.status === 'progress' && data.file && typeof data.progress === 'number') {
            fileProgress[data.file] = data.progress;
            const values = Object.values(fileProgress);
            const avgProgress = Math.round(values.reduce((a, b) => a + b, 0) / Math.max(values.length, 1));
            self.postMessage({
              type: 'progress',
              progress: avgProgress,
              file: data.file,
              statusText: `${data.file} 다운로드 중 (${Math.round(data.progress)}%)`,
            });
          } else if (data.status === 'done') {
            if (data.file) fileProgress[data.file] = 100;
          }
        },
      });
      postStage(`session_create_done(${backend})`);
      return p;
    };

    // 1차 생성 시도
    let activeBackend = targetBackend;
    try {
      generator = await createWithBackend(activeBackend);
    } catch (createErr) {
      const errMsg = createErr instanceof Error ? createErr.message : String(createErr);
      if (backendPref === 'auto' && activeBackend === 'webgpu') {
        console.warn('[llm.worker] WebGPU 세션 생성 실패, WASM으로 폴백:', errMsg);
        await disposeGenerator();
        postStage('fallback_start', `WebGPU 생성 실패: ${errMsg}`);
        activeBackend = 'wasm';
        currentBackend = 'wasm';
        generator = await createWithBackend('wasm');
      } else {
        throw createErr;
      }
    }

    // 자가 검증 수행
    postStage(`selfcheck_start(${activeBackend})`);
    let check = await runSelfCheck(generator);

    if (check.success) {
      lastSelfCheckInfo = `통과 (${check.latencyMs}ms): ${check.rawOutput.replace(/\s+/g, ' ').slice(0, 80)}`;
      postStage(`selfcheck_done(${activeBackend})`, `통과 (${check.latencyMs}ms)`);
    } else {
      lastSelfCheckInfo = `실패 (${check.latencyMs}ms): ${check.errorReason}`;
      postStage(`selfcheck_done(${activeBackend})`, `실패: ${check.errorReason} (${check.latencyMs}ms)`);

      // 만약 WebGPU 였고 자동 모드(auto)였다면 WASM 으로 폴백
      if (backendPref === 'auto' && activeBackend === 'webgpu') {
        console.warn(`[llm.worker] WebGPU 자가 검증 실패 (${check.errorReason}), 메모리 해제 후 WASM 으로 전환합니다.`);
        // [중요] 두 벌 방지: 이전 WebGPU generator를 반드시 dispose
        await disposeGenerator();

        postStage('fallback_start', `사유: ${check.errorReason}`);
        activeBackend = 'wasm';
        currentBackend = 'wasm';

        self.postMessage({
          type: 'progress',
          progress: 80,
          statusText: 'WebGPU 검증 실패, CPU(WASM)로 전환하여 로드 중...',
        });

        generator = await createWithBackend('wasm');

        postStage(`selfcheck_start(wasm)`);
        check = await runSelfCheck(generator);
        if (check.success) {
          lastSelfCheckInfo = `통과 (WASM 폴백, ${check.latencyMs}ms): ${check.rawOutput.replace(/\s+/g, ' ').slice(0, 80)}`;
          postStage(`selfcheck_done(wasm)`, `통과 (${check.latencyMs}ms)`);
        } else {
          lastSelfCheckInfo = `실패 (WASM 폴백, ${check.latencyMs}ms): ${check.errorReason}`;
          postStage(`selfcheck_done(wasm)`, `실패: ${check.errorReason} (${check.latencyMs}ms)`);
          throw new Error(`WASM 자가 검증 실패: ${check.errorReason}`);
        }
      } else {
        throw new Error(`${activeBackend} 자가 검증 실패: ${check.errorReason}`);
      }
    }

    currentBackend = activeBackend;
    isReady = true;
    isLoading = false;
    postStage(`ready(${currentBackend})`);
    self.postMessage({ type: 'progress', progress: 100, statusText: '준비 완료' });
    postStatus();
  } catch (err: unknown) {
    await disposeGenerator();
    isLoading = false;
    isReady = false;
    const msg = err instanceof Error ? err.message : String(err);
    postStage(`error`, msg);
    postStatus(msg);
  }
}

// 텍스트 조건 추출 추론 함수
async function extract(id: string, text: string) {
  if (!generator || !isReady) {
    self.postMessage({
      type: 'extract_error',
      id,
      error: '모델이 아직 준비되지 않았습니다.',
      latencyMs: 0,
    });
    return;
  }

  const startTime = performance.now();
  try {
    const messages = [
      {
        role: 'user',
        content: `${SYSTEM_PROMPT}\n\n질문: ${text}`,
      },
    ];

    // Gemma-3 대화형 템플릿 탐욕적 생성
    let promptInput = `${SYSTEM_PROMPT}\n\n질문: ${text}`;
    if (generator.tokenizer && typeof generator.tokenizer.apply_chat_template === 'function') {
      try {
        const templated = generator.tokenizer.apply_chat_template(messages, {
          tokenize: false,
          add_generation_prompt: true,
        });
        if (templated && typeof templated === 'string') {
          // 선두 <bos> 중복 방지
          promptInput = templated.replace(/^<bos>/, '');
        }
      } catch (tmplErr) {
        console.warn('[llm.worker] apply_chat_template fallback:', tmplErr);
      }
    }

    const output = await generator(promptInput, {
      max_new_tokens: 64,
      do_sample: false,
      return_full_text: false,
    });

    const latencyMs = Math.round(performance.now() - startTime);

    let rawOutput = '';
    if (Array.isArray(output) && output.length > 0) {
      const first = output[0];
      if (typeof first === 'object' && first !== null) {
        if ('generated_text' in first) {
          const gen = first.generated_text;
          if (Array.isArray(gen)) {
            const lastMsg = gen[gen.length - 1];
            rawOutput = typeof lastMsg === 'object' && lastMsg !== null && 'content' in lastMsg
              ? String(lastMsg.content)
              : JSON.stringify(lastMsg);
          } else {
            rawOutput = String(gen);
          }
        } else {
          rawOutput = JSON.stringify(first);
        }
      }
    }

    self.postMessage({
      type: 'extract_result',
      id,
      rawOutput,
      latencyMs,
    });
  } catch (err: unknown) {
    const latencyMs = Math.round(performance.now() - startTime);
    const errorMsg = err instanceof Error ? err.message : String(err);
    self.postMessage({
      type: 'extract_error',
      id,
      error: errorMsg,
      latencyMs,
    });
  }
}

// 메시지 수신 핸들러
self.addEventListener('message', async (event: MessageEvent) => {
  const { data } = event;
  if (!data || typeof data !== 'object') return;

  switch (data.type) {
    case 'check_status':
      postStatus();
      break;
    case 'clean_cache':
      await cleanOldModelCache();
      break;
    case 'dispose':
      await disposeGenerator();
      isReady = false;
      isLoading = false;
      postStatus();
      break;
    case 'load': {
      const pref = (data.backendPref === 'webgpu' || data.backendPref === 'wasm' || data.backendPref === 'auto')
        ? data.backendPref
        : 'auto';
      await loadModel(pref);
      break;
    }
    case 'extract':
      if (typeof data.id === 'string' && typeof data.text === 'string') {
        await extract(data.id, data.text);
      }
      break;
    default:
      break;
  }
});
