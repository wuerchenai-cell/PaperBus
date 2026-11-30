import React, { useState, useRef, useEffect, useCallback } from 'react';

export type SlotContentType = 'reader' | 'note' | 'browser';

export interface LayoutState {
  splitRatio: number; // 0.20 到 0.80 之间的连续浮点数，默认 0.50 (50:50)
  leftSlot: SlotContentType;
  rightSlot: SlotContentType;
  isFocused: 'left' | 'right' | null;
  savedSplitRatio: number; // 用于聚焦全屏后还原
  isModalOpen: boolean;
}

export interface LayoutPrototypeProps {
  initialRatio?: number;
  initialLeft?: SlotContentType;
  initialRight?: SlotContentType;
  onBoundsChange?: (slot: SlotContentType, bounds: { x: number; y: number; width: number; height: number }) => void;
  onOverlayChange?: (isOverlayOpen: boolean) => void;
}

/**
 * LayoutPrototype: 满足 B06, B07 及 A04, A05, A08, A09, A10 验收规范的自由双区工作台原型。
 * 1. 默认 50:50 双槽比例，支持连续拖动与键盘无障碍调节；
 * 2. 支持左右槽无损互换 (swap) 与单区全屏聚焦 (focus) 与还原；
 * 3. 模态确认弹窗触发时向主进程上报，确保原生网页不遮挡弹出层。
 */
