# 在 Markdown 中嵌入 Pelext

Markdown 渲染器识别语言为 `pele` 的围栏代码块后，可以在原位置挂载 Pelext。代码块保存 Pele 源码。宿主按稳定的块 ID 保存布局 JSON，并负责读写 Markdown 文档和布局。

## 运行集成示例

安装依赖后运行 `npm run dev`，打开 [Markdown 嵌入示例](http://127.0.0.1:4173/markdown)。拖动节点或修改源码，再点「保存」。示例将 Markdown 和对应布局写入当前浏览器的本地存储，刷新可以恢复。独立工作台仍保存到仓库中的示例文件。

## 接到自己的渲染器

代码块 ID 可以来自 Markdown 解析器提供的围栏属性或文档模型。重新渲染正文时，沿用同一块的编辑器实例，避免丢失尚未保存的修改。

按安装命令添加 `pelext` 后，在宿主构建时调用 `pelext/assets` 的 `copyPeleEditorAssets()`。将静态资产挂在例如 `/widgets/pelext/`，接着从 `pelext` 导入浏览器接口。 [GitHub 安装命令](../README.md#接入宿主)

```js
import { copyPeleEditorAssets } from 'pelext/assets';

await copyPeleEditorAssets('public/widgets/pelext');
```

直接托管时可以运行 `npm run build`，再将 `dist/pelext/` 放到静态站点。从静态路径直接导入 `embed.js` 时，引导脚本会自动定位同目录下的编辑器。

~~~markdown
```pele id=dispatch
flowchart LR
    A submit@-->|提交| B
```
~~~

```js
import { mountPeleEditor } from 'pelext';

const board = mountPeleEditor(blockElement, {
  editorUrl: '/widgets/pelext/',
  source: block.code,
  layout: layouts[block.id],
  title: '任务派发图',
  background: 'transparent',
  height: '460px',
  onDirtyChange(dirty) {
    documentEditor.markBlockDirty(block.id, dirty);
  },
  async onSave({ source, layout }) {
    await documentEditor.saveDiagramBlock(block.id, { source, layout });
  },
});

await board.ready;
```

### 正文直接编辑、自动保存与锁定

```js
const board = mountPeleEditor(blockElement, {
  editorUrl: '/widgets/pelext/',
  source: block.code,
  layout: layouts[block.id],
  autoSave: true,
  layoutOnly: true,
  locked: false,
  async onSave({ layout }) {
    await saveLayout(block.id, layout);
  },
});

await board.ready;
await board.setLocked(true); // 禁止移动对象，仍可缩放和平移
await board.setLocked(false);
await board.flush(); // 切换文档前等待全部修改保存；失败时保留画板
board.destroy();
```

`autoSave` 在拖动结束或属性修改后自动提交，正常状态隐藏保存按钮。失败显示原因和「重试保存」，保留当前坐标，不循环重试。保存期间的新编辑会在前一版成功后继续提交。`layoutOnly` 禁用源码、文字、节点尺寸和箭头大小，只开放坐标相关操作。三个选项默认关闭，原有宿主行为不变。

- `onSave` 接收同一编辑版本的 `source` 和 `layout`。宿主成功写入后返回。写入失败时抛错，画板显示错误并保留可重试的修改。
- 宿主主动更换块版本时，使用 `await board.update({ source, layout })`。更新会替换画板草稿，宿主可以先检查 `onDirtyChange` 的状态。
- 块移除时调用 `board.destroy()`。同一页可以挂载多个块，事件和保存分别绑定到各自实例。
- `background` 默认是 `transparent`，设为 `white` 可使用白底。箭头、节点和标签继续按 Pele 的主题绘制。
- 同一个服务也可以作为跨源 iframe 使用。宿主引导脚本和编辑器地址需要经 HTTP 或 HTTPS 提供。跨源导入静态 `embed.js` 时由静态服务配置模块 CORS，也可以在宿主打包时引入脚本，再通过 `editorUrl` 指定编辑器页面。

源码打开后实时预览，也可从画板修改有显式 ID 的边标签。顶栏的「保存」统一提交。自动布局预览、层级树和布局数据入口放在更多菜单，嵌入态保留画布、源码、层级和保存操作。
