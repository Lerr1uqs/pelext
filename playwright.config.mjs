// 使用真实浏览器验证宿主协议；示例文件保持只读。
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  workers: 1,
  use: { baseURL: 'http://127.0.0.1:4191', channel: 'chrome', viewport: { width: 1200, height: 900 } },
  webServer: { command: 'PORT=4191 node server.mjs', url: 'http://127.0.0.1:4191', reuseExistingServer: false },
});
