import { cp } from 'node:fs/promises';

const editorAssets = new URL('../dist/pelext/', import.meta.url);

// 将编辑器发布到宿主的静态目录，供 iframe 在随宿主部署的地址加载。
export async function copyPeleEditorAssets(destination) {
  await cp(editorAssets, destination, { recursive: true });
}
