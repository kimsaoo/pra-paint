/**
 * 데이터 백업 내보내기와 복원
 * - 내보내기: 앱의 모든 컬렉션을 문서 ID 포함 JSON 한 파일로 저장
 * - 복원: 같은 형식의 JSON을 문서 ID 그대로 다시 씀 (새 Firebase 프로젝트로 옮길 때도 사용)
 */
import { collection, getDocs, doc, writeBatch, Timestamp } from 'firebase/firestore';
import { db } from '../firebase';

export const BACKUP_COLLECTIONS = ['paints', 'kits', 'kitPaintLinks', 'paintManufacturers', 'kitManufacturers'];
const FORMAT = 'next-build-backup';

// Firestore Timestamp는 JSON으로 그대로 저장되지 않아 표시를 붙여 변환
const encode = (v) => {
  if (v instanceof Timestamp) return { __ts: v.toDate().toISOString() };
  if (Array.isArray(v)) return v.map(encode);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, encode(x)]));
  return v;
};
const decode = (v) => {
  if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 1 && typeof v.__ts === 'string')
    return Timestamp.fromDate(new Date(v.__ts));
  if (Array.isArray(v)) return v.map(decode);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, decode(x)]));
  return v;
};

/** 전체 데이터를 읽어 백업 객체로 반환 */
export async function buildBackup() {
  const collections = {};
  for (const name of BACKUP_COLLECTIONS) {
    const snap = await getDocs(collection(db, name));
    collections[name] = snap.docs.map((d) => ({ id: d.id, data: encode(d.data()) }));
  }
  return { format: FORMAT, version: 1, exportedAt: new Date().toISOString(), collections };
}

/** 백업 객체를 파일로 내려받기. 파일명: NextBuild_backup_YYYYMMDD_HHmm.json (KST) */
export function downloadBackup(backup) {
  const kst = new Date(Date.now() + 9 * 3600 * 1000).toISOString();
  const stamp = `${kst.slice(0, 10).replace(/-/g, '')}_${kst.slice(11, 16).replace(':', '')}`;
  const blob = new Blob([JSON.stringify(backup, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `NextBuild_backup_${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** 백업 파일 검사. 반환: { counts: {컬렉션: 건수}, total } */
export function inspectBackup(backup) {
  if (backup?.format !== FORMAT || !backup.collections) throw new Error('Next Build 백업 파일이 아닙니다.');
  const counts = {};
  let total = 0;
  for (const name of BACKUP_COLLECTIONS) {
    const rows = backup.collections[name] || [];
    if (!Array.isArray(rows) || rows.some((r) => !r?.id || typeof r.data !== 'object'))
      throw new Error(`백업 파일의 ${name} 항목 형식이 올바르지 않습니다.`);
    counts[name] = rows.length;
    total += rows.length;
  }
  return { counts, total };
}

/** 백업 복원. 같은 문서 ID는 덮어쓰고, 백업에 없는 기존 문서는 그대로 둠. onProgress(done, total) */
export async function restoreBackup(backup, onProgress) {
  const { total } = inspectBackup(backup);
  const ops = [];
  for (const name of BACKUP_COLLECTIONS) {
    for (const row of backup.collections[name] || []) ops.push([name, row.id, decode(row.data)]);
  }
  let done = 0;
  for (let i = 0; i < ops.length; i += 400) {
    const batch = writeBatch(db);
    for (const [name, id, data] of ops.slice(i, i + 400)) batch.set(doc(db, name, id), data);
    await batch.commit();
    done = Math.min(i + 400, ops.length);
    onProgress?.(done, total);
  }
  return done;
}
