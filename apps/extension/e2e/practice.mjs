// Use an intercepted practice page and a local model. No requests to the live quiz.
import {
  assert,
  buildExtension,
  launch,
  main,
  mocks,
  ORIGIN,
  setSettings,
  startServer,
} from './harness.mjs';
const url = 'https://quiz.g3q.ai/practice-quiz';
const bank =
  '<div><button draggable="true">Paris</button><button draggable="true">Tokyo</button></div>';
const pair =
  '<div><div><span>Japan</span></div><button>Drop here</button><div><span>France</span></div><button>Drop here</button></div>' +
  bank;
const blanks =
  '<div><span>From</span><button>___ 1</button><span>to</span><button>___ 2</button></div>' + bank;
const order =
  '<ul>' +
  ['Third', 'First', 'Second']
    .map(
      (v, i) =>
        `<li data-item-id="${i}"><div class="cursor-grab"><span>${v}</span><span>${i + 1}</span></div></li>`,
    )
    .join('') +
  '</ul>';
const scripts = `<script>
let selected,drag;
for(const b of document.querySelectorAll('[draggable]')) b.onclick=()=>selected=b;
for(const b of document.querySelectorAll('#body button:not([draggable])')){
  const initial=b.textContent;
  b.onclick=()=>{
    if(b.textContent!==initial){ b.textContent=initial; return; }
    if(selected){b.textContent=selected.textContent;selected=null;}
  };
}
for(const r of document.querySelectorAll('li')) r.firstElementChild.onpointerdown=()=>drag=r;
window.onpointermove=e=>{
  if(!drag)return;
  for(const row of document.querySelectorAll('li')){
    const r=row.getBoundingClientRect();
    if(e.clientY>=r.top && e.clientY<r.top+r.height/2){ row.before(drag);break; }
  }
};
window.onpointerup=()=>drag=null;
</script>`;
await main('practice', async () => {
  const dist = buildExtension('dist-e2e', ORIGIN);
  await startServer();
  const { context, worker, ext } = await launch(dist);
  try {
    await setSettings(worker, {
      mode: 'byok',
      humanize: false,
      byok: {
        providers: [
          {
            type: 'openai-compatible',
            id: 'llm',
            baseURL: ORIGIN + '/llm/v1',
            apiKey: 'test',
            model: 'mock',
            vision: true,
          },
        ],
        routing: { text: 'llm', vision: 'llm' },
      },
    });
    let requests = [];
    mocks.llm = (body) => {
      const [q] = JSON.parse(body.messages[1].content);
      requests.push(q);
      return {
        model: 'mock',
        choices: [
          {
            message: {
              content: JSON.stringify({
                answers: [{ id: q.id, text: q.blanks === 3 ? ['K1', 'K2', 'K3'] : ['K2', 'K1'] }],
              }),
            },
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 3 },
      };
    };
    for (const [html, mode] of [
      [pair, 'page'],
      [blanks, 'page'],
      [order, 'page'],
      [pair, 'region'],
    ]) {
      requests = [];
      const page = await context.newPage();
      await page.route(url, (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: `<main data-quiz-question-card>${html === blanks ? '' : '<h2>Practice</h2>'}<div id="body">${html}</div><div><button onclick="window.submitted=true">Submit</button></div></main>${scripts}`,
        }),
      );
      await page.goto(url);
      await page.bringToFront();
      const tabId = await worker.evaluate(
        async (u) => (await chrome.tabs.query({ url: u }))[0].id,
        url,
      );
      const run = (type) =>
        ext.evaluate((m) => chrome.runtime.sendMessage(m), { type, tabId, mode });
      await run('qp:run');
      if (mode === 'region') {
        await page.locator('#quizpilot-root-region').waitFor({ timeout: 5000 });
        await page.mouse.move(1, 1);
        await page.mouse.down();
        await page.mouse.move(1278, 500);
        await page.mouse.up();
      }
      const status = page.locator('#quizpilot-root .status');
      try {
        await status.filter({ hasText: '1/1' }).waitFor({ timeout: 8000 });
      } catch (err) {
        console.log(await status.textContent({ timeout: 1000 }), requests);
        throw err;
      }
      assert.equal(requests.length, 1);
      assert.equal(requests[0].options.length, html === order ? 3 : 2);
      assert.equal(await page.evaluate(() => !!window.submitted), false);
      if (mode === 'page') {
        const values = page.locator(
          html === order ? 'li span:first-child' : '#body button:not([draggable])',
        );
        assert.deepEqual(
          await values.allTextContents(),
          html === order ? ['First', 'Second', 'Third'] : ['Tokyo', 'Paris'],
        );
        await page
          .locator('#quizpilot-root button', { hasText: '撤销填写' })
          .click({ timeout: 4000 });
        await status.filter({ hasText: '已撤销' }).waitFor({ timeout: 4000 });
        await values
          .first()
          .filter({ hasText: html === order ? 'Third' : html === pair ? 'Drop here' : '___ 1' })
          .waitFor({ timeout: 4000 });
      } else assert.equal(await page.locator('#body button').first().textContent(), 'Drop here');
      console.log(mode, requests[0].stem, 'one model request');
      await page.close();
    }
  } finally {
    await context.close();
  }
});
