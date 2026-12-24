// 覆盖自动保存、失败重试、锁定及在途修改；不调用独立工作台的写文件接口。
import { test, expect } from '@playwright/test';

/** 在空白宿主页面挂载真实 iframe，保存由浏览器测试内存接收。 */
async function mount(page, options = {}) {
  await page.goto('/markdown');
  await page.evaluate(async (settings) => {
    document.body.replaceChildren();
    const { mountPeleEditor } = await import('/embed.js');
    window.saves = [];
    window.failSave = false;
    window.saveDelay = 0;
    window.board = mountPeleEditor(document.body, {
      editorUrl: '/', source: 'flowchart LR\n A[Start] link@--> B[Finish]\n', height: '700px',
      ...settings,
      async onSave(document) {
        if (window.failSave) throw new Error('测试保存失败');
        if (window.saveDelay) await new Promise((resolve) => setTimeout(resolve, window.saveDelay));
        window.saves.push(document);
      },
    });
    await window.board.ready;
  }, options);
  return page.frameLocator('iframe');
}

/** 真实指针拖动，偏移量以屏幕像素表示。 */
async function drag(page, frame, dy = 55) {
  const node = frame.locator('.pele-node[data-id="A"]');
  const box = await node.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + dy, { steps: 5 });
  await page.mouse.up();
}

test('拖动后自动保存原始源码，锁定阻止编辑，解锁恢复', async ({ page }) => {
  const frame = await mount(page, { autoSave: true, layoutOnly: true });
  await expect(frame.locator('#toggle-source')).not.toBeVisible();
  await drag(page, frame);
  await expect.poll(() => page.evaluate(() => window.saves.length)).toBe(1);
  const saved = await page.evaluate(() => window.saves[0]);
  expect(saved.source).toBe('flowchart LR\n A[Start] link@--> B[Finish]\n');
  expect(saved.layout.nodes.A).toBeDefined();
  await expect(frame.locator('#save')).not.toBeVisible();
  await page.evaluate(() => window.board.setLocked(true));
  const position = await frame.locator('.pele-node[data-id="A"]').getAttribute('transform');
  await drag(page, frame);
  await page.evaluate(() => window.board.flush());
  await expect(frame.locator('.pele-node[data-id="A"]')).toHaveAttribute('transform', position);
  expect(await page.evaluate(() => window.saves.length)).toBe(1);
  await page.evaluate(() => window.board.setLocked(false));
  await drag(page, frame);
  await page.evaluate(() => window.board.flush());
  expect(await page.evaluate(() => window.saves.length)).toBe(2);
});

test('失败保留修改并支持重试，flush 将错误返回宿主', async ({ page }) => {
  const frame = await mount(page, { autoSave: true, layoutOnly: true });
  await page.evaluate(() => { window.failSave = true; });
  await drag(page, frame);
  await expect(frame.locator('#status')).toContainText('测试保存失败');
  await expect(frame.getByRole('button', { name: '重试保存' })).toBeVisible();
  expect(await page.evaluate(() => window.board.flush().then(() => '', (error) => error.message))).toContain('测试保存失败');
  await page.evaluate(() => { window.failSave = false; });
  await frame.getByRole('button', { name: '重试保存' }).click();
  await expect.poll(() => page.evaluate(() => window.saves.length)).toBe(1);
  await expect(frame.locator('#save')).not.toBeVisible();
});

test('保存期间继续拖动后，flush 等待最终版本而不是旧快照', async ({ page }) => {
  const frame = await mount(page, { autoSave: true, layoutOnly: true });
  await page.evaluate(() => { window.saveDelay = 800; });
  await drag(page, frame);
  await expect(frame.locator('#save')).toHaveText('保存中');
  await drag(page, frame);
  const position = await frame.locator('.pele-node[data-id="A"]').getAttribute('transform');
  await page.evaluate(() => window.board.flush());
  const saves = await page.evaluate(() => window.saves);
  expect(saves.length).toBeGreaterThanOrEqual(2);
  expect(saves.at(-1).layout.nodes.A.y).not.toBe(saves[0].layout.nodes.A.y);
  await expect(frame.locator('.pele-node[data-id="A"]')).toHaveAttribute('transform', position);
});

test('默认保持手动保存行为，layoutOnly 不能改变文字', async ({ page }) => {
  const frame = await mount(page, { layoutOnly: true });
  await drag(page, frame);
  await expect(frame.getByRole('button', { name: '保存', exact: true })).toBeEnabled();
  expect(await page.evaluate(() => window.saves.length)).toBe(0);
  await frame.locator('#source').evaluate((input) => {
    input.value = 'flowchart LR\n A[Changed] --> B';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(frame.locator('#source')).toHaveValue('flowchart LR\n A[Start] link@--> B[Finish]\n');
  await frame.getByRole('button', { name: '保存', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.saves.length)).toBe(1);
});
