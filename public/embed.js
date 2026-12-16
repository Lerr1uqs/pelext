// Markdown 宿主每个代码块挂载一个 iframe。保存通过独立消息端口交回宿主。
export function mountPeleEditor(container, {
  source, layout, onSave, onDirtyChange, editorUrl = new URL('./', import.meta.url),
  background = 'transparent', title = 'Pele 图表编辑器', height = '520px',
}) {
  if (typeof onSave !== 'function') throw new TypeError('Pelext requires an onSave handler.');
  if (location.origin === 'null') throw new Error('Pelext needs an HTTP or HTTPS host.');
  const url = new URL(editorUrl, location.href);
  url.searchParams.set('embed', '1');
  url.searchParams.set('parentOrigin', location.origin);
  url.searchParams.set('background', background);

  const iframe = document.createElement('iframe');
  iframe.src = url.href;
  iframe.title = title;
  Object.assign(iframe.style, { display: 'block', width: '100%', height, border: '0' });

  const channel = new MessageChannel();
  const updates = new Map();
  let sequence = 0;
  let destroyed = false;
  let abortReady;
  const ready = new Promise((resolve, reject) => {
    abortReady = reject;
    channel.port1.onmessage = async ({ data }) => {
      if (data.type === 'ready') {
        clearTimeout(connectTimer);
        if (data.error) reject(new Error(data.error));
        else resolve();
      } else if (data.type === 'dirty') {
        onDirtyChange?.(data.dirty);
      } else if (data.type === 'updated') {
        const request = updates.get(data.id);
        if (!request) return;
        updates.delete(data.id);
        if (data.error) request.reject(new Error(data.error));
        else request.resolve();
      } else if (data.type === 'save') {
        try {
          await onSave(data.document);
          channel.port1.postMessage({ type: 'saved' });
        } catch (error) {
          channel.port1.postMessage({ type: 'saved', error: error?.message || String(error) });
        }
      }
    };
  });
  ready.catch(() => {}); // 宿主可只挂载画板，初始化错误仍可通过 ready 读取。
  const connectTimer = setTimeout(() => abortReady(new Error('连接 Pelext 编辑器超时。')), 10000);

  iframe.addEventListener('load', () => {
    iframe.contentWindow.postMessage({ type: 'pelext:connect', document: { source, layout } },
      url.origin, [channel.port2]);
  }, { once: true });
  container.append(iframe);
  return {
    iframe,
    ready,
    // 宿主显式替换当前块，用于外部文档编辑、撤销或切换版本。
    async update(document) {
      await ready;
      if (destroyed) throw new Error('Pelext 编辑器已关闭。');
      return new Promise((resolve, reject) => {
        const id = ++sequence;
        updates.set(id, { resolve, reject });
        channel.port1.postMessage({ type: 'update', id, document });
      });
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      clearTimeout(connectTimer);
      const error = new Error('Pelext 编辑器已关闭。');
      abortReady(error);
      for (const request of updates.values()) request.reject(error);
      updates.clear();
      channel.port1.close();
      iframe.remove();
    },
  };
}
