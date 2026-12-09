const { chromium } = require('playwright');
const OUT = process.env.TEMP || process.env.TMP || '.';

(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:\\Users\\yu xiong\\AppData\\Local\\ms-playwright\\chromium-1243\\chrome-win64\\chrome.exe'
  });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));

  await page.goto('http://127.0.0.1:8787/');
  await page.waitForTimeout(2500);
  await page.screenshot({ path: OUT + '/shot-main.png' });

  await page.click('#btnDraw');
  await page.waitForTimeout(2600);
  await page.screenshot({ path: OUT + '/shot-guest.png' });

  await page.click('#rvClose');
  await page.waitForTimeout(500);
  await page.fill('#authEmail', 'demo' + Date.now() + '@example.com');
  await page.click('#authSend');
  await page.waitForTimeout(900);
  const hint = await page.textContent('#authHint');
  await page.screenshot({ path: OUT + '/shot-auth.png' });
  const code = (hint.match(/(\d{6})/) || [])[1];
  if (code) {
    await page.fill('#authCode', code);
    await page.click('#authVerify');
    await page.waitForTimeout(1200);
  }
  await page.screenshot({ path: OUT + '/shot-signedin.png' });

  await page.click('#btnDraw');
  await page.waitForTimeout(2600);
  await page.screenshot({ path: OUT + '/shot-reveal.png' });
  await page.click('#rvClose');
  await page.waitForTimeout(400);

  await page.click('#acctChip');
  await page.waitForTimeout(900);
  await page.screenshot({ path: OUT + '/shot-vault.png' });

  console.log('ERRORS:', JSON.stringify(errors, null, 2));
  await browser.close();
})();
