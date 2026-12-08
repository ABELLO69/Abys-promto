import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: false, args: ['--no-sandbox'] });
console.log('launched:', browser.version());
const page = await browser.newPage();
await page.goto('http://localhost:3000');
console.log('title:', await page.title());
await browser.close();
