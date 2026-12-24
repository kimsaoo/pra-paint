import { useEffect, useMemo, useState } from 'react';
import { arrayUnion, arrayRemove } from 'firebase/firestore';
import { addItem, updateItem, deleteItem } from '../lib/useCollection';
import { BrandChip, OwnedBadge, AcquiredBadge, PaintCap, SimilarTooltip, WishlistToggle, ColorSwatch, Spinner } from './Common';
import PaintEditModal from './PaintEditModal';
import ImagePaintImport from './ImagePaintImport';
import { normalizeKitStatus, showsPriority } from '../lib/constants';
import { getSimilarPaints } from '../lib/matching';
import { AI_BRANDS, AI_DEFAULT_CONDITION, requestAiRecommendation, attachPaintsToRecommendation } from '../lib/aiRecommend';
import {
  ArrowLeft, Pencil, X, Camera, Sparkles, Check, AlertTriangle, MapPin, Info, Palette, ListChecks, Droplets, Trash2, RotateCcw, Save,
} from 'lucide-react';

const STATUS_CLASS = { 제작계획: 'plan', 작업중: 'wip', 촬영대기: 'photo', 제작완료: 'done' };
const TABS = [
  { key: 'info', label: '기본 정보', icon: Info },
  { key: 'guide', label: '가이드 도료', icon: Palette },
  { key: 'ai', label: 'AI 추천', icon: Sparkles },
  { key: 'finish', label: '필터링, 웨더링', icon: Droplets },
  { key: 'use', label: '사용 도료', icon: ListChecks },
];

/** 도료 한 줄 (기존 킷 도료 표현 방식과 같음) + 사용 표시 */
function PaintRow({ paint, byId, iconByManufacturer, used, onToggleUse, onOpen, right, tag }) {
  const similar = getSimilarPaints(paint, byId);
  return (
    <div className="kit-paint-row">
      <div className="kd-paint-main" onClick={() => onOpen(paint.id)}>
        <PaintCap manufacturer={paint.manufacturer} iconUrl={iconByManufacturer.get(paint.manufacturer)} />
        <ColorSwatch name={paint.name} />
        <span className="code-text">{paint.code}</span>
        <span className="text-dim">{paint.name}</span>
        {tag}
        <OwnedBadge owned={paint.owned} />
        <AcquiredBadge paint={paint} similarPaints={similar} />
        <SimilarTooltip similarPaints={similar} />
        {!paint.owned && <WishlistToggle paint={paint} onToggle={(p, v) => updateItem('paints', p.id, { wishlisted: v })} />}
      </div>
      <div className="kd-row-actions">
        {onToggleUse && (
          <button
            className={`btn sm use-toggle ${used ? 'primary' : ''}`}
            onClick={() => onToggleUse(paint.id, !used)}
            title={used ? '사용 도료에서 빼기' : '이 도료로 칠하기 (사용 도료에 추가)'}
          >
            <Check size={13} className="ico" aria-hidden="true" />{used ? '사용' : '사용?'}
          </button>
        )}
        {right}
      </div>
    </div>
  );
}

function InfoItem({ label, value }) {
  if (value === null || value === undefined || value === '') return null;
  return (
    <div className="kd-info-item">
      <span className="kd-info-label">{label}</span>
      <span className="kd-info-value">{value}</span>
    </div>
  );
}

