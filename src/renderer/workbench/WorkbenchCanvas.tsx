import {LIBRARY_RESOURCE_MIME,parseLibraryDrag} from '../library/ResourceLibrarySession';
import {RetainedSourceContent} from './RetainedSourceContent';
import {RetainedToolPortal,returnRetainedToolsFrom} from './RetainedToolPortal';
import {PersistentToolSlot,CanvasToolInputContext,type ToolSlotEvents} from './PersistentTools';
import {ProtectedToolContent} from '../recovery/ReadingErrorBoundary';
import type{CanvasShortcuts}from'../../shared/canvas-shortcuts';
import {canvasKeyAction} from './canvas-keyboard';
import{readingTarget}from'./reading-target';
import {CanvasNavigation} from './CanvasNavigation';
import type {ResourceOpenRequest} from '../../shared/reading-package-api';
import{MAP_DRAG_MIME}from'../artifacts/map-placement';
import {useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  MiniMap,
  NodeResizer,
  useReactFlow,
  type Node,
  type NodeProps,
  type NodeChange,
} from '@xyflow/react';
import type {ResourceRef, ToolViewInstance, ViewCommand, WorkspaceDocument} from '../../shared/workspace';
import {dropToolAt} from './placement';
import {rectChanges,snapCanvasRect,placeWithoutOverlap,type AlignmentGuides} from './canvas-geometry';
import{HtmlMetadataSchema}from'../../shared/html-artifact-api';
import{htmlResourceView}from'../artifacts/html-view';
import {WorkbenchIcon} from './WorkbenchIcons';
import '@xyflow/react/dist/style.css';

export interface CanvasGroup {
  id: string;
  title: string;
  color?: string;
  viewIds: string[];
  collapsed?: boolean;
}

const GROUP_COLORS = ['#6474df', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#06b6d4'];

function extractGroups(instances: readonly ToolViewInstance[]): CanvasGroup[] {
  const groupMap = new Map<string, CanvasGroup>();
  for (const inst of instances) {
    const ls = typeof inst.local_state === 'object' && inst.local_state ? (inst.local_state as Record<string, unknown>) : null;
    const gid = typeof ls?.group_id === 'string' ? ls.group_id : null;
    if (!gid) continue;
    const existing = groupMap.get(gid);
    if (existing) {
      existing.viewIds.push(inst.view_id);
    } else {
      groupMap.set(gid, {
        id: gid,
        title: typeof ls?.group_title === 'string' ? ls.group_title : `分组 ${groupMap.size + 1}`,
        color: typeof ls?.group_color === 'string' ? ls.group_color : '#6474df',
        viewIds: [inst.view_id],
        collapsed: Boolean(ls?.group_collapsed),
      });
    }
  }
  return Array.from(groupMap.values());
}

function calculateGroupBounds(instances: readonly ToolViewInstance[], viewIds: string[], padding = 20) {
  const members = instances.filter(v => viewIds.includes(v.view_id));
  if (!members.length) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const m of members) {
    minX = Math.min(minX, m.rect.x);
    minY = Math.min(minY, m.rect.y);
    maxX = Math.max(maxX, m.rect.x + m.rect.width);
    maxY = Math.max(maxY, m.rect.y + m.rect.height);
  }
  return {
    x: minX - padding,
    y: minY - padding - 36,
    width: maxX - minX + padding * 2,
    height: maxY - minY + padding * 2 + 36,
  };
}

type ToolNodeData = {
  view: ToolViewInstance;
  title: string;
  renderTool: (view: ToolViewInstance) => ReactNode;
  onClose: () => void;
  onFocus: (viewId: string) => void;
  isFocused: boolean;
  focusHost: HTMLDivElement | null;
  group?: CanvasGroup | null;
};
type ToolNodeType = Node<ToolNodeData, 'tool'>;

