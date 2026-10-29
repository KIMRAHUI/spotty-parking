/**
 * 서울특별시 주차장 조례 RAG 검색 모듈 (한글 2글자 bigram TF-IDF).
 * 파이썬 src/parking_assistant/rag/ordinance_search.py 와 100% 동일한 알고리즘 명세.
 */

export interface OrdinanceChunk {
  article_no: string
  title: string
  content: string
  char_count: number
  section: string
}

export interface OrdinanceSearchResult {
  found: boolean
  articleNo: string | null
  title: string | null
  score: number
  summary: string
  spokenSummary: string
}

const SYNONYM_MAP: Record<string, string> = {
  경차: '경형자동차',
  전기차: '전기자동차',
  수소차: '저공해자동차',
  혜택: '감면 할인',
  '다른 용도': '주차 외의 목적으로 이용 가산금',
  점유: '주차 외의 목적으로 이용 가산금',
}

const OUT_OF_SCOPE_KEYWORDS = ['불법주차', '불법주정차', '과태료', '벌금', '단속']

function expandQuery(text: string): string {
  let expanded = text
  for (const [key, val] of Object.entries(SYNONYM_MAP)) {
    if (text.includes(key)) {
      expanded = `${expanded} ${val}`
    }
  }
  return expanded
}

export function extractHangulBigrams(text: string): string[] {
  const tokens: string[] = []
  const words = text.match(/[가-힣]+/g) ?? []
  for (const word of words) {
    if (word.length === 1) {
      tokens.push(word)
    } else {
      for (let i = 0; i < word.length - 1; i++) {
        tokens.push(word.slice(i, i + 2))
      }
    }
  }
  return tokens
}

let chunksCache: OrdinanceChunk[] | null = null
let idfCache: Map<string, number> | null = null
let docVectorsCache: Array<Map<string, number>> | null = null

async function loadChunks(): Promise<OrdinanceChunk[]> {
  if (chunksCache) return chunksCache
  try {
    const base = import.meta.env.BASE_URL || './'
    const url = `${base.replace(/\/$/, '')}/data/ordinance_chunks.json`.replace('//', '/')
    const res = await fetch(url)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const chunks = (await res.json()) as OrdinanceChunk[]
    chunksCache = chunks
    buildIndex(chunks)
    return chunks
  } catch (err) {
    console.warn('[ordinance] 조례 데이터 로드 실패:', err)
    return []
  }
}

function buildIndex(chunks: OrdinanceChunk[]) {
  const nDocs = chunks.length
  if (nDocs === 0) return

  const dfMap = new Map<string, number>()
  const docTokensList: string[][] = []

  for (const c of chunks) {
    const titleText = `${c.title} ${c.title} `
    const fullText = titleText + c.content
    const tokens = extractHangulBigrams(fullText)
    docTokensList.push(tokens)

    const uniqueTokens = new Set(tokens)
    for (const t of uniqueTokens) {
      dfMap.set(t, (dfMap.get(t) ?? 0) + 1)
    }
  }

  // Smooth IDF
  const idf = new Map<string, number>()
  for (const [t, df] of dfMap.entries()) {
    idf.set(t, Math.log((nDocs + 1) / (df + 1)) + 1.0)
  }
  idfCache = idf

  // Damped Norm 벡터 (pow 0.3)
  const docVectors: Array<Map<string, number>> = []
  for (const tokens of docTokensList) {
    const tf = new Map<string, number>()
    for (const t of tokens) {
      tf.set(t, (tf.get(t) ?? 0) + 1)
    }

    const vec = new Map<string, number>()
    let normSq = 0
    for (const [t, cnt] of tf.entries()) {
      const w = (1.0 + Math.log(cnt)) * (idf.get(t) ?? 0)
      vec.set(t, w)
      normSq += w * w
    }

    const norm = Math.pow(normSq, 0.3) || 1.0
    const normalized = new Map<string, number>()
    for (const [t, w] of vec.entries()) {
      normalized.set(t, w / norm)
    }
    docVectors.push(normalized)
  }
  docVectorsCache = docVectors
}

function extractCoreSentence(content: string, queryTokens: string[]): string {
  // 번호 목록(1., 2. 등) 및 문장 단위로 분할
  const rawSegments = content
    .split(/(?=\d+\.\s|①|②|③|④|⑤|⑥|⑦|⑧|⑨|⑩|\n)/)
    .map((s) => s.trim())
    .filter((s) => s.length > 5)

  let bestSegment = ''
  let bestOverlap = -1

  for (const seg of rawSegments) {
    const segTokens = new Set(extractHangulBigrams(seg))
    let overlap = 0
    for (const qt of queryTokens) {
      if (segTokens.has(qt)) overlap++
    }
    if (overlap > bestOverlap) {
      bestOverlap = overlap
      bestSegment = seg
    }
  }

  if (!bestSegment) {
    bestSegment = rawSegments[0] || content.slice(0, 100)
  }

  // 조례 법 조문 앞부분(법률명 인용 등) 정리
  let cleaned = bestSegment
    .replace(/^\d+\.\s*/, '')
    .replace(/^[①-⑩]\s*/, '')
    .replace(/<개정[^>]*>/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/「[^」]*」\s*(?:제\d+조(?:제\d+항)?(?:제\d+호)?(?:\s*및\s*같은\s*법\s*[^에]*)?에\s*따른\s*)?/g, '')
    .replace(/다만,.*$/, '') // 단서 조항 제외
    .trim()

  if (!cleaned.endsWith('.')) {
    cleaned += '.'
  }

  return cleaned
}

