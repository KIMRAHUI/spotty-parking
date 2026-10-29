// 음성 인식 결과 후처리: 자주 틀리는 말을 문맥으로 바로잡는다.
// 한글 숫자("삼천 원", "천오백원", "만원")를 아라비아 숫자로 바꾸고,
// "30분에 1000원", "10분에 500원" 등 분 단위 요금을 시간당 요금으로 환산한다.
// python의 src/parking_assistant/korean_numbers.py와 100% 동일한 규칙을 공유한다.

const DIGIT_MAP: Record<string, number> = {
  일: 1,
  이: 2,
  삼: 3,
  사: 4,
  오: 5,
  육: 6,
  칠: 7,
  팔: 8,
  구: 9,
}

const MINUTE_MAP: Record<string, number> = {
  십: 10,
  이십: 20,
  삼십: 30,
  사십: 40,
  오십: 50,
}

export function parseKoreanAmount(korStr: string): number | null {
  let s = korStr.replace(/\s+/g, '').trim()
  if (!s) return null
  if (/^\d+$/.test(s)) return parseInt(s, 10)

  let total = 0

  if (s.includes('만')) {
    const [manPart, rest] = s.split('만')
    let manVal = 1
    if (manPart) {
      if (/^\d+$/.test(manPart)) {
        manVal = parseInt(manPart, 10)
      } else if (DIGIT_MAP[manPart]) {
        manVal = DIGIT_MAP[manPart]
      }
    }
    total += manVal * 10000
    s = rest
  }

  if (!s) return total

  if (s.includes('천')) {
    const [chunPart, rest] = s.split('천')
    let chunVal = 1
    if (chunPart) {
      if (/^\d+$/.test(chunPart)) {
        chunVal = parseInt(chunPart, 10)
      } else if (DIGIT_MAP[chunPart]) {
        chunVal = DIGIT_MAP[chunPart]
      }
    }
    total += chunVal * 1000
    s = rest
  }

  if (!s) return total

  if (s.includes('백')) {
    const [baekPart, rest] = s.split('백')
    let baekVal = 1
    if (baekPart) {
      if (/^\d+$/.test(baekPart)) {
        baekVal = parseInt(baekPart, 10)
      } else if (DIGIT_MAP[baekPart]) {
        baekVal = DIGIT_MAP[baekPart]
      }
    }
    total += baekVal * 100
    s = rest
  }

  if (!s) return total

  if (s.includes('십')) {
    const [shipPart, rest] = s.split('십')
    let shipVal = 1
    if (shipPart) {
      if (/^\d+$/.test(shipPart)) {
        shipVal = parseInt(shipPart, 10)
      } else if (DIGIT_MAP[shipPart]) {
        shipVal = DIGIT_MAP[shipPart]
      }
    }
    total += shipVal * 10
    s = rest
  }

  if (!s) return total

  if (DIGIT_MAP[s]) {
    total += DIGIT_MAP[s]
  } else if (/^\d+$/.test(s)) {
    total += parseInt(s, 10)
  }

  return total > 0 ? total : null
}

export function normalizeKoreanNumbers(text: string): string {
  let res = text.replace(/(\d+)\s+원/g, '$1원')
  res = res.replace(/(\d+)\s*만\s*원/g, (_, n) => `${parseInt(n, 10) * 10000}원`)
  res = res.replace(/(\d+)\s*천\s*원/g, (_, n) => `${parseInt(n, 10) * 1000}원`)

  res = res.replace(/([일이삼사오육칠팔구십백천만]+)\s*원/g, (match, kor) => {
    const amt = parseKoreanAmount(kor)
    return amt !== null ? `${amt}원` : match
  })

  return res
}

export function normalizeMinuteAndHourlyRates(text: string): string {
  let res = text.replace(/(?:한\s*시간|1\s*시간)\s*에\s*(\d+)원/g, '시간당 $1원')

  res = res.replace(/(십|이십|삼십|사십|오십)\s*분\s*에\s*(\d+)원/g, (match, korMin, fee) => {
    const mins = MINUTE_MAP[korMin] || 0
    return mins > 0 ? `${mins}분에 ${fee}원` : match
  })

  res = res.replace(/(\d+)\s*분\s*에\s*(\d+)원/g, (match, minStr, feeStr) => {
    const mins = parseInt(minStr, 10)
    const fee = parseInt(feeStr, 10)
    if (mins > 0 && 60 % mins === 0) {
      const hourly = Math.floor(60 / mins) * fee
      return `시간당 ${hourly}원`
    }
    if (mins > 0) {
      const hourly = Math.round((60.0 / mins) * fee)
      return `시간당 ${hourly}원`
    }
    return match
  })

  return res
}

export function normalizeTranscript(text: string): string {
  let res = text.replace(/(\d)\s+(원|분)/g, '$1$2')
  res = res.replace(/(\d+원)\s*(?:이야|이아|이하야|이하)(?=[\s?!.,]|$)/g, '$1 이하')

  res = normalizeKoreanNumbers(res)
  res = res.replace(/(\d+원)\s*(?:이야|이아|이하야)(?=[\s?!.,]|$)/g, '$1 이하')
  res = normalizeMinuteAndHourlyRates(res)

  return res
}