function ToolNode({data, selected}: NodeProps<ToolNodeType>) {
  const {view, title, renderTool, onClose, onFocus, isFocused, focusHost, group} = data;
  const canvasInput=useContext(CanvasToolInputContext),flow=useReactFlow();
  const activate=useCallback(()=>{
    if(flow.getNode(view.view_id)?.selected)return;
    flow.setNodes(nodes=>nodes.map(node=>({...node,selected:node.id===view.view_id})));
  },[flow,view.view_id]);
  const slotEvents=useMemo(()=>({...canvasInput,activate}),[canvasInput,activate]);
  return (
    <div
      className={`wb-window${selected ? ' is-selected' : ''}${isFocused ? ' is-focused' : ''}`}
      data-canvas-view={view.view_id}
      data-testid={`tool-card-${view.view_id}`}
    >
      <NodeResizer minWidth={360} minHeight={280} isVisible={selected && !isFocused} color="#697be5" />
      <div className="wb-window-title" onDoubleClick={event=>{if((event.target as Element).closest('button'))return;event.stopPropagation();onFocus(view.view_id);}}>
        <span className={'wb-type-badge wb-type-' + view.tool_type}>
          <WorkbenchIcon name={view.tool_type} size={15} />
        </span>
        <span className="wb-window-name">{title}</span>
        {group && (
          <span
            className="wb-window-group-tag"
            data-testid={`card-group-tag-${view.view_id}`}
            style={{
              color: group.color || '#6474df',
              borderColor: `${group.color || '#6474df'}44`,
              backgroundColor: `${group.color || '#6474df'}14`,
            }}
          >
            {group.title}
          </span>
        )}
        <span className="wb-view-tag">独立视图</span>
        <button
          type="button"
          className="wb-window-focus-btn nodrag"
          aria-label={`聚焦视图 ${view.view_id}`}
          title="全屏聚焦 (Focus)"
          data-testid={`focus-btn-${view.view_id}`}
          onClick={e => {
            e.stopPropagation();
            onFocus(view.view_id);
          }}
        >
          <WorkbenchIcon name="expand" size={13} />
        </button>
        <button
          type="button"
          className="nodrag"
          aria-label={`关闭画布视图 ${view.view_id}`}
          title="关闭视图"
          data-testid={`close-btn-${view.view_id}`}
          onClick={e => {
            e.stopPropagation();
            onClose();
          }}
        >
          <WorkbenchIcon name="close" size={14} />
        </button>
      </div>
      <div className="wb-window-body nodrag nowheel nopan">
        <RetainedToolPortal id={view.view_id} target={isFocused?focusHost:null} placeholder={isFocused ? (
          <div className="wb-window-focused-placeholder" data-testid={`focused-placeholder-${view.view_id}`}>
            <span className="wb-live-dot" />
            <p>视图正在主画布全屏聚焦</p>
            <small>可在全屏顶部随时返回</small>
          </div>
        ) : null}>
          <PersistentToolSlot viewId={view.view_id} events={slotEvents}>
            <ProtectedToolContent key={view.view_id} surface={view.tool_type} render={()=><RetainedSourceContent defer={view.tool_type==='pdf'||view.tool_type==='image'}>{()=>renderTool(view)}</RetainedSourceContent>}/>
          </PersistentToolSlot>
        </RetainedToolPortal>
      </div>
    </div>
  );
}

type GroupClusterData = {
  group: CanvasGroup;
  rect: { x: number; y: number; width: number; height: number };
  onToggleCollapse: (groupId: string) => void;
  onRemoveGroup: (groupId: string) => void;
};
type GroupClusterNodeType = Node<GroupClusterData, 'groupCluster'>;

function GroupClusterNodeComponent({data}: NodeProps<GroupClusterNodeType>) {
  const {group, onToggleCollapse, onRemoveGroup} = data;
  const color = group.color || '#6474df';
  return (
    <div
      className="wb-group-cluster"
      data-testid={`group-cluster-${group.id}`}
      style={{
        width: '100%',
        height: '100%',
        borderColor: `${color}66`,
        backgroundColor: `${color}08`,
      }}
    >
      <div className="wb-group-header nodrag" style={{backgroundColor: `${color}14`, borderBottomColor: `${color}33`}}>
        <span className="wb-group-dot" style={{backgroundColor: color}} />
        <strong className="wb-group-title" data-testid={`group-title-${group.id}`}>{group.title}</strong>
        <span className="wb-group-count">{group.viewIds.length} 项</span>
        <div className="wb-group-actions">
          <button
            type="button"
            data-testid={`group-toggle-collapse-${group.id}`}
            title={group.collapsed ? '展开组内卡片' : '折叠组内卡片'}
            onClick={() => onToggleCollapse(group.id)}
          >
            {group.collapsed ? '展开' : '折叠'}
          </button>
          <button
            type="button"
            data-testid={`group-ungroup-btn-${group.id}`}
            title="解散分组"
            onClick={() => onRemoveGroup(group.id)}
          >
            解散
          </button>
        </div>
      </div>
    </div>
  );
}

const nodeTypes = {
  tool: ToolNode,
  groupCluster: GroupClusterNodeComponent,
};

interface Props {
  emptyContent?:ReactNode;
  currentViewId?:string|null;onActiveViewChange?:(id:string)=>void;onChooseReading?:()=>void;
  shortcuts?:CanvasShortcuts;
  onHistory?:(direction:'undo'|'redo')=>void;canUndo?:boolean;canRedo?:boolean;
  workspace: WorkspaceDocument;
  onCommand: (action: ViewCommand) => void;
  renderTool: (view: ToolViewInstance) => ReactNode;
  titleFor: (view: ToolViewInstance) => string;
  resource?: ResourceRef;
  onPlace: (view: ToolViewInstance) => void;
  onMapDrop?: (ticket:string,point:{x:number;y:number})=>void;
  onLibraryDrop?: (request:ResourceOpenRequest)=>void;
  onFilesDropRejected?: (message:string)=>void;
  onFilesDrop?: (files:File[],canvasPoint:{x:number;y:number},directory:boolean)=>void;
}