/**
 * 조례 요약문을 음성(TTS)으로 읽기 편한 구어체로 변환한다.
 * - "100분의 50" -> "50%"
 * - "100분의 80" -> "80%"
 * - 핵심 1문장만 짧게 구성.
 */
export function formatSpokenOrdinance(text: string): string {
  if (!text) return ''

  // 1. "100분의 N" -> "N%" 변환 (100분의 50 -> 50%, 100분의 80 -> 80% 등)
  let spoken = text.replace(/100분의\s*(\d+)/g, '$1%')

  // % 뒤의 어색한 목적격 조사 보정 ("50%을" -> "50%를")
  spoken = spoken.replace(/(\d+%)을/g, '$1를').replace(/(\d+%)은/g, '$1는')

  // 한글 수사 대응
  spoken = spoken
    .replace(/100분의\s*오십/g, '50%')
    .replace(/100분의\s*팔십/g, '80%')
    .replace(/100분의\s*이십/g, '20%')
    .replace(/100분의\s*삼십/g, '30%')
    .replace(/100분의\s*백/g, '100%')

  // 2. 조례 번호 괄호 제목 읽기 간소화: "제7조(주차요금의 감면 등)에 따르면" -> "제7조에 따르면"
  spoken = spoken.replace(/(서울시 주차장 조례 제\d+조(?:\s*의\s*\d+)?)\([^)]+\)에 따르면/g, '$1에 따르면')

  // 3. 첫 핵심 1문장만 추출
  const sentences = spoken.split(/(?<=[.!?])\s+/)
  if (sentences.length > 1) {
    spoken = sentences[0]
  }

  return spoken.trim()
}

export async function searchOrdinance(query: string): Promise<OrdinanceSearchResult> {
  const notFoundMsg = '서울시 주차장 조례에서는 찾지 못했어요.'

  // 1. 조례 범위 외 질의 즉시 필터링
  if (OUT_OF_SCOPE_KEYWORDS.some((kw) => query.includes(kw))) {
    return {
      found: false,
      articleNo: null,
      title: null,
      score: 0,
      summary: notFoundMsg,
      spokenSummary: notFoundMsg,
    }
  }

  const chunks = await loadChunks()
  if (!chunks.length || !idfCache || !docVectorsCache) {
    return {
      found: false,
      articleNo: null,
      title: null,
      score: 0,
      summary: notFoundMsg,
      spokenSummary: notFoundMsg,
    }
  }

  const expanded = expandQuery(query)
  const qTokens = extractHangulBigrams(expanded)
  if (!qTokens.length) {
    return {
      found: false,
      articleNo: null,
      title: null,
      score: 0,
      summary: notFoundMsg,
      spokenSummary: notFoundMsg,
    }
  }

  const qTf = new Map<string, number>()
  for (const t of qTokens) {
    qTf.set(t, (qTf.get(t) ?? 0) + 1)
  }

  const qVec = new Map<string, number>()
  let normSq = 0
  for (const [t, cnt] of qTf.entries()) {
    const idfVal = idfCache.get(t)
    if (idfVal !== undefined) {
      const w = (1.0 + Math.log(cnt)) * idfVal
      qVec.set(t, w)
      normSq += w * w
    }
  }

  const norm = Math.sqrt(normSq)
  if (norm <= 0) {
    return {
      found: false,
      articleNo: null,
      title: null,
      score: 0,
      summary: notFoundMsg,
      spokenSummary: notFoundMsg,
    }
  }

  const normalizedQ = new Map<string, number>()
  for (const [t, w] of qVec.entries()) {
    normalizedQ.set(t, w / norm)
  }

  // 코사인 유사도
  let bestScore = -1
  let bestIdx = -1

  for (let i = 0; i < docVectorsCache.length; i++) {
    const dVec = docVectorsCache[i]
    let dot = 0
    for (const [t, qw] of normalizedQ.entries()) {
      const dw = dVec.get(t)
      if (dw !== undefined) {
        dot += qw * dw
      }
    }
    if (dot > bestScore) {
      bestScore = dot
      bestIdx = i
    }
  }

  const THRESHOLD = 0.5
  if (bestScore < THRESHOLD || bestIdx < 0) {
    return {
      found: false,
      articleNo: null,
      title: null,
      score: bestScore,
      summary: notFoundMsg,
      spokenSummary: notFoundMsg,
    }
  }

  const matchedChunk = chunks[bestIdx]
  const coreSentence = extractCoreSentence(matchedChunk.content, qTokens)
  const summary = `서울시 주차장 조례 ${matchedChunk.article_no}(${matchedChunk.title})에 따르면 ${coreSentence}`
  const spokenSummary = formatSpokenOrdinance(summary)

  return {
    found: true,
    articleNo: matchedChunk.article_no,
    title: matchedChunk.title,
    score: bestScore,
    summary,
    spokenSummary,
  }
}
