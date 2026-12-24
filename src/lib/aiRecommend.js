/**
 * AI 추천 도료 + 필터링, 웨더링 가이드
 *
 * 방식: 웹 검색 없이 Gemini Flash-Lite의 지식만으로 추천 (Tavily 크레딧 소모 없음).
 * 사용자는 "모차량명 + 타입"만 입력하고, 아래 기본 조건이 항상 붙는다.
 * 주의: 근거 검색이 없으므로 도료 번호가 틀릴 수 있다. 화면에 "AI 추천, 번호 확인 필요"를 표시한다.
 */
import { extractJson, lookupReady } from './kitLookup';
import { normalizeCodeForManufacturer, codeEquals } from './normalize';
import { addItem } from './useCollection';

/** 사용자가 지정한 검색 기본 옵션 (프롬프트에 항상 포함) */
export const AI_DEFAULT_CONDITION =
  '실제 고증에 맞는 아크릴 도료를 AK, mig, vallejo 기준으로 추천. 유사색이 없는 경우는 존재하는 메이커의 색상으로만 추천한다.';

/** 앱의 제조사명 (도료 목록에 쓰는 이름) */
export const AI_BRANDS = [
  { key: 'ak', manufacturer: 'AK', label: 'AK' },
  { key: 'mig', manufacturer: 'MIG', label: 'MIG' },
  { key: 'vallejo', manufacturer: 'Vallejo', label: 'Vallejo' },
];

/** AI가 돌려준 코드를 앱의 표기 규칙에 맞춤 */
export function cleanAiCode(manufacturer, raw) {
  if (!raw) return '';
  let code = String(raw).trim();
  if (manufacturer === 'MIG') {
    code = code.replace(/^A\.\s*/i, ''); // A.MIG-0050 → MIG-0050
    const atom = code.match(/^ATOM[-\s]?(\d+)$/i); // ATOM-20123 → ATOM20123 (기존 데이터 표기)
    if (atom) return `ATOM${atom[1]}`;
  }
  if (manufacturer === 'AK') {
    const m = code.match(/^AK[-\s]?(\d+)$/i); // AK-11001, AK 11001 → AK11001
    if (m) return `AK${m[1]}`;
  }
  if (manufacturer === 'Vallejo') {
    code = code.replace(/^(?:vallejo\s*)/i, '');
  }
  return normalizeCodeForManufacturer(manufacturer, code) || code;
}

function buildPrompt(userPrompt, kit) {
  const kitLine = [kit?.name, kit?.scale, kit?.productType, kit?.country].filter(Boolean).join(', ');
  return `너는 프라모델 도색 고증 전문가다. 아래 대상의 도색에 쓸 도료를 추천하고, 필터링 가이드와 웨더링 가이드를 작성해.

[대상] ${userPrompt}
[킷 정보] ${kitLine || '없음'}

[기본 조건] ${AI_DEFAULT_CONDITION}

[세부 규칙]
- AK는 AK Interactive 3세대 아크릴(AK11xxx 계열), MIG는 AMMO by Mig 아크릴(A.MIG-xxxx) 또는 ATOM 라인, Vallejo는 Model Color(70.xxx) 또는 Model Air(71.xxx) 위주로 고른다.
- 실제로 존재하는 제품 번호만 쓴다. 번호가 확실하지 않거나 그 메이커에 맞는 색이 없으면 해당 메이커 값은 null로 둔다. 번호를 지어내지 않는다.
- 색상은 역할별로 나눈다. 예: 기본색, 위장색, 하부, 궤도, 고무, 금속, 공구, 나무, 내부, 피규어 등 대상에 필요한 것만.
- 각 색상에 실제 고증 색 이름(예: Dunkelgelb RAL 7028, Olive Drab FS 34087)을 적는다.
- 필터링 가이드와 웨더링 가이드는 한국어로, 순서가 있는 단계(1. 2. 3.)로 쓰고, 제품은 AK, MIG, Vallejo 제품 위주로 제품명과 번호를 함께 적는다. 대상의 운용 환경(계절, 지역, 전장)을 반영한다.
- 확실하지 않은 내용은 caution에 적는다.

반드시 아래 형식의 JSON 객체 하나만 출력해.
{
  "subject": "대상 이름과 도색 타입 한 줄 요약",
  "colors": [
    {
      "role": "기본색",
      "realColor": "고증 색 이름",
      "usage": "칠할 부위",
      "ak": {"code": "AK11xxx", "name": "제품명"} 또는 null,
      "mig": {"code": "A.MIG-xxxx", "name": "제품명"} 또는 null,
      "vallejo": {"code": "70.xxx", "name": "제품명"} 또는 null
    }
  ],
  "filterGuide": "필터링 가이드 본문 (줄바꿈 포함)",
  "weatheringGuide": "웨더링 가이드 본문 (줄바꿈 포함)",
  "caution": "확실하지 않은 부분 또는 빈 문자열"
}`;
}

