// Opens the stub's sign-in page in headless Chromium and clicks Approve, so a
// client's loopback callback fires without a browser window on the desktop.
// It prints the callback URL the stub redirected to, for clients that ask for
// it to be pasted (`codex mcp login --no-browser`).
// Usage: node approve.mjs <authorize-url>
import { chromium } from 'playwright-core';

const [url] = process.argv.slice(2);
if (!url) throw new Error('usage: approve.mjs <authorize-url>');

const redirectUri = new URL(url).searchParams.get('redirect_uri') ?? '';
const browser = await chromium.launch();
try {
    const page = await browser.newPage();
    let callback = null;
    page.on('request', (request) => {
        if (redirectUri && request.url().startsWith(redirectUri)) callback = request.url();
    });
    await page.goto(url);
    await page.click('#approve');
    await page.waitForLoadState('load').catch(() => {});
    console.log(
        callback ? `CALLBACK ${callback}` : `approved, landed on ${page.url().split('?')[0]}`,
    );
} finally {
    await browser.close();
}
