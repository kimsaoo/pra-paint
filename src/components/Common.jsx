import { useState, useRef } from 'react';
import { brandColorVar, brandInitials } from '../lib/constants';
import { approximateColorFromName } from '../lib/colorWords';
import { Check, X, ShoppingBag } from 'lucide-react';

export function BrandChip({ manufacturer, children }) {
  return (
    <span className="brand-chip">
      <span className="brand-dot" style={{ background: brandColorVar(manufacturer) }} />
      {children || manufacturer}
    </span>
  );
}

export function OwnedBadge({ owned }) {
  return owned ? (
    <span className="badge owned">● 보유</span>
  ) : (
    <span className="badge missing">○ 미보유</span>
  );
}

/**
 * 확보 여부 뱃지: 해당 도료를 직접 보유했거나, 유사도료 중 하나라도 보유한 경우 "확보"로 표시.
 * 도료 자체의 owned(보유) 여부와는 별개의 개념 — 킷 제작 시 실제로 칠할 수 있는 색이 있는지를 나타냄.
 */
export function AcquiredBadge({ paint, similarPaints = [] }) {
  const acquired = !!paint?.owned || similarPaints.some((s) => s.owned);
  return acquired ? (
    <span className="badge owned" title="본인 또는 유사도료 보유"><Check size={12} className="ico" aria-hidden="true" />확보</span>
  ) : (
    <span className="badge missing" title="본인/유사도료 모두 미보유"><X size={12} className="ico" aria-hidden="true" />미확보</span>
  );
}

/** 제조사 아이콘. iconUrl이 있으면 등록된 이미지, 없으면 이니셜 뱃지(기본값) */
export function PaintCap({ manufacturer, size = 'sm', iconUrl }) {
  const cls = size === 'lg' ? 'paint-cap-lg' : 'paint-cap';
  if (iconUrl) {
    return <img src={iconUrl} alt={manufacturer} className={`${cls} brand-icon-img`} title={manufacturer} />;
  }
  return (
    <span className={`${cls} brand-icon`} style={{ background: brandColorVar(manufacturer) }} title={manufacturer}>
      {brandInitials(manufacturer)}
    </span>
  );
}

/** 도료 색상명 기반 근사 색상 스와치 (참고용 — 실제 도료 색과 다를 수 있음) */
export function ColorSwatch({ name, size = 'sm' }) {
  const hex = approximateColorFromName(name);
  const cls = size === 'lg' ? 'color-swatch-lg' : 'color-swatch';
  if (!hex) {
    return <span className={`${cls} color-swatch-empty`} title="색상 미리보기 없음 (참고용)" />;
  }
  return <span className={cls} style={{ background: hex }} title={`근사 색상 (참고용): ${hex}`} />;
}

export function Spinner() {
  return <div className="spinner" />;
}

/** 위시리스트에 담기/빼기 토글 버튼 (장바구니 방식) */
export function WishlistToggle({ paint, onToggle }) {
  const wishlisted = !!paint.wishlisted;
  return (
    <button
      className={`btn sm ${wishlisted ? 'primary' : ''}`}
      onClick={(e) => {
        e.stopPropagation();
        onToggle(paint, !wishlisted);
      }}
      title={wishlisted ? '위시리스트에서 빼기' : '위시리스트에 담기'}
    >
      <ShoppingBag size={13} className="ico" aria-hidden="true" />{wishlisted ? '담김' : '담기'}
    </button>
  );
}

/** 유사도료 아이콘 + 호버 툴팁. 모바일에선 탭하면 토글되도록 처리 */
export function SimilarTooltip({ similarPaints }) {
  const [tapped, setTapped] = useState(false);
  if (!similarPaints || similarPaints.length === 0) return null;

  return (
    <span
      className={`similar-tooltip ${tapped ? 'tapped' : ''}`}
      tabIndex={0}
      onClick={(e) => {
        e.stopPropagation();
        setTapped((v) => !v);
      }}
    >
      <span className="tooltip-icon">≈ {similarPaints.length}</span>
      <span className="tooltip-panel">
        <div className="tooltip-title">유사도료</div>
        {similarPaints.map((s) => (
          <div className="tooltip-row" key={s.id}>
            <span>
              {s.manufacturer} {s.code} {s.name}
            </span>
            <span style={{ color: s.owned ? 'var(--owned)' : 'var(--missing)' }}>{s.owned ? '●' : '○'}</span>
          </div>
        ))}
      </span>
    </span>
  );
}


/**
 * 모달 바깥(어두운 배경) 클릭 시 닫기.
 * 입력칸에서 글자를 드래그로 선택하다가 마우스를 바깥에서 놓으면 브라우저가 배경 클릭으로 처리해
 * 창이 닫히던 문제를 막기 위해, 누르기와 떼기가 모두 배경에서 일어났을 때만 닫는다.
 */
export function useOverlayClose(onClose) {
  const downOnOverlay = useRef(false);
  return {
    onMouseDown: (e) => {
      downOnOverlay.current = e.target === e.currentTarget;
    },
    onClick: (e) => {
      if (downOnOverlay.current && e.target === e.currentTarget) onClose();
      downOnOverlay.current = false;
    },
  };
}
