# Pelext

Pele 组件关系图编辑库。用 DSL 定义节点、分组和连线，在浏览器中调整布局。适合嵌入 Markdown 渲染器。

![Pelext 工作台的 Worker Region 组件关系图](docs/images/worker-regions.png)

## 接入宿主

从 GitHub 安装 Pelext `0.1.1`。下面的命令固定到已验证的提交。

```sh
npm install 'github:Lerr1uqs/pelext#6cbb67a78540a89e88e01993b5110a5d3dd34f63'
```

在宿主的构建脚本中复制画板资源。

```js
import { copyPeleEditorAssets } from 'pelext/assets';

await copyPeleEditorAssets('public/widgets/pelext');
```

在宿主页面中挂载编辑器。宿主负责保存 Markdown 代码块和布局 JSON。

```js
import { mountPeleEditor } from 'pelext';

const board = mountPeleEditor(container, {
  editorUrl: '/widgets/pelext/',
  source: block.code,
  layout: meta.pele?.[block.id],
  async onSave({ source, layout }) {
    await saveDiagramBlock(block.id, { source, layout });
  },
});

await board.ready;
```

编辑器提供 TypeScript 类型。宿主切换文档时可调用 `board.update()`，移除图块时调用 `board.destroy()`。 [Markdown 集成接口](docs/markdown-embed.md)

## 本地开发

```sh
npm install
npm run dev
```

打开 [本地工作台](http://127.0.0.1:4173/) 或 [Markdown 嵌入示例](http://127.0.0.1:4173/markdown)。独立工作台可保存仓库中的示例文件，嵌入示例将 Markdown 和布局保存在浏览器中。

运行 `npm run build` 可以独立生成 `dist/pelext/`。从源码仓库进行 Git 安装时，npm 的 `prepare` 脚本会执行相同的构建。 [需求和验收](docs/requirements.md)