function Surface({emptyContent,currentViewId,onActiveViewChange,onChooseReading,shortcuts,onHistory,canUndo,canRedo,workspace, onCommand, renderTool, titleFor, resource, onPlace, onMapDrop, onLibraryDrop, onFilesDrop, onFilesDropRejected}: Props) {
  const flow = useReactFlow<ToolNodeType | GroupClusterNodeType>();
  const [paletteDragging,setPaletteDragging]=useState(false);
  useEffect(()=>{
    const start=(event:DragEvent)=>{const types=event.dataTransfer?.types??[];if(types.includes('Files')||types.includes(LIBRARY_RESOURCE_MIME)||types.includes('application/x-paperbus-tool')||types.includes('application/x-paperbus-html-artifact')||types.includes(MAP_DRAG_MIME))setPaletteDragging(true);};
    const end=()=>setPaletteDragging(false);
    document.addEventListener('dragstart',start);document.addEventListener('dragenter',start,true);document.addEventListener('dragend',end,true);document.addEventListener('drop',end,true);
    return()=>{document.removeEventListener('dragstart',start);document.removeEventListener('dragenter',start,true);document.removeEventListener('dragend',end,true);document.removeEventListener('drop',end,true);};
  },[]);
  // Browser sessions retain their persisted identity, but live outside this
  // spatial surface. They must never expand fit/group/snap bounds.
  const canvasViews = useMemo(() => workspace.view_instances.filter(view => view.tool_type !== 'web'), [workspace.view_instances]);
  const [selectedIds, setSelected] = useState<string[]>([]);
  const selected = useMemo(() => selectedIds.filter(id => canvasViews.some(view => view.view_id === id)), [selectedIds, canvasViews]);
  useEffect(()=>{if(selected.length===1)onActiveViewChange?.(selected[0]);},[selected,onActiveViewChange]);
  const [chooseReading,setChooseReading]=useState(false);
  const target=readingTarget(canvasViews,currentViewId,selected);
  const [zoom, setZoom] = useState(workspace.viewport.zoom);
  const canvasElement=useRef<HTMLDivElement>(null);
  const [snapEnabled,setSnapEnabled]=useState(true),[guides,setGuides]=useState<AlignmentGuides>({});
  const snapBypass=useRef(false),suppressContextUntil=useRef(0);
  const rightPan=useRef<{pointerId:number;startX:number;startY:number;viewport:WorkspaceDocument['viewport'];active:boolean;latest:WorkspaceDocument['viewport']}|null>(null);
  const moving=useRef(false);
  useEffect(()=>{
    const key=(event:KeyboardEvent)=>{snapBypass.current=event.altKey;};
    const move=(event:PointerEvent)=>{const pan=rightPan.current;if(!pan||event.pointerId!==pan.pointerId)return;const dx=event.clientX-pan.startX,dy=event.clientY-pan.startY;if(!pan.active&&Math.hypot(dx,dy)<6)return;pan.active=true;moving.current=true;suppressContextUntil.current=Date.now()+800;event.preventDefault();event.stopPropagation();pan.latest={...pan.viewport,x:pan.viewport.x+dx,y:pan.viewport.y+dy};void flow.setViewport(pan.latest,{duration:0});};
    const end=(event:PointerEvent)=>{const pan=rightPan.current;if(!pan||event.pointerId!==pan.pointerId)return;rightPan.current=null;if(!pan.active)return;event.preventDefault();event.stopPropagation();moving.current=false;suppressContextUntil.current=Date.now()+800;onCommand({type:'SetViewport',viewport:pan.latest});};
    const blur=()=>{snapBypass.current=false;const pan=rightPan.current;rightPan.current=null;if(pan?.active){moving.current=false;onCommand({type:'SetViewport',viewport:pan.latest});}};
    window.addEventListener('keydown',key,true);window.addEventListener('keyup',key,true);window.addEventListener('pointermove',move,true);window.addEventListener('pointerup',end,true);window.addEventListener('pointercancel',end,true);window.addEventListener('blur',blur);
    return()=>{window.removeEventListener('keydown',key,true);window.removeEventListener('keyup',key,true);window.removeEventListener('pointermove',move,true);window.removeEventListener('pointerup',end,true);window.removeEventListener('pointercancel',end,true);window.removeEventListener('blur',blur);};
  },[flow,onCommand]);
  useEffect(()=>{
    if(moving.current)return;
    const current=flow.getViewport(),next=workspace.viewport;
    if(Math.abs(current.x-next.x)>.01||Math.abs(current.y-next.y)>.01||Math.abs(current.zoom-next.zoom)>.00001)void flow.setViewport(next,{duration:0});
  },[flow,workspace.viewport.x,workspace.viewport.y,workspace.viewport.zoom]);

  const groups = useMemo(() => extractGroups(canvasViews), [canvasViews]);
  const focusedView = useMemo(
    () => (workspace.presentation === 'focus' ? canvasViews.find(v => v.view_id === workspace.focus_view_id) ?? null : null),
    [workspace.presentation, canvasViews, workspace.focus_view_id]
  );
  const isFocusMode = Boolean(focusedView);
  const [focusHost,setFocusHost]=useState<HTMLDivElement|null>(null);
  const previousFocusHost=useRef<HTMLDivElement|null>(null);
  const captureFocusHost=useCallback((element:HTMLDivElement|null)=>{
    if(!element&&previousFocusHost.current)returnRetainedToolsFrom(previousFocusHost.current);
    previousFocusHost.current=element;setFocusHost(element);
  },[]);

  // Group removal: dispatches UpdateViewState clearing group attributes
  const handleRemoveGroup = useCallback(
    (groupId: string) => {
      const targetGroup = groups.find(g => g.id === groupId);
      if (!targetGroup) return;
      for (const vid of targetGroup.viewIds) {
        const view = canvasViews.find(v => v.view_id === vid);
        if (!view) continue;
        const currentLs = typeof view.local_state === 'object' && view.local_state ? {...(view.local_state as Record<string, unknown>)} : {};
        delete currentLs.group_id;
        delete currentLs.group_title;
        delete currentLs.group_color;
        delete currentLs.group_collapsed;
        delete currentLs.uncollapsed_rect;
        onCommand({type: 'UpdateViewState', view_id: vid, local_state: currentLs});
      }
    },
    [groups, canvasViews, onCommand]
  );

  // Group collapse/expand: dispatches SetCanvasRect and UpdateViewState
  const handleToggleCollapse = useCallback(
    (groupId: string) => {
      const targetGroup = groups.find(g => g.id === groupId);
      if (!targetGroup) return;
      const willCollapse = !targetGroup.collapsed;
      const members = canvasViews.filter(v => targetGroup.viewIds.includes(v.view_id));
      if (!members.length) return;

      const bounds = calculateGroupBounds(canvasViews, targetGroup.viewIds);
      if (!bounds) return;

      for (let i = 0; i < members.length; i++) {
        const m = members[i];
        const currentLs = typeof m.local_state === 'object' && m.local_state ? {...(m.local_state as Record<string, unknown>)} : {};
        if (willCollapse) {
          currentLs.uncollapsed_rect = m.rect;
          currentLs.group_collapsed = true;
          onCommand({type: 'UpdateViewState', view_id: m.view_id, local_state: currentLs});
          // Stack collapsed cards inside group header area
          onCommand({
            type: 'SetCanvasRect',
            view_id: m.view_id,
            rect: {
              x: bounds.x + 20 + i * 35,
              y: bounds.y + 45,
              width: Math.min(360, m.rect.width),
              height: 140,
            },
          });
        } else {
          const savedRect = currentLs.uncollapsed_rect as ToolViewInstance['rect'] | undefined;
          currentLs.group_collapsed = false;
          delete currentLs.uncollapsed_rect;
          onCommand({type: 'UpdateViewState', view_id: m.view_id, local_state: currentLs});
          if (savedRect) {
            onCommand({type: 'SetCanvasRect', view_id: m.view_id, rect: savedRect});
          }
        }
      }
    },
    [groups, canvasViews, onCommand]
  );

  // Focus navigation handlers
  const handleFocusView = useCallback(
    (viewId: string) => {
      onActiveViewChange?.(viewId);
      onCommand({type: 'SetPresentation', presentation: 'focus', focus_view_id: viewId});
    },
    [onCommand,onActiveViewChange]
  );

  const handleExitFocus = useCallback(() => {
    onCommand({type: 'SetPresentation', presentation: 'canvas', focus_view_id: null});
  }, [onCommand]);

  // Keyboard Escape listener to exit focus mode
  useEffect(() => {
    if (!isFocusMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape'&&!e.defaultPrevented&&!e.isComposing&&!(e.target instanceof Element&&e.target.closest('input,textarea,select,[contenteditable],[role="dialog"],[role="alertdialog"],[role="menu"]'))) {
        handleExitFocus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFocusMode, handleExitFocus]);

  // Alignment operations for multi-selected cards
  const selectedViews = useMemo(
    () => canvasViews.filter(v => selected.includes(v.view_id)),
    [canvasViews, selected]
  );

  const alignLeft = useCallback(() => {
    if (selectedViews.length < 2) return;
    const minX = Math.min(...selectedViews.map(v => v.rect.x));
    for (const v of selectedViews) {
      if (v.rect.x !== minX) {
        onCommand({type: 'SetCanvasRect', view_id: v.view_id, rect: {...v.rect, x: minX}});
      }
    }
  }, [selectedViews, onCommand]);

  const alignTop = useCallback(() => {
    if (selectedViews.length < 2) return;
    const minY = Math.min(...selectedViews.map(v => v.rect.y));
    for (const v of selectedViews) {
      if (v.rect.y !== minY) {
        onCommand({type: 'SetCanvasRect', view_id: v.view_id, rect: {...v.rect, y: minY}});
      }
    }
  }, [selectedViews, onCommand]);

  const distributeHorizontal = useCallback(() => {
    if (selectedViews.length < 2) return;
    const sorted = [...selectedViews].sort((a, b) => a.rect.x - b.rect.x);
    if (sorted.length === 2) {
      const gap = 30;
      onCommand({type: 'SetCanvasRect', view_id: sorted[1].view_id, rect: {...sorted[1].rect, x: sorted[0].rect.x + sorted[0].rect.width + gap}});
      return;
    }
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const totalSpan = last.rect.x - first.rect.x;
    const step = totalSpan / (sorted.length - 1);
    for (let i = 1; i < sorted.length - 1; i++) {
      onCommand({type: 'SetCanvasRect', view_id: sorted[i].view_id, rect: {...sorted[i].rect, x: Math.round(first.rect.x + i * step)}});
    }
  }, [selectedViews, onCommand]);

  const distributeVertical = useCallback(() => {
    if (selectedViews.length < 2) return;
    const sorted = [...selectedViews].sort((a, b) => a.rect.y - b.rect.y);
    if (sorted.length === 2) {
      const gap = 30;
      onCommand({type: 'SetCanvasRect', view_id: sorted[1].view_id, rect: {...sorted[1].rect, y: sorted[0].rect.y + sorted[0].rect.height + gap}});
      return;
    }
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const totalSpan = last.rect.y - first.rect.y;
    const step = totalSpan / (sorted.length - 1);
    for (let i = 1; i < sorted.length - 1; i++) {
      onCommand({type: 'SetCanvasRect', view_id: sorted[i].view_id, rect: {...sorted[i].rect, y: Math.round(first.rect.y + i * step)}});
    }
  }, [selectedViews, onCommand]);

  const createGroupFromSelection = useCallback(() => {
    if (selectedViews.length < 2) return;
    const newGid = 'grp_' + crypto.randomUUID().replaceAll('-', '').slice(0, 8);
    const title = `文献对比组 ${groups.length + 1}`;
    const color = GROUP_COLORS[groups.length % GROUP_COLORS.length];
    for (const v of selectedViews) {
      const currentLs = typeof v.local_state === 'object' && v.local_state ? {...(v.local_state as Record<string, unknown>)} : {};
      currentLs.group_id = newGid;
      currentLs.group_title = title;
      currentLs.group_color = color;
      onCommand({type: 'UpdateViewState', view_id: v.view_id, local_state: currentLs});
    }
    setSelected([]);
  }, [selectedViews, groups.length, onCommand]);

  // Construct React Flow nodes
  const groupNodes = useMemo(() => {
    return groups
      .map(g => {
        const bounds = calculateGroupBounds(canvasViews, g.viewIds);
        if (!bounds) return null;
        return {
          id: `cluster_${g.id}`,
          type: 'groupCluster' as const,
          position: {x: bounds.x, y: bounds.y},
          width: bounds.width,
          height: bounds.height,
          style: {
            width: bounds.width,
            height: bounds.height,
            zIndex: 0,
          },
          selectable: false,
          draggable: false,
          data: {
            group: g,
            rect: bounds,
            onToggleCollapse: handleToggleCollapse,
            onRemoveGroup: handleRemoveGroup,
          },
        };
      })
      .filter((n): n is NonNullable<typeof n> => n !== null);
  }, [groups, canvasViews, handleToggleCollapse, handleRemoveGroup]);

  const toolNodes = useMemo(
    () =>
      canvasViews.map(view => {
        const memberGroup = groups.find(g => g.viewIds.includes(view.view_id));
        const isFocused = isFocusMode && workspace.focus_view_id === view.view_id;
        return {
          id: view.view_id,
          type: 'tool' as const,
          position: {x: view.rect.x, y: view.rect.y},
          // Controlled nodes are rebuilt for state/callback updates. CSS alone
          // loses the library's measured size and may hide a same-size node.
          width: view.rect.width,
          height: view.rect.height,
          // NodeResizer reads measured (not width/height) at each drag start.
          // Controlled reconstruction must not reset that starting geometry.
          measured: {width:view.rect.width,height:view.rect.height},
          style: {width: view.rect.width, height: view.rect.height, zIndex: view.z_order ?? 1},
          dragHandle: '.wb-window-title',
          selected: selected.includes(view.view_id),
          data: {
            view,
            title: titleFor(view),
            renderTool,
            onClose: () => onCommand({type: 'RemoveView', view_id: view.view_id}),
            onFocus: handleFocusView,
            isFocused,
            focusHost,
            group: memberGroup,
          },
        };
      }),
    [canvasViews, workspace.focus_view_id, isFocusMode, focusHost, selected, groups, renderTool, titleFor, onCommand, handleFocusView]
  );

  const allNodes = useMemo(() => [...groupNodes, ...toolNodes], [groupNodes, toolNodes]);

  function changes(list: NodeChange<ToolNodeType | GroupClusterNodeType>[]) {
    const rects = rectChanges(canvasViews,list);
    const multiple=selected.length>1||list.filter(change=>change.type==='position'&&change.position).length>1;
    for (const change of list) {
      if (!('id' in change)) continue;
      const view = canvasViews.find(v => v.view_id === change.id);
      if (!view) continue;
      if (change.type === 'select') {
        setSelected(current => (change.selected ? [...new Set([...current, change.id])] : current.filter(id => id !== change.id)));
      } else if (change.type === 'position' && change.position && typeof change.dragging==='boolean' && !multiple) {
        const snapped=snapCanvasRect(rects.get(view.view_id)??view.rect,canvasViews.filter(v=>v.view_id!==view.view_id).map(v=>v.rect),flow.getViewport().zoom,!snapEnabled||snapBypass.current);
        rects.set(view.view_id,snapped.rect);setGuides(change.dragging?snapped.guides:{});
      } else if (change.type==='position'&&change.dragging===false) {
        setGuides({});
      }
    }
    for (const [id, rect] of rects) {
      onCommand({type: 'SetCanvasRect', view_id: id, rect});
    }
  }

  const inputEvents:ToolSlotEvents={
    pointerDown:event=>{const el=event.target as Element;snapBypass.current=event.altKey;if(event.button===2&&!isFocusMode&&el.closest('.pdf-tool')&&!el.closest('button,input,textarea,select,[contenteditable],iframe,webview,.reading-map-root,.pb-ai-map-reader')&&el.closest('.pdf-tool')?.getAttribute('data-mode')!=='canvas'){const viewport=flow.getViewport();rightPan.current={pointerId:event.pointerId,startX:event.clientX,startY:event.clientY,viewport:{...workspace.viewport,...viewport},latest:{...workspace.viewport,...viewport},active:false};}if(!el.closest('button,input,textarea,select,[contenteditable],.wb-window-body,.wb-focus-content'))canvasElement.current?.focus({preventScroll:true});},
    mouseMove:event=>{snapBypass.current=event.altKey;},
    contextMenu:event=>{if(rightPan.current?.active||Date.now()<suppressContextUntil.current){event.preventDefault();event.stopPropagation();}},
    keyDown:event=>{
        if(event.defaultPrevented)return;
        const action=canvasKeyAction(event.nativeEvent,shortcuts);if(!action)return;
        if(action==='undo'||action==='redo'){event.preventDefault();onHistory?.(action);return;}
        if(action==='focus'){event.preventDefault();if(target)handleFocusView(target);else{setChooseReading(true);onChooseReading?.();}return;}
        if(action==='duplicate'){if(selected.length!==1)return;const original=workspace.view_instances.find(v=>v.view_id===selected[0]);if(!original||original.tool_type==='web')return;event.preventDefault();const copy=structuredClone(original);copy.view_id='view_'+crypto.randomUUID().replaceAll('-','');copy.rect={...copy.rect,x:copy.rect.x+32,y:copy.rect.y+32};copy.z_order=Math.max(0,...workspace.view_instances.map(v=>v.z_order))+1;onCommand({type:'OpenResourceView',view:copy});return;}
        if(action==='remove'){if(!selected.length)return;event.preventDefault();for(const id of selected)onCommand({type:'RemoveView',view_id:id});return;}
        event.preventDefault();
        if(action==='all'||action==='selected'){void flow.fitView({...(action==='selected'?{nodes:selected.map(id=>({id}))}:{}),duration:0});return;}
        if(action==='zoom-in')void flow.zoomIn({duration:0});else if(action==='zoom-out')void flow.zoomOut({duration:0});else void flow.zoomTo(1,{duration:0});
      },
    dragOver:e => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      },
    drop:e => {
        if(e.defaultPrevented)return;
        const libraryTicket=e.dataTransfer.getData(LIBRARY_RESOURCE_MIME);
        const mapRecognized=e.dataTransfer.types.includes(MAP_DRAG_MIME),mapTicket=e.dataTransfer.getData(MAP_DRAG_MIME);
        const kind = e.dataTransfer.getData('application/x-paperbus-tool');
        const html = e.dataTransfer.getData('application/x-paperbus-html-artifact');
        const hasFiles=e.dataTransfer.types.includes('Files')&&e.dataTransfer.files.length>0;
        if (!hasFiles && !libraryTicket && !mapRecognized && !mapTicket && !kind && !html) return;
        if(hasFiles&&e.target instanceof Element&&e.target.closest('input,textarea,[contenteditable="true"],.ProseMirror')){e.preventDefault();e.stopPropagation();onFilesDropRejected?.('请将文件拖到画布空白处导入；当前笔记内容保持。');return;}
        e.preventDefault();
        const rawClientX = typeof e.clientX === 'number' && Number.isFinite(e.clientX) ? e.clientX : 200;
        const rawClientY = typeof e.clientY === 'number' && Number.isFinite(e.clientY) ? e.clientY : 150;
        const screenPos = {x: rawClientX, y: rawClientY};
        let canvasPoint: {x:number;y:number};
        try {
          const point = flow.screenToFlowPosition(screenPos);
          if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) throw Error('Invalid canvas location');
          canvasPoint = point;
        } catch {
          onFilesDropRejected?.('画布落点尚未准备好，未放入任何内容；请稍后在画布内重新拖入，原文件和资料保持。');
          return;
        }
        const toCanvas = (_point: {x:number;y:number}) => canvasPoint;
        if(hasFiles){
          e.stopPropagation();
          if(!onFilesDrop){onFilesDropRejected?.('当前画布未接入文件导入，请使用“文件→导入资料”；原文件保持。');return;}
          let directory=false;
          try{directory=Array.from(e.dataTransfer.items??[]).some(item=>item.webkitGetAsEntry?.()?.isDirectory===true);}
          catch{onFilesDropRejected?.('无法确认拖入项目是否包含文件夹，未导入；请从文件菜单重新选择原文件。');return;}
          try{onFilesDrop(Array.from(e.dataTransfer.files),toCanvas(screenPos),directory);}
          catch{onFilesDropRejected?.('拖入资料未能开始，原件保持；请从文件菜单重试并核对导入回执。');}
          return;
        }
        if(libraryTicket){
          try{if(!onLibraryDrop)throw Error('Library entry unavailable');onLibraryDrop({...parseLibraryDrag(libraryTicket),canvasPoint:toCanvas(screenPos),intent:'new_view'});}
          catch{onFilesDropRejected?.('资料拖放票据无效或入口不可用，未能放入画布；原成果保持，请从资料库重新拖入。');}
          return;
        }
        if(mapRecognized||mapTicket){
          try{if(!onMapDrop)throw Error('Map entry unavailable');onMapDrop(mapTicket,toCanvas(screenPos));}
          catch{onFilesDropRejected?.('导图未能放入画布，原导图保持；请从资料库重新拖入。');}
          return;
        }
        if(html){
          try{const meta=HtmlMetadataSchema.parse(JSON.parse(html)),view=htmlResourceView(meta,toCanvas(screenPos));if(!e.altKey)view.rect=placeWithoutOverlap(view.rect,canvasViews);onPlace(view);}
          catch{onFilesDropRejected?.('HTML成果拖放内容无效或未能放置，原文件保持；请从资料库重新拖入。');}
          return;
        }
        try{const view=dropToolAt(kind,screenPos,toCanvas,kind==='pdf'?resource:undefined);if(!e.altKey)view.rect=placeWithoutOverlap(view.rect,canvasViews);onPlace(view);}
        catch{onFilesDropRejected?.('这个工具类型不支持或未能放置，未创建替代窗口；请从工具箱重新选择。');}
      }
  };
  return (
    <CanvasToolInputContext.Provider value={inputEvents}>
    <div ref={canvasElement}
      className={'wb-canvas-host'+(paletteDragging?' is-palette-dragging':'')}
      tabIndex={0}
      aria-label="自由画布；Delete移除所选窗口，K适应全部"
      onPointerDownCapture={inputEvents.pointerDown}
      onMouseMoveCapture={inputEvents.mouseMove}
      onContextMenuCapture={inputEvents.contextMenu}
      onKeyDown={inputEvents.keyDown}
      data-testid="free-tool-canvas"
      onDragOver={inputEvents.dragOver}
      onDrop={inputEvents.drop}
    >
      <ReactFlow<ToolNodeType | GroupClusterNodeType>
        nodes={allNodes}
        nodeTypes={nodeTypes}
        onNodesChange={changes}
        onNodeDragStart={event=>{snapBypass.current=event.altKey;}}
        onNodeDragStop={()=>setGuides({})}
        defaultViewport={workspace.viewport}
        minZoom={0.2}
        maxZoom={2}
        panOnDrag={[1, 2]}
        panActivationKeyCode="Space"
        selectionOnDrag
        zoomOnScroll
        zoomOnPinch
        deleteKeyCode={null}
        onMoveStart={()=>{moving.current=true;}}
        onMove={(_, viewport) => setZoom(viewport.zoom)}
        onMoveEnd={(_, viewport) => {if(rightPan.current?.active)return;moving.current=false;onCommand({type: 'SetViewport', viewport:{...workspace.viewport,...viewport}});}}
        ariaLabelConfig={{
          'controls.zoomIn.ariaLabel': '放大画布',
          'controls.zoomOut.ariaLabel': '缩小画布',
          'controls.fitView.ariaLabel': '显示全部工具',
        }}
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1.1} color="#cbd2df" />
        <MiniMap pannable zoomable nodeColor="#cdd6f5" maskColor="#f5f7fba8" />
      </ReactFlow>
      {!canvasViews.length&&!isFocusMode&&emptyContent&&<div className="wb-canvas-empty-content">{emptyContent}</div>}
      {(guides.x!==undefined||guides.y!==undefined)&&<div aria-hidden="true" data-testid="canvas-alignment-guides" style={{position:'absolute',inset:0,pointerEvents:'none',zIndex:8}}>{guides.x!==undefined&&<span style={{position:'absolute',left:guides.x*zoom+workspace.viewport.x,top:0,bottom:0,borderLeft:'1px dashed #6474df'}}/>}{guides.y!==undefined&&<span style={{position:'absolute',top:guides.y*zoom+workspace.viewport.y,left:0,right:0,borderTop:'1px dashed #6474df'}}/>}</div>}
      <button type="button" className="nodrag nowheel nopan" data-testid="canvas-snap-toggle" aria-pressed={snapEnabled} onClick={()=>{setSnapEnabled(value=>!value);setGuides({});}} title="边缘/中心轻吸附；按住Alt临时绕过" style={{position:'absolute',top:12,right:14,zIndex:9,border:'1px solid #dce3ed',borderRadius:5,background:'#fff',color:'#53648a',padding:'5px 9px',fontSize:11}}>轻吸附 {snapEnabled?'开':'关'} · Alt绕过</button>

      {/* Multi-Selection Batch Alignment & Grouping Toolbar */}
      {selected.length >= 2 && (
        <div className="wb-multiselect-bar" data-testid="multiselect-toolbar">
          <span className="wb-multiselect-label">已选 {selected.length} 个视图</span>
          <button type="button" onClick={alignLeft} title="所有选中卡片左边缘对齐">
            左对齐
          </button>
          <button type="button" onClick={alignTop} title="所有选中卡片顶部对齐">
            顶对齐
          </button>
          <button type="button" onClick={distributeHorizontal} title="水平等距排列">
            水平分布
          </button>
          <button type="button" onClick={distributeVertical} title="垂直等距排列">
            垂直分布
          </button>
          <button type="button" className="wb-btn-primary" onClick={createGroupFromSelection} title="将选中卡片合并为一个新分组">
            新建分组
          </button>
          <button type="button" onClick={() => setSelected([])} title="取消多选">
            取消选择
          </button>
        </div>
      )}

      {/* Full-screen Focus Mode Overlay (Lossless return, single editable instance) */}
      {isFocusMode && focusedView && (
        <div className="wb-focus-overlay" data-testid="focus-mode-overlay">
          <div className="wb-focus-bar">
            <div className="wb-focus-info">
              <span className={'wb-type-badge wb-type-' + focusedView.tool_type}>
                <WorkbenchIcon name={focusedView.tool_type} size={15} />
              </span>
              <strong title={titleFor(focusedView)}>{titleFor(focusedView)}</strong>
              <span className="wb-view-tag">全屏聚焦</span>

            </div>
            <button
              type="button"
              className="wb-focus-return-btn"
              data-testid="focus-header-return-btn"
              aria-label="退出全屏聚焦 (Esc)"
              title="退出全屏聚焦 (Esc)，返回原布局"
              onClick={handleExitFocus}
            >
              <WorkbenchIcon name="close" size={13} />
              <span>退出全屏聚焦 (Esc)</span>
            </button>
          </div>
          <div ref={captureFocusHost} className="wb-focus-content nodrag nowheel nopan" />
        </div>
      )}

      <div className="wb-canvas-caption">
        <span className="wb-live-dot" />研究画布 <span>·</span> {canvasViews.length} 个视图
        {groups.length > 0 && <span>· {groups.length} 个分组</span>}
      </div>
      <div className="wb-canvas-hint">
        标题拖动 · 中键/右键拖动平移 · 空白处滚轮缩放 · 正文内滚动阅读 · Alt绕过吸附
      </div>
      {chooseReading&&!target&&<div className="wb-reading-target-hint nodrag nowheel nopan" role="status">先选择一个阅读窗口，再聚焦；也可从“已打开”选择。</div>}
      <CanvasNavigation onFocusReading={canvasViews.length?()=>{if(target){setChooseReading(false);handleFocusView(target);}else{setChooseReading(true);onChooseReading?.();}}:undefined} onUndo={canUndo?()=>onHistory?.('undo'):undefined} onRedo={canRedo?()=>onHistory?.('redo'):undefined} zoom={zoom} onZoom={value=>{void flow.zoomTo(value,{duration:0});}} onFit={()=>{void flow.fitView({duration:0});}}/>
    </div>
    </CanvasToolInputContext.Provider>
  );
}

export function WorkbenchCanvas(props: Props) {
  return (
    <ReactFlowProvider>
      <Surface {...props} />
    </ReactFlowProvider>
  );
}