/**
 * AI에게 추천을 받아 화면/저장용 구조로 정리
 * 반환: { prompt, subject, colors:[{role, realColor, usage, items:{ak,mig,vallejo}}], filterGuide, weatheringGuide, caution }
 */
export async function requestAiRecommendation(userPrompt, kit) {
  if (!lookupReady()) throw new Error('중계 서버 주소가 설정되지 않아 AI 추천을 쓸 수 없습니다.');
  if (!userPrompt?.trim()) throw new Error('모차량명과 타입을 먼저 입력해주세요. 예: 타이거 I 후기형 쿠르스크 3색 위장');
  const raw = await extractJson(buildPrompt(userPrompt.trim(), kit), { temperature: 0.3 });
  const colors = (Array.isArray(raw.colors) ? raw.colors : [])
    .map((c) => {
      const items = {};
      for (const b of AI_BRANDS) {
        const v = c?.[b.key];
        const code = v && v.code ? cleanAiCode(b.manufacturer, v.code) : '';
        items[b.key] = code ? { code, name: String(v.name || '').trim() } : null;
      }
      return {
        role: String(c?.role || '').trim() || '색상',
        realColor: String(c?.realColor || '').trim(),
        usage: String(c?.usage || '').trim(),
        items,
      };
    })
    .filter((c) => AI_BRANDS.some((b) => c.items[b.key]));
  if (colors.length === 0) throw new Error('추천 결과에 도료가 없습니다. 차량명이나 타입을 조금 더 구체적으로 적어 다시 시도해주세요.');
  return {
    prompt: userPrompt.trim(),
    subject: String(raw.subject || '').trim(),
    colors,
    filterGuide: String(raw.filterGuide || '').trim(),
    weatheringGuide: String(raw.weatheringGuide || '').trim(),
    caution: String(raw.caution || '').trim(),
  };
}

/** 도료 목록에서 같은 제조사 + 코드 찾기 (공백, 대소문자 무시) */
export function findPaint(paints, manufacturer, code) {
  return paints.find((p) => p.manufacturer === manufacturer && codeEquals(p.code, code)) || null;
}

/**
 * 추천 도료 중 도료 목록에 없는 것을 "미보유"로 자동 추가하고, 각 항목에 paintId를 붙여 돌려줌
 * 반환: { colors(paintId 포함), added(추가한 개수) }
 */
export async function attachPaintsToRecommendation(colors, paints) {
  const known = [...paints];
  let added = 0;
  const out = [];
  for (const c of colors) {
    const items = {};
    for (const b of AI_BRANDS) {
      const it = c.items[b.key];
      if (!it) {
        items[b.key] = null;
        continue;
      }
      let p = findPaint(known, b.manufacturer, it.code);
      if (!p) {
        const data = {
          manufacturer: b.manufacturer,
          paintType: '아크릴',
          code: it.code,
          name: it.name || c.realColor || '',
          note: 'AI 추천으로 자동 추가 (번호 확인 필요)',
          owned: false,
          similarLinks: [],
          aiAdded: true,
        };
        const ref = await addItem('paints', data);
        p = { id: ref.id, ...data };
        known.push(p);
        added++;
      }
      items[b.key] = { ...it, paintId: p.id };
    }
    out.push({ ...c, items });
  }
  return { colors: out, added };
}
