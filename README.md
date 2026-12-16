# Pelext

Pele 组件关系图编辑库。用 DSL 定义节点、分组和连线，在浏览器中调整布局。适合嵌入 Markdown 渲染器。

## 接入宿主

仓库上传到 GitHub 后，用仓库地址和版本引用安装软件包。

```sh
npm install 'github:OWNER/REPO#REF'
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
