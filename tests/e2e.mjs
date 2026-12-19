import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
// playwright-core: PLAYWRIGHT_CORE орчны хувьсагч (index.mjs-ийн зам) эсвэл суулгасан багц.
const { chromium } = await import(process.env.PLAYWRIGHT_CORE ? pathToFileURL(process.env.PLAYWRIGHT_CORE).href : 'playwright-core');

const base = 'https://khadag.test/khadag/';
const pages = new Map();
for (const dir of ['', 'hurim/', 'sevleg/']) {
  const html = await readFile(new URL('../' + dir + 'index.html', import.meta.url), 'utf8');
  assert(Buffer.byteLength(html) <= 80000, dir + ' хэмжээ хэтэрсэн');
  assert(!/\?\?\?|\uFFFD|unsplash|tailwind|gsap/i.test(html));
  assert.match(html, /\('urilga-khadag',/);
  pages.set(base + dir, html);
}

const browser = await chromium.launch({ channel:'chrome', headless:true });
const errors = [];
const received = [];
try {
  const context = await browser.newContext({ serviceWorkers:'block' });
  // Хүсэлт бүрд дотроос хариулна. Гаднын сүлжээнд дамжуулахгүй.
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const key = url.origin + url.pathname;
    if (pages.has(key)) {
      let body = pages.get(key);
      if (url.searchParams.has('live')) {
        body = body.replace('demo:{on:true', 'demo:{on:false')
          .replace('endpoint:null', 'endpoint:"/answer"');
      }
      return route.fulfill({ contentType:'text/html; charset=utf-8', body });
    }
    if (key === 'https://khadag.test/answer') {
      received.push(request.postDataJSON());
      return route.fulfill({ status:204 });
    }
    if (url.hostname === 'fonts.googleapis.com') {
      return route.fulfill({ contentType:'text/css', body:'' });
    }
    if (!url.pathname.endsWith('/track_visit') && url.pathname !== '/favicon.ico') {
      errors.push('Танихгүй хүсэлт — ' + key);
    }
    return route.fulfill({ status:204 });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  page.on('pageerror', error => errors.push(String(error)));
  page.on('console', msg => errors.push(msg.type() + ' — ' + msg.text()));

  async function fit(label) {
    const sizes = await page.evaluate(() => {
      const root = document.documentElement;
      return [innerWidth, root.scrollWidth, document.body.scrollWidth];
    });
    assert(Math.max(...sizes) === sizes[0], label + ' — ' + sizes.join(' / '));
  }
  async function openInvite(name) {
    await fit('Нээх дэлгэц');
    assert.equal(await page.locator('#open .names').innerText(), name);
    await page.locator('#open').click();
    await page.locator('main').waitFor();
    assert(await page.locator('#open').isHidden());
    assert.equal((await page.locator('h1').textContent()).replace(/\s/g,''), name.replace(/\s/g,''));
    await fit('Урилга');
  }
  const examples = ['Тэмүүжин & Номин', 'Тэргэл'];
  for (const width of [320, 360, 390, 430, 1440]) {
    await page.setViewportSize({ width, height:width === 1440 ? 900 : 800 });
    await page.emulateMedia({ reducedMotion:width === 390 ? 'no-preference' : 'reduce' });
    await page.goto(base);
    await fit('Нүүр');
    for (const [i,dir] of ['hurim/', 'sevleg/'].entries()) {
      const card = page.locator('article').nth(i);
      await card.locator('.actions a').click();
      await page.waitForURL(base + dir);
      assert.equal(await page.locator('#demo').innerText(), 'ЖИШЭЭ');
      await openInvite(examples[i]);
      assert.equal(await page.locator('#digits b').count(), 4);
      await page.locator('nav a').click();
      await page.waitForURL(base);
      await card.getByRole('button', { name:'Өөрийн нэрээр үзэх' }).click();
      await fit('Нэр оруулах цонх');
      await page.fill('[name=n1]', 'Мөнхжин');
      await page.fill('[name=n2]', i ? 'Бат · Саруул' : 'Саруул');
      await page.fill('[name=d]', '2035-07-14');
      await page.click('dialog [type=submit]');
      await page.waitForURL(base + dir + '?**');
      await openInvite(i ? 'Мөнхжин' : 'Мөнхжин & Саруул');
      if (i) assert.equal(await page.innerText('#family'), 'Бат · Саруул');
      assert.equal(await page.innerText('.date'), '2035.07.14');
      await page.click('#send');
      assert(await page.locator('#success').isHidden());
      await page.fill('[name=name]', 'Дөлгөөн');
      await page.check('[value=no]');
      assert(await page.locator('#count').isHidden());
      await page.check('[value=yes]');
      await page.click('.stepper button:last-child');
      assert.equal(await page.inputValue('#count'), '2');
      await page.fill('textarea', 'Сайн сайхныг хүсье!');
      await page.click('#send');
      await page.waitForSelector('#success');
      assert.match(await page.innerText('#success'), /илгээгээгүй/);
      await fit('Ирц');
      await page.locator('nav a').click();
      await page.waitForURL(base);
    }
    assert.deepEqual(errors, []);
    assert.equal(received.length, 0);
    console.log(width + ' — гурван хуудас хэвийн');
  }

  // Жинхэнэ горимд нэр түгжигдэнэ. Илгээхэд нэг удаа сүлжээ тасалж, дахин оролдоно.
  for (const [i,dir] of ['hurim/', 'sevleg/'].entries()) {
    await page.goto(base + dir + '?live&n1=Алдаа&d=2000-01-01');
    assert(await page.locator('#demo').isHidden());
    await openInvite(examples[i]);
    assert.notEqual(await page.innerText('.date'), '2000.01.01');
    await page.evaluate(() => {
      const original = window.fetch;
      window.fetch = (...args) => {
        if (args[0] !== '/answer') return original(...args);
        window.fetch = original;
        return Promise.reject(new TypeError('Сүлжээ тасарсан'));
      };
    });
    await page.fill('[name=name]', 'Тунгалаг');
    await page.check('[value=no]');
    await page.click('#send');
    await page.waitForSelector('#error');
    assert.equal(await page.inputValue('[name=name]'), 'Тунгалаг');
    await page.click('#send');
    await page.waitForSelector('#success');
    assert.equal(received[i].name, 'Тунгалаг');
    assert.equal(received[i][i ? 'count' : 'guests'], i ? '0' : 0);
  }
  assert.deepEqual(errors, []);
  console.log('Ирцийн давтан илгээлт хэвийн. Консолд мэдэгдэл гараагүй.');
} finally {
  await browser.close();
}
