/** 分组内坐标相对于 parent 指定分组的中心。 */
export interface PelePoint {
  x: number;
  y: number;
  parent?: string;
}

export type PelePort = 'top' | 'right' | 'bottom' | 'left';

export interface PeleEdgeLayout {
  from: string;
  to: string;
  sourcePort?: PelePort;
  targetPort?: PelePort;
  sourceOffset?: number;
  targetOffset?: number;
  arrowScale?: number;
  bend?: PelePoint;
  route?: {
    parent?: string;
    points: Array<Pick<PelePoint, 'x' | 'y'>>;
  };
}

/** 按图内稳定节点 ID 和边 ID 存放，适合保存在 Markdown 宿主的元数据中。 */
export interface PeleLayout {
  version: 1;
  nodes: Record<string, PelePoint>;
  edges: Record<string, PeleEdgeLayout>;
  sizes?: Record<string, { width?: number; height?: number }>;
}

export interface PeleDocumentInput {
  source: string;
  layout?: PeleLayout;
}

export interface PeleDocument {
  source: string;
  layout: PeleLayout;
}

export interface PeleEditorOptions extends PeleDocumentInput {
  /** 每次编辑结束后自动保存；失败保留草稿，不循环重试。默认 false。 */
  autoSave?: boolean;
  /** 仅修改节点和连线坐标，源码、文字、节点尺寸与箭头大小不可编辑。 */
  layoutOnly?: boolean;
  /** 初始锁定状态，锁定后仍可缩放和平移。默认 false。 */
  locked?: boolean;
  /** 宿主完成持久化后返回。抛错时保留画板修改并允许重试。 */
  onSave(document: PeleDocument): void | Promise<void>;
  onDirtyChange?(dirty: boolean): void;
  /** 浏览器打包后传入部署的 iframe 页面地址。直接托管时可使用同目录默认值。 */
  editorUrl?: string | URL;
  background?: 'transparent' | 'white';
  title?: string;
  height?: string;
}

export interface PeleEditor {
  readonly iframe: HTMLIFrameElement;
  /** 编辑器完成初始化后兑现。遇到无效 DSL 或加载失败时拒绝。 */
  readonly ready: Promise<void>;
  /** 替换当前文档内容与布局。 */
  update(document: PeleDocumentInput): Promise<void>;
  setLocked(locked: boolean): Promise<void>;
  /** 保存全部待提交修改，失败时拒绝；宿主切换文档前可调用。 */
  flush(): Promise<void>;
  destroy(): void;
}

/** 挂载组件关系图画板，并把编辑结果交给宿主保存。 */
export declare function mountPeleEditor(container: HTMLElement, options: PeleEditorOptions): PeleEditor;
