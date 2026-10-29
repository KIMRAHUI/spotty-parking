/**
 * 온디바이스(웹/폰) 모델 실측용 고정 10문항 벤치마크 셋.
 * eval/testset.jsonl 에서 10개 태그별로 고르게 추출되었습니다.
 */

import type { ParkingQuery } from './types'
import { requestLlmExtract, parseLlmOutput, getLlmStatus } from './llmExtractor'

export interface BenchItem {
  id: string
  query: string
  tags: string[]
  gold: Partial<ParkingQuery>
}

export const BENCHMARK_ITEMS: BenchItem[] = [
  {
    "id": "q001",
    "query": "강남역 근처 주차장 알려줘",
    "tags": [
      "basic"
    ],
    "gold": {
      "intent": "search_parking",
      "area": "강남역",
      "near_me": true
    }
  },
  {
    "id": "q014",
    "query": "강남역 근처 시간당 3천원 이하 주차장",
    "tags": [
      "fee"
    ],
    "gold": {
      "intent": "search_parking",
      "area": "강남역",
      "near_me": true,
      "max_fee_per_hour": 3000
    }
  },
  {
    "id": "q029",
    "query": "1키로 안쪽 공영주차장",
    "tags": [
      "radius"
    ],
    "gold": {
      "intent": "search_parking",
      "radius_m": 1000,
      "operator_type": "공영"
    }
  },
  {
    "id": "q041",
    "query": "코엑스 가는데 차 어디다 세우지",
    "tags": [
      "implicit"
    ],
    "gold": {
      "intent": "search_parking",
      "area": "코엑스"
    }
  },
  {
    "id": "q054",
    "query": "사설 말고 시영주차장으로 안내해줘",
    "tags": [
      "negation"
    ],
    "gold": {
      "intent": "search_parking",
      "operator_type": "공영"
    }
  },
  {
    "id": "q064",
    "query": "맛있는고깃집 가려는데 자체 주차장 있나",
    "tags": [
      "place_name"
    ],
    "gold": {
      "intent": "search_parking",
      "place_name": "맛있는고깃집"
    }
  },
  {
    "id": "q077",
    "query": "주차 위반 과태료 얼마야",
    "tags": [
      "parking_rule"
    ],
    "gold": {
      "intent": "parking_rule"
    }
  },
  {
    "id": "q091",
    "query": "첫 번째 주차장으로 길안내 해줘",
    "tags": [
      "follow_up"
    ],
    "gold": {
      "intent": "search_parking",
      "target_ref": "첫 번째"
    }
  },
  {
    "id": "q103",
    "query": "오늘 서울 날씨 어때",
    "tags": [
      "out_of_scope"
    ],
    "gold": {
      "intent": "out_of_scope"
    }
  },
  {
    "id": "q118",
    "query": "홍데 입구 주차 장 어디 있어",
    "tags": [
      "stt_noise"
    ],
    "gold": {
      "intent": "search_parking",
      "area": "홍대입구역"
    }
  }
];

/**
 * 파이썬 scoring.py 와 동일한 완전일치(Exact Match) 검사 함수.
 * gold 에 없는 필드는 기본값(null, false)으로 간주하여 pred 와 비교합니다.
 */
export function scoreBenchmarkItem(pred: ParkingQuery, rawGold: Partial<ParkingQuery>): boolean {
  const fields = [
    'intent',
    'area',
    'place_name',
    'near_me',
    'radius_m',
    'max_fee_per_hour',
    'free_only',
    'operator_type',
    'open_now',
    'open_24h',
    'has_space_now',
    'exclude_current',
    'target_ref',
  ] as const

  for (const f of fields) {
    let expected: unknown = rawGold[f]
    if (expected === undefined) {
      expected =
        f === 'near_me' ||
        f === 'free_only' ||
        f === 'open_now' ||
        f === 'open_24h' ||
        f === 'has_space_now' ||
        f === 'exclude_current'
          ? false
          : null
    }

    const actual = pred[f]

    if (f === 'place_name') {
      const expStr = typeof expected === 'string' ? expected.replace(/\s+/g, '') : expected
      const actStr = typeof actual === 'string' ? actual.replace(/\s+/g, '') : actual
      if (expStr !== actStr) return false
    } else {
      if (expected !== actual) return false
    }
  }

  return true
}

export interface BenchResultItem {
  id: string
  query: string
  tag: string
  isExact: boolean
  latencyMs: number
  pred: ParkingQuery | null
  gold: Partial<ParkingQuery>
  rawOutput?: string
}

export interface BenchmarkReport {
  backend: 'webgpu' | 'wasm'
  totalCount: number
  exactCount: number
  exactRate: number
  avgLatencyMs: number
  maxLatencyMs: number
  items: BenchResultItem[]
}

/** 10개 고정 질문을 모델로 순차 실행하여 속도와 정확도를 실측한다. */
export async function runBenchmark(
  onProgress?: (done: number, total: number) => void
): Promise<BenchmarkReport> {
  const status = getLlmStatus()
  const results: BenchResultItem[] = []
  const latencies: number[] = []

  for (let i = 0; i < BENCHMARK_ITEMS.length; i++) {
    const item = BENCHMARK_ITEMS[i]
    if (onProgress) {
      onProgress(i, BENCHMARK_ITEMS.length)
    }

    const res = await requestLlmExtract(item.query, 10000)
    const lat = res ? res.latencyMs : 0
    latencies.push(lat)

    let pred: ParkingQuery | null = null
    let isExact = false

    if (res && res.rawOutput) {
      pred = parseLlmOutput(res.rawOutput)
      if (pred) {
        isExact = scoreBenchmarkItem(pred, item.gold)
      }
    }

    results.push({
      id: item.id,
      query: item.query,
      tag: item.tags[0] || 'untagged',
      isExact,
      latencyMs: lat,
      pred,
      gold: item.gold,
      rawOutput: res ? res.rawOutput : undefined,
    })
  }

  if (onProgress) {
    onProgress(BENCHMARK_ITEMS.length, BENCHMARK_ITEMS.length)
  }

  const exactCount = results.filter((r) => r.isExact).length
  const avgLat = latencies.length > 0 ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : 0
  const maxLat = latencies.length > 0 ? Math.max(...latencies) : 0

  return {
    backend: status.backend,
    totalCount: BENCHMARK_ITEMS.length,
    exactCount,
    exactRate: Math.round((exactCount / BENCHMARK_ITEMS.length) * 1000) / 10,
    avgLatencyMs: avgLat,
    maxLatencyMs: maxLat,
    items: results,
  }
}
