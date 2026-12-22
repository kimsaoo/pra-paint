import { useRef, useState } from 'react';
import { LogOut, Download, Upload, Copy, UserRound, Server } from 'lucide-react';
import { useOverlayClose } from './Common';
import { logout } from '../firebase';
import { buildBackup, downloadBackup, inspectBackup, restoreBackup, BACKUP_COLLECTIONS } from '../lib/backup';
import { proxyHealth, proxyReady } from '../lib/proxy';

const LABEL = { paints: '도료', kits: '킷', kitPaintLinks: '킷-도료 연결', paintManufacturers: '도료 제조사', kitManufacturers: '킷 제조사' };

/** 계정 정보, 로그아웃, 데이터 백업과 복원 */
export default function AccountModal({ user, onClose }) {
  const overlayClose = useOverlayClose(onClose);
  const fileRef = useRef(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');

  async function copyUid() {
    try {
      await navigator.clipboard.writeText(user.uid);
      setMsg('UID를 복사했습니다.');
    } catch {
      setMsg('복사하지 못했습니다. UID를 직접 선택해 복사하세요.');
    }
  }

  async function exportBackup() {
    setBusy('export');
    setMsg('');
    try {
      const b = await buildBackup();
      downloadBackup(b);
      const total = BACKUP_COLLECTIONS.reduce((n, k) => n + b.collections[k].length, 0);
      setMsg(`백업 파일을 내려받았습니다 (${total}건). 안전한 곳에 보관하세요.`);
    } catch (err) {
      console.error(err);
      setMsg(`백업 실패: ${err.message}`);
    } finally {
      setBusy('');
    }
  }

  async function onPickFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setMsg('');
    let backup;
    let info;
    try {
      backup = JSON.parse(await file.text());
      info = inspectBackup(backup);
    } catch (err) {
      setMsg(`복원할 수 없는 파일입니다: ${err.message}`);
      return;
    }
    const lines = BACKUP_COLLECTIONS.map((k) => `${LABEL[k]} ${info.counts[k]}건`).join(', ');
    if (
      !confirm(
        `백업(${backup.exportedAt?.slice(0, 16).replace('T', ' ')} UTC)을 복원할까요?\n\n${lines}\n\n같은 항목은 백업 내용으로 덮어쓰고, 백업에 없는 현재 항목은 그대로 둡니다.`,
      )
    )
      return;
    setBusy('restore');
    try {
      await restoreBackup(backup, (d, t) => setMsg(`복원 중... ${d}/${t}`));
      setMsg(`복원을 마쳤습니다 (${info.total}건).`);
    } catch (err) {
      console.error(err);
      setMsg(`복원 실패: ${err.message}`);
    } finally {
      setBusy('');
    }
  }

  async function checkProxy() {
    setMsg('중계 서버 확인 중...');
    try {
      const h = await proxyHealth();
      setMsg(
        h.ok
          ? `중계 서버 정상. Gemini 키 ${h.gemini ? '등록됨' : '없음'}, Tavily 키 ${h.tavily ? '등록됨' : '없음'}`
          : `중계 서버 미설정: ${h.reason || '알 수 없음'}`,
      );
    } catch {
      setMsg('중계 서버에 연결하지 못했습니다.');
    }
  }

  return (
    <div className="modal-overlay" {...overlayClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="modal-title">
          <UserRound size={18} className="ico" aria-hidden="true" />
          계정과 데이터
        </div>

        <div className="field-group">
          <label>로그인 계정</label>
          <div>{user.email || user.displayName || '(이메일 없음)'}</div>
        </div>
        <div className="field-group">
          <label>UID (Firestore 규칙과 중계 서버 설정에 사용)</label>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <code style={{ wordBreak: 'break-all', fontSize: 12 }}>{user.uid}</code>
            <button className="btn sm" onClick={copyUid}>
              <Copy size={13} className="ico" aria-hidden="true" />
              복사
            </button>
          </div>
        </div>

        <div className="form-section" style={{ marginTop: 12 }}>
          <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8 }}>데이터 백업</div>
          <div className="text-faint" style={{ marginBottom: 8 }}>
            도료, 킷, 연결, 제조사 전체를 JSON 파일로 내려받거나, 그 파일로 복원합니다. 새 Firebase 프로젝트로 옮길 때도 씁니다.
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn sm primary" onClick={exportBackup} disabled={!!busy}>
              <Download size={14} className="ico" aria-hidden="true" />
              {busy === 'export' ? '내보내는 중...' : '백업 내려받기'}
            </button>
            <button className="btn sm" onClick={() => fileRef.current?.click()} disabled={!!busy}>
              <Upload size={14} className="ico" aria-hidden="true" />
              {busy === 'restore' ? '복원 중...' : '백업에서 복원'}
            </button>
            <input ref={fileRef} type="file" accept="application/json,.json" style={{ display: 'none' }} onChange={onPickFile} />
          </div>
        </div>

        <div className="form-section" style={{ marginTop: 12 }}>
          <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8 }}>중계 서버</div>
          <button className="btn sm" onClick={checkProxy} disabled={!proxyReady()}>
            <Server size={14} className="ico" aria-hidden="true" />
            {proxyReady() ? '중계 서버 상태 확인' : '중계 서버 주소 미설정'}
          </button>
        </div>

        {msg && (
          <div className="notice-warn" style={{ marginTop: 12 }}>
            {msg}
          </div>
        )}

        <div className="modal-actions">
          <button className="btn" onClick={() => logout()}>
            <LogOut size={14} className="ico" aria-hidden="true" />
            로그아웃
          </button>
          <button className="btn primary" onClick={onClose}>
            닫기
          </button>
        </div>
      </div>
    </div>
  );
}
