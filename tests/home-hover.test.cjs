const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');
const {JSDOM} = require('jsdom');

const source = readFileSync(join(__dirname, '../index.js'), 'utf8');
const section = (from, to) => source.slice(source.indexOf(from), source.indexOf(to, source.indexOf(from)));
const render = (route, ids) => {
  const html = vm.runInNewContext([
    section('  function escapeHtml(', '  function chatFile('),
    section('  const paths = {', '  const ctx ='),
    section('  function cards()', '  function homePage('),
    'cards()',
  ].join('\n'), {
    route, sortedCharacters: () => ids.map(id => ({id, c:{name:'测试<角色> ' + id, avatar:id+'.png'}})),
    avatar:c=>c.avatar, description:()=>'', tags:()=>[], roundTotal:()=>42, roundLabel:()=>'42 轮',
  });
  return JSDOM.fragment(html);
};

test('homepage prompt and cover share the only chat target, including after filtering', () => {
  for (const ids of [[8, 3], [3], []]) {
    const grid = render('home', ids);
    assert.equal(grid.querySelectorAll('.lj-card-chat').length, ids.length);
    assert.equal(grid.querySelectorAll('[role="button"]').length, ids.length);
    for (const id of ids) {
      const card = grid.querySelector('[data-id="'+id+'"]');
      assert.equal(card.dataset.action, 'open-char');
      assert.equal(card.tabIndex, 0);
      assert.equal(card.getAttribute('aria-label'), '立即对话 测试<角色> ' + id);
      const prompt = card.querySelector('.lj-card-chat');
      assert.equal(prompt.textContent, '立即对话');
      assert.ok(prompt.querySelector('svg'));
      assert.equal(prompt.getAttribute('aria-hidden'), 'true');
      assert.equal(prompt.closest('[data-action]'), card);
      assert.equal(card.querySelector('img').closest('[data-action]'), card);
      assert.equal(card.querySelector('button, [tabindex], [data-action]'), null);
      assert.equal(card.querySelector('.lj-card-stats').textContent, '42');
    }
  }
});

test('character management retains its edit target and never offers chat', () => {
  const grid = render('creator', [2]);
  assert.equal(grid.querySelector('.lj-card-chat'), null);
  const card = grid.querySelector('article');
  assert.equal(card.dataset.action, 'manage-char');
  assert.equal(card.getAttribute('aria-label'), '管理 测试<角色> 2');
});