export const LayoutPrototype: React.FC<LayoutPrototypeProps> = ({
  initialRatio = 0.5,
  initialLeft = 'reader',
  initialRight = 'browser',
  onBoundsChange,
  onOverlayChange,
}) => {
  const [layout, setLayout] = useState<LayoutState>({
    splitRatio: initialRatio,
    leftSlot: initialLeft,
    rightSlot: initialRight,
    isFocused: null,
    savedSplitRatio: initialRatio,
    isModalOpen: false,
  });

  const containerRef = useRef<HTMLDivElement>(null);
  const leftSlotRef = useRef<HTMLDivElement>(null);
  const rightSlotRef = useRef<HTMLDivElement>(null);
  const isDraggingRef = useRef(false);

  // 测量并通知原生视图宿主尺寸变化
  const updateMeasuredBounds = useCallback(() => {
    if (!containerRef.current) return;

    if (leftSlotRef.current && onBoundsChange) {
      const rect = leftSlotRef.current.getBoundingClientRect();
      onBoundsChange(layout.leftSlot, {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      });
    }

    if (rightSlotRef.current && onBoundsChange) {
      const rect = rightSlotRef.current.getBoundingClientRect();
      onBoundsChange(layout.rightSlot, {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      });
    }
  }, [layout.leftSlot, layout.rightSlot, onBoundsChange]);

  useEffect(() => {
    updateMeasuredBounds();
    window.addEventListener('resize', updateMeasuredBounds);
    return () => window.removeEventListener('resize', updateMeasuredBounds);
  }, [updateMeasuredBounds, layout.splitRatio, layout.isFocused]);

  // 连续拖动调节分隔条 (A04)
  const handleMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    isDraggingRef.current = true;

    const onMouseMove = (moveEvent: MouseEvent) => {
      if (!isDraggingRef.current || !containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const relativeX = moveEvent.clientX - rect.left;
      const rawRatio = relativeX / rect.width;
      // 限制最小/最大尺寸边界：20% ~ 80%
      const clampedRatio = Math.max(0.2, Math.min(0.8, rawRatio));
      setLayout(prev => ({
        ...prev,
        splitRatio: clampedRatio,
        isFocused: null,
      }));
    };

    const onMouseUp = () => {
      isDraggingRef.current = false;
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };

  // 键盘无障碍比例调节 (A05)
  const handleKeyDown = (e: React.KeyboardEvent) => {
    let delta = 0;
    if (e.key === 'ArrowLeft') delta = -0.02;
    if (e.key === 'ArrowRight') delta = 0.02;
    if (e.key === 'PageDown') delta = -0.05;
    if (e.key === 'PageUp') delta = 0.05;

    if (delta !== 0) {
      e.preventDefault();
      setLayout(prev => {
        const next = Math.max(0.2, Math.min(0.8, prev.splitRatio + delta));
        return { ...prev, splitRatio: next, isFocused: null };
      });
    }
  };

  // 预设比例快速切换 (A04, A05)
  const setPresetRatio = (ratio: number) => {
    setLayout(prev => ({
      ...prev,
      splitRatio: Math.max(0.2, Math.min(0.8, ratio)),
      isFocused: null,
    }));
  };

  // 左右槽位无损互换 (A08)
  const swapSlots = () => {
    setLayout(prev => ({
      ...prev,
      leftSlot: prev.rightSlot,
      rightSlot: prev.leftSlot,
    }));
  };

  // 单槽全屏聚焦与还原 (A08)
  const toggleFocus = (slot: 'left' | 'right') => {
    setLayout(prev => {
      if (prev.isFocused === slot) {
        // 恢复原比例
        return {
          ...prev,
          isFocused: null,
          splitRatio: prev.savedSplitRatio,
        };
      } else {
        // 聚焦该槽位
        return {
          ...prev,
          savedSplitRatio: prev.splitRatio,
          isFocused: slot,
          splitRatio: slot === 'left' ? 1.0 : 0.0,
        };
      }
    });
  };

  // 模态弹窗控制 (A10: 验证原生网页与浮层遮挡防线)
  const toggleModal = (open: boolean) => {
    setLayout(prev => ({ ...prev, isModalOpen: open }));
    onOverlayChange?.(open);
  };

  // 计算当前两槽有效宽度百分比
  const leftPercent = layout.isFocused === 'left'
    ? 100
    : layout.isFocused === 'right'
    ? 0
    : layout.splitRatio * 100;
  const rightPercent = 100 - leftPercent;

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        height: '100%',
        position: 'relative',
        backgroundColor: '#f5f4ef',
        outline: 'none',
        fontFamily: 'sans-serif',
      }}
    >
      {/* 顶部布局控制工具条 */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '6px 12px',
          backgroundColor: '#eae8e1',
          borderBottom: '1px solid #d3d0c7',
          fontSize: '12px',
        }}
      >
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <span style={{ fontWeight: 600 }}>布局预设:</span>
          <button type="button" onClick={() => setPresetRatio(0.5)}>50:50</button>
          <button type="button" onClick={() => setPresetRatio(0.3)}>30:70</button>
          <button type="button" onClick={() => setPresetRatio(0.7)}>70:30</button>
          <span>当前比例: {Math.round(layout.splitRatio * 100)}% : {100 - Math.round(layout.splitRatio * 100)}%</span>
        </div>

        <div style={{ display: 'flex', gap: '8px' }}>
          <button type="button" onClick={swapSlots}>左右互换</button>
          <button type="button" onClick={() => toggleFocus('left')}>
            {layout.isFocused === 'left' ? '还原左槽' : '聚焦左槽'}
          </button>
          <button type="button" onClick={() => toggleFocus('right')}>
            {layout.isFocused === 'right' ? '还原右槽' : '聚焦右槽'}
          </button>
          <button
            type="button"
            style={{ backgroundColor: '#ffdede', border: '1px solid #cc9999' }}
            onClick={() => toggleModal(true)}
          >
            打开确认弹窗 (测试遮挡)
          </button>
        </div>
      </div>

      {/* 主双槽分屏区域 */}
      <div style={{ display: 'flex', flex: 1, position: 'relative', overflow: 'hidden' }}>
        {/* 左槽 */}
        <div
          ref={leftSlotRef}
          style={{
            width: `${leftPercent}%`,
            display: leftPercent === 0 ? 'none' : 'flex',
            flexDirection: 'column',
            backgroundColor: '#ffffff',
            overflow: 'hidden',
          }}
        >
          <div style={{ padding: '8px', borderBottom: '1px solid #eee', fontWeight: 600 }}>
            左区 ({layout.leftSlot})
          </div>
          <div style={{ padding: '16px', flex: 1 }}>
            {layout.leftSlot === 'reader' && <p>📄 论文阅读区 (原文/粗读/精读/画布)</p>}
            {layout.leftSlot === 'note' && <p>📝 独立笔记区 (Tiptap AST)</p>}
            {layout.leftSlot === 'browser' && <p>🌐 内嵌原生网页容器宿主</p>}
          </div>
        </div>

        {/* 连续可调分隔条 */}
        {layout.isFocused === null && (
          <div
            onMouseDown={handleMouseDown}
            style={{
              width: '6px',
              cursor: 'col-resize',
              backgroundColor: '#d3d0c7',
              zIndex: 10,
              transition: 'background-color 0.2s',
            }}
            title="拖动调整双槽比例，或使用键盘方向键微调"
          />
        )}

        {/* 右槽 */}
        <div
          ref={rightSlotRef}
          style={{
            width: `${rightPercent}%`,
            display: rightPercent === 0 ? 'none' : 'flex',
            flexDirection: 'column',
            backgroundColor: '#ffffff',
            overflow: 'hidden',
          }}
        >
          <div style={{ padding: '8px', borderBottom: '1px solid #eee', fontWeight: 600 }}>
            右区 ({layout.rightSlot})
          </div>
          <div style={{ padding: '16px', flex: 1 }}>
            {layout.rightSlot === 'reader' && <p>📄 论文阅读区 (原文/粗读/精读/画布)</p>}
            {layout.rightSlot === 'note' && <p>📝 独立笔记区 (Tiptap AST)</p>}
            {layout.rightSlot === 'browser' && <p>🌐 内嵌原生网页容器宿主 (WebContentsView 对齐)</p>}
          </div>
        </div>
      </div>

      {/* 模态确认框 (用于验证遮挡防线) */}
      {layout.isModalOpen && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.45)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
          }}
        >
          <div
            style={{
              width: '360px',
              padding: '24px',
              backgroundColor: '#ffffff',
              borderRadius: '8px',
              boxShadow: '0 8px 24px rgba(0,0,0,0.2)',
            }}
          >
            <h3 style={{ marginTop: 0 }}>操作确认提示</h3>
            <p style={{ color: '#555', fontSize: '13px' }}>
              此弹窗激活时，主进程 NativeViewHost 必须将原生网页隐藏，防止原生窗口覆盖本弹窗！
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '16px' }}>
              <button type="button" onClick={() => toggleModal(false)}>
                确认并关闭
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
