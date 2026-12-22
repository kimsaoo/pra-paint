/**
 * Next Build 중계 서버 (Cloudflare Worker, 무료 요금제)
 *
 * 목적: Gemini, Tavily API 키를 브라우저 코드에서 빼고 이 서버에만 둔다.
 *       앱은 키 없이 이 서버를 호출하고, 이 서버가 키를 붙여 대신 호출한다.
 *
 * 보안
 * - 요청마다 Firebase 로그인 토큰(ID 토큰)을 검증하고, 등록된 본인 계정(OWNER_UIDS)만 통과
 *   → 서버 주소가 알려져도 남은 호출할 수 없음
 * - 허용한 사이트(ALLOWED_ORIGINS)에서 온 브라우저 요청만 CORS 허용
 * - 허용한 Gemini 모델, Tavily 기본 검색만 중계 (비싼 옵션 차단)
 *
 * 경로
 *   POST /gemini/<모델명>   → Gemini generateContent
 *   POST /tavily            → Tavily search (basic)
 *   GET  /health            → 상태 확인 (인증 불필요, 키 값은 내보내지 않음)
 *
 * 설정 (wrangler.toml [vars])
 *   FIREBASE_PROJECT_ID, OWNER_UIDS(쉼표 구분), ALLOWED_ORIGINS(쉼표 구분)
 * 비밀 값 (npx wrangler secret put ...)
 *   GEMINI_API_KEY, TAVILY_API_KEY
 */

const ALLOWED_MODELS = new Set(['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.5-flash']);
const MAX_BODY_BYTES = 8 * 1024 * 1024; // 이미지 인식(사진 1장) 여유 포함
const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

let jwksCache = { keys: null, expires: 0 };

const list = (s) =>
  String(s || '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

function b64urlToBytes(s) {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
const b64urlToJson = (s) => JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));

async function getJwks(fetchImpl) {
  if (jwksCache.keys && Date.now() < jwksCache.expires) return jwksCache.keys;
  const res = await fetchImpl(JWKS_URL);
  if (!res.ok) throw new Error(`jwks ${res.status}`);
  const { keys } = await res.json();
  const m = /max-age=(\d+)/.exec(res.headers.get('cache-control') || '');
  jwksCache = { keys, expires: Date.now() + (m ? Number(m[1]) : 3600) * 1000 };
  return keys;
}

/** Firebase ID 토큰 검증. 성공 시 payload, 실패 시 오류 사유 문자열을 throw */
export async function verifyFirebaseToken(token, env, fetchImpl = fetch) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw 'malformed';
  const [h, p, sig] = parts;
  const header = b64urlToJson(h);
  const payload = b64urlToJson(p);
  if (header.alg !== 'RS256') throw 'alg';
  const jwk = (await getJwks(fetchImpl)).find((k) => k.kid === header.kid);
  if (!jwk) throw 'kid';
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(sig), new TextEncoder().encode(`${h}.${p}`));
  if (!ok) throw 'signature';
  const now = Math.floor(Date.now() / 1000);
  const pid = env.FIREBASE_PROJECT_ID;
  if (payload.aud !== pid || payload.iss !== `https://securetoken.google.com/${pid}`) throw 'audience';
  if (!(payload.exp > now) || payload.iat > now + 300) throw 'expired';
  if (!payload.sub || !list(env.OWNER_UIDS).includes(payload.sub)) throw 'not-owner';
  return payload;
}

function corsHeaders(origin, env) {
  const allowed = list(env.ALLOWED_ORIGINS);
  const h = { Vary: 'Origin' };
  if (origin && allowed.includes(origin)) {
    h['Access-Control-Allow-Origin'] = origin;
    h['Access-Control-Allow-Methods'] = 'POST, GET, OPTIONS';
    h['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
    h['Access-Control-Max-Age'] = '86400';
  }
  return h;
}

const json = (obj, status, extra) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', ...extra } });

export default {
  async fetch(request, env, ctx, fetchImpl = fetch) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    const cors = corsHeaders(origin, env);

    if (request.method === 'OPTIONS') return new Response(null, { status: cors['Access-Control-Allow-Origin'] ? 204 : 403, headers: cors });

    if (request.method === 'GET' && url.pathname === '/health') {
      return json({ ok: true, gemini: !!env.GEMINI_API_KEY, tavily: !!env.TAVILY_API_KEY }, 200, cors);
    }
    if (request.method !== 'POST') return json({ error: 'method' }, 405, cors);
    if (origin && !cors['Access-Control-Allow-Origin']) return json({ error: 'origin' }, 403, cors);

    // 1) 본인 확인
    const auth = request.headers.get('Authorization') || '';
    try {
      await verifyFirebaseToken(auth.replace(/^Bearer\s+/i, ''), env, fetchImpl);
    } catch (reason) {
      return json({ error: 'unauthorized', reason: String(reason) }, 401, cors);
    }

    // 2) 본문 크기 제한
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) return json({ error: 'too-large' }, 413, cors);
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return json({ error: 'bad-json' }, 400, cors);
    }

    // 3) Gemini 중계
    const gm = /^\/gemini\/([a-z0-9.\-]+)$/.exec(url.pathname);
    if (gm) {
      const model = gm[1];
      if (!ALLOWED_MODELS.has(model)) return json({ error: 'model-not-allowed', model }, 400, cors);
      if (!env.GEMINI_API_KEY) return json({ error: 'gemini-key-missing' }, 500, cors);
      const up = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
        body: JSON.stringify(body),
      });
      return new Response(up.body, { status: up.status, headers: { 'Content-Type': 'application/json', ...cors } });
    }

    // 4) Tavily 중계 (기본 검색만, 허용한 항목만 전달)
    if (url.pathname === '/tavily') {
      if (!env.TAVILY_API_KEY) return json({ error: 'tavily-key-missing' }, 500, cors);
      const q = String(body.query || '').slice(0, 400);
      if (!q) return json({ error: 'empty-query' }, 400, cors);
      const safe = {
        query: q,
        search_depth: 'basic',
        max_results: Math.min(Math.max(Number(body.max_results) || 5, 1), 8),
        include_answer: false,
        include_raw_content: !!body.include_raw_content,
        ...(Array.isArray(body.include_domains) ? { include_domains: body.include_domains.slice(0, 5).map(String) } : {}),
      };
      const up = await fetchImpl('https://api.tavily.com/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.TAVILY_API_KEY}` },
        body: JSON.stringify(safe),
      });
      return new Response(up.body, { status: up.status, headers: { 'Content-Type': 'application/json', ...cors } });
    }

    return json({ error: 'not-found' }, 404, cors);
  },
};
