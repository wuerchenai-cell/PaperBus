import React, { useState, useRef, useEffect, useCallback, type ReactNode } from "react";
import "./layout.css";

export interface LayoutShellProps {
  left: ReactNode;
  right: ReactNode;
  initialRatio?: number;
  onRatioChange?: (ratio: number) => void;
}

const MIN_RATIO = 0.2;
const MAX_RATIO = 0.8;
const DEFAULT_RATIO = 0.5;

function clampRatio(val: number): number {
  return Math.max(MIN_RATIO, Math.min(MAX_RATIO, Math.round(val * 1000) / 1000));
}

/**
 * LayoutShell
 * 自由双区连续可调布局外壳：
 * 1. 默认 50:50 双槽比例，支持连续拖动调节（限制在 20% ~ 80% 之间）
 * 2. 防双重 DPI 缩放：严格采用容器相对百分比，不乘 devicePixelRatio
 * 3. 完整的键盘无障碍控制 (ArrowLeft/Right, PageUp/Down, Home/End)
 * 4. 支持快捷重置、左右互换与聚焦放大还原
 */
export const LayoutShell: React.FC<LayoutShellProps> = ({
  left,
  right,
  initialRatio = DEFAULT_RATIO,
  onRatioChange,
}) => {
  const [ratio, setRatio] = useState<number>(() => clampRatio(initialRatio));
  const [isResizing, setIsResizing] = useState<boolean>(false);
  const [isSwapped, setIsSwapped] = useState<boolean>(false);
  const [focusedSide, setFocusedSide] = useState<"left" | "right" | null>(null);
  const [savedRatio, setSavedRatio] = useState<number>(() => clampRatio(initialRatio));

  const containerRef = useRef<HTMLDivElement>(null);
  const splitterRef = useRef<HTMLDivElement>(null);

  // 同步外部 initialRatio 变更
  useEffect(() => {
    if (typeof initialRatio === "number" && !isNaN(initialRatio)) {
      const clamped = clampRatio(initialRatio);
      setRatio(clamped);
      setSavedRatio(clamped);
    }
  }, [initialRatio]);

  const updateRatio = useCallback(
    (newRatio: number) => {
      const clamped = clampRatio(newRatio);
      setRatio(clamped);
      setFocusedSide(null);
      onRatioChange?.(clamped);
    },
    [onRatioChange]
  );

  // 1. 连续鼠标拖动调节
  const handleMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    if (!containerRef.current) return;
    setIsResizing(true);

    const onMouseMove = (moveEvent: MouseEvent) => {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      if (rect.width <= 0) return;

      const relativeX = moveEvent.clientX - rect.left;
      const computedRatio = relativeX / rect.width;
      updateRatio(computedRatio);
    };

    const onMouseUp = () => {
      setIsResizing(false);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      // 聚焦回分隔条，确保键盘焦点链不丢失
      splitterRef.current?.focus();
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  };

  // 2. 键盘无障碍调节
  const handleKeyDown = (e: React.KeyboardEvent) => {
    let delta = 0;
    if (e.key === "ArrowLeft") delta = -0.02;
    else if (e.key === "ArrowRight") delta = 0.02;
    else if (e.key === "PageDown") delta = -0.05;
    else if (e.key === "PageUp") delta = 0.05;
    else if (e.key === "Home") {
      e.preventDefault();
      updateRatio(MIN_RATIO);
      return;
    } else if (e.key === "End") {
      e.preventDefault();
      updateRatio(MAX_RATIO);
      return;
    }

    if (delta !== 0) {
      e.preventDefault();
      updateRatio(ratio + delta);
    }
  };

  // 3. 重置 50:50 (双击或按钮)
  const handleDoubleClickSplitter = () => {
    updateRatio(DEFAULT_RATIO);
  };

  // 4. 左右区互换 (Swap)
  const handleToggleSwap = () => {
    setIsSwapped((prev) => !prev);
  };

  // 5. 聚焦放大 / 还原
  const handleToggleFocus = (side: "left" | "right") => {
    if (focusedSide === side) {
      // 还原
      setFocusedSide(null);
      setRatio(savedRatio);
      onRatioChange?.(savedRatio);
    } else {
      // 聚焦
      setSavedRatio(ratio);
      setFocusedSide(side);
      const targetRatio = side === "left" ? 0.95 : 0.05;
      setRatio(targetRatio);
      onRatioChange?.(targetRatio);
    }
  };

  // 计算渲染内容
  const leftContent = isSwapped ? right : left;
  const rightContent = isSwapped ? left : right;

  // 根据当前 ratio 确定宽度百分比
  const leftPercent = Math.round(ratio * 1000) / 10;
  const rightPercent = Math.round((1 - ratio) * 1000) / 10;

  return (
    <div
      ref={containerRef}
      className={`layout-shell-container ${isResizing ? "is-resizing" : ""}`}
      data-testid="layout-shell"
    >
      <div
        className="layout-slot layout-slot-left"
        style={{ width: `${leftPercent}%` }}
        data-testid="layout-slot-left"
      >
        {leftContent}
      </div>

      <div
        ref={splitterRef}
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-valuenow={Math.round(ratio * 100)}
        aria-valuemin={20}
        aria-valuemax={80}
        aria-label="双区布局调节分隔条"
        className={`layout-splitter ${isResizing ? "is-active" : ""}`}
        onMouseDown={handleMouseDown}
        onKeyDown={handleKeyDown}
        onDoubleClick={handleDoubleClickSplitter}
        title="拖动调整比例，双击恢复 50:50，支持方向键微调"
        data-testid="layout-splitter"
      >
        <div className="layout-splitter-handle" />
      </div>

      <div
        className="layout-slot layout-slot-right"
        style={{ width: `${rightPercent}%` }}
        data-testid="layout-slot-right"
      >
        {rightContent}
      </div>

      <aside className="layout-toolbar-mini" aria-label="布局快捷控制">
        <button
          type="button"
          className="layout-btn-mini"
          onClick={handleDoubleClickSplitter}
          title="恢复 50:50 对称布局"
        >
          50:50
        </button>
        <button
          type="button"
          className="layout-btn-mini"
          onClick={handleToggleSwap}
          title="左右区域互换"
        >
          互换
        </button>
        <button
          type="button"
          className="layout-btn-mini"
          onClick={() => handleToggleFocus("left")}
          title="左侧聚焦或还原"
        >
          {focusedSide === "left" ? "还原" : "聚焦左"}
        </button>
      </aside>
    </div>
  );
};