export default function KitDetail({ kit, kitPaintLinks, paints, byId, paintManufacturers, kitIconByManufacturer, onBack, onEdit }) {
  const iconByManufacturer = useMemo(() => new Map(paintManufacturers.map((m) => [m.name, m.iconUrl])), [paintManufacturers]);
  const [tab, setTab] = useState('info');
  const [editingPaintId, setEditingPaintId] = useState(null);
  const editingPaint = editingPaintId ? byId.get(editingPaintId) || null : null;
  const st = normalizeKitStatus(kit.status);
  const usedIds = new Set(kit.usePaintIds || []);
  const links = kitPaintLinks.filter((l) => l.kitId === kit.id);
  const guidePaintIds = new Set(links.map((l) => l.paintId));
  const ai = kit.aiRecommendation || null;
  const aiPaintIds = new Set(
    (ai?.colors || []).flatMap((c) => AI_BRANDS.map((b) => c.items?.[b.key]?.paintId).filter(Boolean)),
  );

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [kit.id]);

  async function toggleUse(paintId, on) {
    await updateItem('kits', kit.id, { usePaintIds: on ? arrayUnion(paintId) : arrayRemove(paintId) });
  }

  // ===== 가이드 도료 (기존 킷 도료 연결 기능) =====
  const [addMode, setAddMode] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const searchCandidates = useMemo(() => {
    if (!searchQuery.trim()) return [];
    const q = searchQuery.trim().toLowerCase();
    return paints
      .filter((p) => !guidePaintIds.has(p.id))
      .filter((p) => p.code.toLowerCase().includes(q) || p.name.toLowerCase().includes(q))
      .slice(0, 8);
  }, [searchQuery, paints, kitPaintLinks]);

  async function attachPaint(paintId, source = 'manual') {
    await addItem('kitPaintLinks', { kitId: kit.id, paintId, source });
    setSearchQuery('');
    setAddMode(null);
  }
  async function handleImageImportConfirm(created) {
    for (const p of created) await addItem('kitPaintLinks', { kitId: kit.id, paintId: p.id, source: 'image' });
    setAddMode(null);
  }

  // ===== AI 추천 =====
  const [prompt, setPrompt] = useState(ai?.prompt || '');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState('');
  useEffect(() => {
    setPrompt(kit.aiRecommendation?.prompt || '');
  }, [kit.id]);

  async function runAi() {
    if (ai && !confirm('기존 AI 추천 목록을 새 결과로 바꿀까요?\n(이미 도료 목록에 추가된 도료와 "사용" 표시는 그대로 남습니다)')) return;
    setAiBusy(true);
    setAiError('');
    try {
      const rec = await requestAiRecommendation(prompt, kit);
      const { colors, added } = await attachPaintsToRecommendation(rec.colors, paints);
      const update = {
        aiRecommendation: {
          prompt: rec.prompt,
          subject: rec.subject,
          caution: rec.caution,
          condition: AI_DEFAULT_CONDITION,
          colors,
          createdAt: new Date().toISOString(),
        },
      };
      const hasGuides = (kit.filterGuide || '').trim() || (kit.weatheringGuide || '').trim();
      if (rec.filterGuide || rec.weatheringGuide) {
        if (!hasGuides || confirm('필터링, 웨더링 가이드도 이번 AI 결과로 바꿀까요?\n(취소하면 직접 고친 기존 가이드를 유지합니다)')) {
          update.filterGuide = rec.filterGuide;
          update.weatheringGuide = rec.weatheringGuide;
          update.guideSource = 'ai';
        }
      }
      await updateItem('kits', kit.id, update);
      if (added > 0) console.info(`[AI 추천] 도료 목록에 미보유로 ${added}건 추가`);
    } catch (err) {
      console.error(err);
      setAiError(err.message || 'AI 추천에 실패했습니다.');
    } finally {
      setAiBusy(false);
    }
  }
  async function clearAi() {
    if (!confirm('AI 추천 목록을 지울까요?\n(도료 목록에 추가된 도료, 가이드 글, "사용" 표시는 남습니다)')) return;
    await updateItem('kits', kit.id, { aiRecommendation: null });
  }

  // ===== 필터링, 웨더링 가이드 =====
  const [filterText, setFilterText] = useState(kit.filterGuide || '');
  const [weatherText, setWeatherText] = useState(kit.weatheringGuide || '');
  useEffect(() => {
    setFilterText(kit.filterGuide || '');
    setWeatherText(kit.weatheringGuide || '');
  }, [kit.id, kit.filterGuide, kit.weatheringGuide]);
  const guideDirty = filterText !== (kit.filterGuide || '') || weatherText !== (kit.weatheringGuide || '');
  async function saveGuides() {
    await updateItem('kits', kit.id, { filterGuide: filterText, weatheringGuide: weatherText, guideSource: 'edited' });
  }

  // ===== 사용 도료 =====
  const usedPaints = [...usedIds].map((id) => byId.get(id)).filter(Boolean);
  const usedOk = usedPaints.filter((p) => p.owned || getSimilarPaints(p, byId).some((x) => x.owned)).length;
  const tabCount = { guide: links.length, ai: aiPaintIds.size, use: usedPaints.length };

  const dims = kit.dimensions || {};
  const dimText = ['length', 'width', 'height'].some((k) => dims[k])
    ? `길이 ${dims.length || '-'} / 폭 ${dims.width || '-'} / 높이 ${dims.height || '-'} mm`
    : '';

  return (
    <div className="kit-detail-page">
      <div className="kd-top">
        <button className="btn sm" onClick={onBack}>
          <ArrowLeft size={14} className="ico" aria-hidden="true" />목록
        </button>
        <button className="btn sm" onClick={() => onEdit(kit)}>
          <Pencil size={14} className="ico" aria-hidden="true" />킷 수정
        </button>
      </div>

      <div className="kd-header">
        {kit.manufacturer && <PaintCap size="lg" manufacturer={kit.manufacturer} iconUrl={kitIconByManufacturer.get(kit.manufacturer)} />}
        <div className="kd-header-body">
          <div className="kit-title-row">
            <div className="kd-title">{kit.name}</div>
            <span className={`status-badge ${STATUS_CLASS[st] || 'plan'}`}>{st}</span>
            {showsPriority(st) && typeof kit.priority === 'number' && <span className="status-badge">우선 {kit.priority}</span>}
          </div>
          <div className="kit-meta">
            {[[kit.manufacturer, kit.scale].filter(Boolean).join(' '), kit.country, kit.genreDetail || kit.productType]
              .filter(Boolean)
              .join(' / ')}
            {kit.buildLocation && (
              <span className="kit-loc"><MapPin size={12} className="ico" aria-hidden="true" />{kit.buildLocation}</span>
            )}
          </div>
        </div>
      </div>

      <div className="kd-tabs" role="tablist">
        {TABS.map((t) => {
          const Icon = t.icon;
          return (
            <button key={t.key} role="tab" aria-selected={tab === t.key} className={`kd-tab ${tab === t.key ? 'active' : ''}`} onClick={() => setTab(t.key)}>
              <Icon size={14} className="ico" aria-hidden="true" />
              {t.label}
              {tabCount[t.key] > 0 && <span className="kd-tab-count">{tabCount[t.key]}</span>}
            </button>
          );
        })}
      </div>

      {/* ===== 기본 정보 ===== */}
      {tab === 'info' && (
        <div className="card kd-panel">
          {kit.importCheck?.length > 0 && (
            <div className="kd-warn">
              <AlertTriangle size={14} className="ico" aria-hidden="true" />
              <div>
                <b>확인 필요</b>
                {kit.importCheck.map((c, i) => (
                  <div key={i}>{c}</div>
                ))}
              </div>
            </div>
          )}
          <div className="kd-info-grid">
            <InfoItem label="제조사" value={kit.manufacturer} />
            <InfoItem label="품번" value={kit.kitNumber} />
            <InfoItem label="스케일" value={kit.scale} />
            <InfoItem label="장르" value={kit.productType} />
            <InfoItem label="장르 상세" value={kit.genreDetail} />
            <InfoItem label="국가" value={kit.country} />
            <InfoItem label="크기 분류" value={kit.sizeClass} />
            <InfoItem label="완성 크기" value={dimText} />
            <InfoItem label="구매일" value={kit.purchaseDate} />
            <InfoItem label="난이도" value={kit.difficulty} />
            <InfoItem label="마킹 선택" value={kit.markingChoice} />
            <InfoItem label="피규어" value={[kit.figureChoice, kit.figureStatus].filter(Boolean).join(' / ')} />
            <InfoItem label="조립 후 도색" value={kit.paintAfterAssembly} />
            <InfoItem label="제작 위치" value={kit.buildLocation} />
            <InfoItem label="특이사항" value={kit.special} />
          </div>
          <div className="kd-info-summary">
            <span>가이드 도료 {links.length}</span>
            <span>AI 추천 도료 {aiPaintIds.size}</span>
            <span>사용 도료 {usedPaints.length} (확보 {usedOk})</span>
          </div>
        </div>
      )}

      {/* ===== 가이드 도료 ===== */}
      {tab === 'guide' && (
        <div className="card kd-panel">
          <div className="kd-panel-desc">설명서(가이드)에 지정된 도료입니다. 실제로 칠할 도료는 "사용?"을 눌러 표시하세요.</div>
          {links.length === 0 && <div className="text-faint mt-4">아직 등록된 도료가 없습니다</div>}
          {links.map((link) => {
            const p = byId.get(link.paintId);
            if (!p) return null;
            return (
              <PaintRow
                key={link.id}
                paint={p}
                byId={byId}
                iconByManufacturer={iconByManufacturer}
                used={usedIds.has(p.id)}
                onToggleUse={toggleUse}
                onOpen={setEditingPaintId}
                right={
                  <button className="icon-btn" aria-label="연결 해제" onClick={() => deleteItem('kitPaintLinks', link.id)}>
                    <X size={16} className="ico" aria-hidden="true" />
                  </button>
                }
              />
            );
          })}

          {addMode === 'search' && (
            <div className="mt-8">
              <input placeholder="코드/이름으로 검색" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} autoFocus />
              {searchCandidates.map((c) => (
                <div className="flex-between mt-4" key={c.id}>
                  <BrandChip manufacturer={c.manufacturer}>
                    {c.code} {c.name}
                  </BrandChip>
                  <button className="btn sm primary" onClick={() => attachPaint(c.id)}>
                    연결
                  </button>
                </div>
              ))}
              <button className="btn sm mt-8" onClick={() => setAddMode(null)}>닫기</button>
            </div>
          )}
          {addMode === 'new' && (
            <PaintEditModal
              paint={null}
              allPaints={paints}
              byId={byId}
              manufacturers={paintManufacturers.map((m) => m.name)}
              manufacturerIcons={iconByManufacturer}
              onClose={(saved) => {
                if (saved) attachPaint(saved.id);
                setAddMode(null);
              }}
            />
          )}
          {addMode === 'image' && (
            <ImagePaintImport
              paints={paints}
              manufacturers={paintManufacturers.map((m) => m.name)}
              manufacturerIcons={iconByManufacturer}
              onCancel={() => setAddMode(null)}
              onConfirm={handleImageImportConfirm}
            />
          )}
          {!addMode && (
            <div className="kd-btn-row">
              <button className="btn sm" onClick={() => setAddMode('search')}>기존 도료 연결</button>
              <button className="btn sm" onClick={() => setAddMode('new')}>새 도료 만들기</button>
              <button className="btn sm" onClick={() => setAddMode('image')}>
                <Camera size={14} className="ico" aria-hidden="true" />이미지로 등록
              </button>
            </div>
          )}
        </div>
      )}

      {/* ===== AI 추천 ===== */}
      {tab === 'ai' && (
        <div className="card kd-panel">
          <label className="kd-label" htmlFor="ai-prompt">프롬프트 입력</label>
          <div className="kd-prompt-row">
            <input
              id="ai-prompt"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="모차량명과 타입만 입력. 예: 타이거 I 후기형 쿠르스크 3색 위장"
              onKeyDown={(e) => e.key === 'Enter' && !aiBusy && prompt.trim() && runAi()}
            />
            <button className="btn primary sm" onClick={runAi} disabled={aiBusy || !prompt.trim()}>
              {ai ? <RotateCcw size={14} className="ico" aria-hidden="true" /> : <Sparkles size={14} className="ico" aria-hidden="true" />}
              {aiBusy ? '추천 받는 중...' : ai ? '다시 추천' : 'AI 추천 받기'}
            </button>
          </div>
          <div className="kd-condition">
            <b>검색 기본 옵션</b> {AI_DEFAULT_CONDITION}
          </div>
          <div className="kd-note">
            웹 검색 없이 AI 지식만으로 추천합니다. 도료 번호가 틀릴 수 있으니 구매 전 확인하세요. 목록에 없던 도료는 도료 목록에 "미보유"로 자동 추가됩니다.
          </div>

          {aiBusy && (
            <div className="kd-busy"><Spinner /> AI가 고증 색상과 가이드를 정리하고 있습니다 (10~30초)</div>
          )}
          {aiError && (
            <div className="kd-warn">
              <AlertTriangle size={14} className="ico" aria-hidden="true" />
              <div>{aiError}</div>
            </div>
          )}

          {ai && !aiBusy && (
            <div className="mt-8">
              <div className="flex-between">
                <div>
                  <div className="kd-subject">{ai.subject || ai.prompt}</div>
                  <div className="text-faint kd-small">
                    "{ai.prompt}" 기준 / {ai.createdAt ? new Date(ai.createdAt).toLocaleString('ko-KR') : ''}
                  </div>
                </div>
                <button className="icon-btn" aria-label="AI 추천 지우기" title="AI 추천 지우기" onClick={clearAi}>
                  <Trash2 size={16} className="ico" aria-hidden="true" />
                </button>
              </div>
              {ai.caution && (
                <div className="kd-warn">
                  <AlertTriangle size={14} className="ico" aria-hidden="true" />
                  <div><b>AI가 밝힌 불확실한 부분</b><div>{ai.caution}</div></div>
                </div>
              )}
              {(ai.colors || []).map((c, i) => (
                <div className="ai-group" key={i}>
                  <div className="ai-group-head">
                    <span className="ai-role">{c.role}</span>
                    {c.realColor && <span className="ai-real">{c.realColor}</span>}
                    {c.usage && <span className="text-faint kd-small">{c.usage}</span>}
                  </div>
                  {AI_BRANDS.map((b) => {
                    const it = c.items?.[b.key];
                    const p = it?.paintId ? byId.get(it.paintId) : null;
                    if (!it) {
                      return (
                        <div className="kit-paint-row ai-empty" key={b.key}>
                          <span className="kd-paint-main">
                            <span className="ai-brand-label">{b.label}</span>
                            <span className="text-faint">맞는 색 없음 (다른 메이커 색 사용)</span>
                          </span>
                        </div>
                      );
                    }
                    if (!p) {
                      return (
                        <div className="kit-paint-row" key={b.key}>
                          <span className="kd-paint-main">
                            <span className="ai-brand-label">{b.label}</span>
                            <span className="code-text">{it.code}</span>
                            <span className="text-dim">{it.name}</span>
                            <span className="text-faint kd-small">(도료 목록에서 삭제됨)</span>
                          </span>
                        </div>
                      );
                    }
                    return (
                      <PaintRow
                        key={b.key}
                        paint={p}
                        byId={byId}
                        iconByManufacturer={iconByManufacturer}
                        used={usedIds.has(p.id)}
                        onToggleUse={toggleUse}
                        onOpen={setEditingPaintId}
                        tag={guidePaintIds.has(p.id) ? <span className="badge kd-tag">가이드</span> : null}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          )}
          {!ai && !aiBusy && !aiError && <div className="text-faint mt-8">아직 AI 추천이 없습니다. 위에 차량명과 타입을 입력하고 "AI 추천 받기"를 누르세요.</div>}
        </div>
      )}

      {/* ===== 필터링, 웨더링 가이드 ===== */}
      {tab === 'finish' && (
        <div className="card kd-panel">
          <div className="kd-panel-desc">
            AI 추천을 받으면 함께 채워지며, 직접 고쳐서 저장할 수 있습니다.
            {kit.guideSource === 'ai' && ' (현재 내용: AI 작성)'}
            {kit.guideSource === 'edited' && ' (현재 내용: 직접 수정)'}
          </div>
          <label className="kd-label" htmlFor="filter-guide">필터링 가이드</label>
          <textarea id="filter-guide" className="kd-guide" value={filterText} onChange={(e) => setFilterText(e.target.value)} placeholder="필터링 순서와 사용할 필터 제품" />
          <label className="kd-label mt-8" htmlFor="weather-guide">웨더링 가이드</label>
          <textarea id="weather-guide" className="kd-guide" value={weatherText} onChange={(e) => setWeatherText(e.target.value)} placeholder="치핑, 워싱, 스트리킹, 흙먼지 등 웨더링 순서" />
          <div className="kd-btn-row">
            <button className="btn primary sm" disabled={!guideDirty} onClick={saveGuides}>
              <Save size={14} className="ico" aria-hidden="true" />저장
            </button>
            {guideDirty && (
              <button className="btn sm" onClick={() => { setFilterText(kit.filterGuide || ''); setWeatherText(kit.weatheringGuide || ''); }}>
                되돌리기
              </button>
            )}
          </div>
        </div>
      )}

      {/* ===== 사용 도료 ===== */}
      {tab === 'use' && (
        <div className="card kd-panel">
          <div className="kd-panel-desc">
            가이드 도료와 AI 추천 중 "사용"으로 표시한 도료입니다. 확보 {usedOk}/{usedPaints.length}
          </div>
          {usedPaints.length === 0 && <div className="text-faint mt-4">아직 사용으로 표시한 도료가 없습니다. 가이드 도료나 AI 추천 탭에서 "사용?"을 누르세요.</div>}
          {usedPaints.map((p) => (
            <PaintRow
              key={p.id}
              paint={p}
              byId={byId}
              iconByManufacturer={iconByManufacturer}
              used
              onToggleUse={toggleUse}
              onOpen={setEditingPaintId}
              tag={
                <>
                  {guidePaintIds.has(p.id) && <span className="badge kd-tag">가이드</span>}
                  {aiPaintIds.has(p.id) && <span className="badge kd-tag ai">AI</span>}
                </>
              }
            />
          ))}
        </div>
      )}

      {editingPaint && (
        <PaintEditModal
          paint={editingPaint}
          allPaints={paints}
          byId={byId}
          manufacturers={paintManufacturers.map((m) => m.name)}
          manufacturerIcons={iconByManufacturer}
          onClose={() => setEditingPaintId(null)}
        />
      )}
    </div>
  );
}
