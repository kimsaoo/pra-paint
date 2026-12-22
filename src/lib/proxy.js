/**
 * 중계 서버(Cloudflare Worker) 호출.
 * Gemini, Tavily 키는 브라우저에 두지 않고 중계 서버에만 있다.
 * 요청마다 Google 로그인 토큰을 붙이고, 중계 서버는 등록된 본인 계정만 통과시킨다.
 */
import { auth } from '../firebase';

const BASE = (import.meta.env.VITE_PROXY_URL || '').replace(/\/+$/, '');

export const proxyReady = () => !!BASE;

const REASON = {
  'not-owner': '이 계정은 중계 서버에 등록되어 있지 않습니다. worker/wrangler.toml의 OWNER_UIDS에 계정 UID를 넣고 다시 배포하세요.',
  expired: '로그인이 만료되었습니다. 새로고침 후 다시 시도하세요.',
  audience: '중계 서버의 FIREBASE_PROJECT_ID 설정이 앱과 다릅니다.',
};

/** 중계 서버에 POST. 반환: 상위 API(Gemini, Tavily)의 응답(Response) 그대로 */
export async function proxyFetch(path, body) {
  if (!BASE) throw new Error('중계 서버 주소(VITE_PROXY_URL)가 설정되지 않아 자동 조회를 쓸 수 없습니다.');
  const user = auth.currentUser;
  if (!user) throw new Error('로그인이 필요합니다.');
  const token = await user.getIdToken();
  let res;
  try {
    res = await fetch(`${BASE}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
  } catch (err) {
    console.error('[Proxy] 연결 실패', err);
    throw new Error('중계 서버에 연결하지 못했습니다. 인터넷 연결이나 중계 서버 배포 상태를 확인하세요.');
  }
  if (res.status === 401 || res.status === 403 || res.status === 413) {
    const text = await res.text().catch(() => '');
    let j = {};
    try {
      j = JSON.parse(text);
    } catch {
      /* 상위 API 오류일 수 있음 */
    }
    if (j.error === 'unauthorized') throw new Error(REASON[j.reason] || `중계 서버 인증 실패 (${j.reason})`);
    if (j.error === 'origin') throw new Error('중계 서버가 이 사이트 주소를 허용하지 않습니다. ALLOWED_ORIGINS 설정을 확인하세요.');
    if (j.error === 'too-large') throw new Error('보낸 데이터가 너무 큽니다. 사진 크기를 줄여 주세요.');
    return new Response(text, { status: res.status });
  }
  if (res.status === 500) {
    const text = await res.text().catch(() => '');
    if (/key-missing/.test(text)) throw new Error('중계 서버에 API 키가 등록되지 않았습니다. wrangler secret put 단계를 확인하세요.');
    return new Response(text, { status: 500 });
  }
  return res;
}

/** 중계 서버 상태 확인 (키 등록 여부만, 값은 알 수 없음) */
export async function proxyHealth() {
  if (!BASE) return { ok: false, reason: 'VITE_PROXY_URL 없음' };
  const res = await fetch(`${BASE}/health`);
  return res.json();
}
