/**
 * ReaderContainer (UI-04 企业级四模式阅读容器)
 *
 * 契约规范：
 * 1. 四个阅读模式（原文、粗读、精读、画布）统一于 40px 高度顶栏网格
 * 2. 真实受控模式切换，未提供的槽位诚实显示空态卡片，不伪造生成按钮
 * 3. 核心原创原则：原文槽位（original）在切换到其他模式时始终保持挂载（仅 hidden 隐藏），
 *    确保 PDF 阅读视口、当前页码、缩放比例以及未保存文本不丢失
 */
import type { ReactNode } from "react";
import type { ReadingMode } from "../../shared/workspace-api";
import "./reader.css";

export interface ReaderContainerProps {
  mode: ReadingMode;
  onModeChange: (mode: ReadingMode) => void;
  original: ReactNode;
  skim?: ReactNode;
  deep?: ReactNode;
  canvas?: ReactNode;
}

const MODES: Array<{ mode: ReadingMode; label: string; hint: string }> = [
  { mode: "original", label: "原文", hint: "PDF 原文与页码、缩放" },
  { mode: "skim", label: "粗读", hint: "粗读分析槽位" },
  { mode: "deep", label: "精读", hint: "精读分析槽位" },
  { mode: "canvas", label: "画布", hint: "语义画布槽位" },
];

export function ReaderContainer({
  mode,
  onModeChange,
  original,
  skim,
  deep,
  canvas,
}: ReaderContainerProps) {
  const slots: Record<ReadingMode, ReactNode | undefined> = {
    original,
    skim,
    deep,
    canvas,
  };
  const activeSlot = slots[mode];

  return (
    <div className="reader-container" data-testid="reader-container" data-mode={mode}>
      <header className="reader-header" role="region" aria-label="阅读模式控制">
        <div className="reader-modes" role="tablist" aria-label="阅读模式">
          {MODES.map((entry) => {
            const isSelected = mode === entry.mode;
            return (
              <button
                key={entry.mode}
                type="button"
                role="tab"
                title={entry.hint}
                aria-selected={isSelected}
                className={`reader-mode-tab ${isSelected ? "is-active" : ""}`}
                data-testid={`reader-mode-${entry.mode}`}
                onClick={() => onModeChange(entry.mode)}
              >
                {entry.label}
              </button>
            );
          })}
        </div>
      </header>

      <div className="reader-stage">
        {MODES.map((entry) => {
          const slot = slots[entry.mode];
          if (!slot) return null;
          const active = mode === entry.mode;
          /*
           * 所有已传入槽位保持挂载，仅在非激活时使用 hidden 隐藏。
           * 卸载将导致 PDF 视口与未保存分析丢失，保持挂载是阅读器稳定性的关键契约。
           */
          return (
            <section
              key={entry.mode}
              className="reader-slot"
              data-testid={`reader-slot-${entry.mode}`}
              data-active={active ? "true" : "false"}
              hidden={!active}
              aria-hidden={!active}
            >
              {slot}
            </section>
          );
        })}

        {activeSlot ? null : (
          <div className="reader-empty" role="status" data-testid="reader-slot-empty">
            <div className="reader-empty-card">
              <h3 className="reader-empty-title">
                {MODES.find((m) => m.mode === mode)?.label ?? mode}模式尚未提供内容
              </h3>
              <p className="reader-empty-desc">
                本模式的分析尚未添加。PaperBus 不会自动生成分析，也不提供占位按钮冒充已生成；
                请先添加内容，或保留此空态。
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default ReaderContainer;
