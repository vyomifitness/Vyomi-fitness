import fs from 'fs';
import puppeteer, { type Browser } from 'puppeteer-core';

/**
 * Turns the filled offer-letter HTML into a one-page A4 PDF with headless Chromium.
 * On Vercel it uses @sparticuz/chromium; on a dev machine it uses the local Chrome/Edge
 * (or CHROME_EXECUTABLE_PATH when set).
 */

const IS_SERVERLESS = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);

const LOCAL_BROWSERS = [
  process.env.CHROME_EXECUTABLE_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
];

async function launchBrowser(): Promise<Browser> {
  if (IS_SERVERLESS || process.env.USE_SPARTICUZ_CHROMIUM === '1') {
    const chromium = (await import('@sparticuz/chromium')).default;
    return puppeteer.launch({
      args: chromium.args,
      executablePath: await chromium.executablePath(),
      headless: true,
      defaultViewport: { width: 794, height: 1123 },
    });
  }
  const executablePath = LOCAL_BROWSERS.find((p) => p && fs.existsSync(p));
  if (!executablePath) {
    throw new Error('No Chrome found for PDF rendering. Set CHROME_EXECUTABLE_PATH to a local Chrome/Edge.');
  }
  return puppeteer.launch({ executablePath, headless: true, args: ['--no-sandbox'] });
}

export async function renderOfferLetterPdf(html: string): Promise<Buffer> {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    // 'load' waits for the stylesheet + images; document.fonts.ready then waits for the Google Fonts.
    await page.setContent(html, { waitUntil: 'load', timeout: 30000 });
    await page.evaluate(async () => {
      // Force-load every face the stylesheet declares, then wait for them.
      await Promise.all(Array.from(document.fonts).map((f) => f.load().catch(() => null)));
      await document.fonts.ready;
      await Promise.all(
        Array.from(document.images).map((img) =>
          img.complete ? null : new Promise((r) => { img.onload = img.onerror = r; })
        )
      );
    });
    const pdf = await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: { top: 0, right: 0, bottom: 0, left: 0 },
      preferCSSPageSize: true,
      // The letter is exactly one 210×297mm sheet; never emit a stray blank second page.
      pageRanges: '1',
    });
    return Buffer.from(pdf);
  } finally {
    await browser.close().catch(() => null);
  }
}
