// 只接收指定父窗口传入的端口。嵌入态由宿主保管文件与保存结果。
export function connectHost(parentOrigin, loadDocument, { setLocked, flush }) {
  return new Promise(resolve => {
    function connect(event) {
      if (event.source !== window.parent || event.origin !== parentOrigin ||
          event.data?.type !== 'pelext:connect' || !event.ports[0]) return;
      window.removeEventListener('message', connect);
      const port = event.ports[0];
      let pendingSave;
      function accept(document, type, id) {
        try {
          loadDocument(document);
          port.postMessage({ type, id });
        } catch (error) {
          port.postMessage({ type, id, error: error.message });
        }
      }
      port.onmessage = async ({ data }) => {
        if (data.type === 'update') accept(data.document, 'updated', data.id);
        if (data.type === 'lock' || data.type === 'flush') {
          try {
            if (data.type === 'lock') setLocked(data.locked);
            else await flush();
            port.postMessage({ type: 'updated', id: data.id });
          } catch (error) {
            port.postMessage({ type: 'updated', id: data.id, error: error.message });
          }
        }
        if (data.type === 'saved' && pendingSave) {
          if (data.error) pendingSave.reject(new Error(data.error));
          else pendingSave.resolve();
          pendingSave = undefined;
        }
      };
      resolve({
        start: () => accept(event.data.document, 'ready'),
        dirty: dirty => port.postMessage({ type: 'dirty', dirty }),
        save(document) {
          return new Promise((resolveSave, reject) => {
            pendingSave = { resolve: resolveSave, reject };
            port.postMessage({ type: 'save', document });
          });
        },
      });
    }
    window.addEventListener('message', connect);
  });
}
