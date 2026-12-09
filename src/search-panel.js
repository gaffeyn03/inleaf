import {
  SearchQuery,
  getSearchQuery,
  setSearchQuery,
  openSearchPanel,
  closeSearchPanel,
  findNext,
  findPrevious,
  replaceNext,
  replaceAll,
} from '@codemirror/search';

export function openReplace(view) {
  openSearchPanel(view);
  view.dom.querySelector('.il-find-toggle[aria-expanded="false"]')?.click();
  view.dom.querySelector('.il-find-replace input')?.focus();
  return true;
}

/** Compact, accessible find/replace panel. Commands keep CodeMirror's undo semantics. */
export function createSearchPanel(view) {
  const dom = document.createElement('div');
  dom.className = 'cm-search il-find';
  dom.setAttribute('role', 'search');
  dom.setAttribute('aria-label', '查找和替换');
  const row = document.createElement('div');
  row.className = 'il-find-row';
  const replacement = document.createElement('div');
  replacement.className = 'il-find-row il-find-replace';
  replacement.hidden = true;
  function button(parent, label, title, action, className = '') {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = label;
    element.title = title;
    element.setAttribute('aria-label', title);
    element.className = className;
    element.onmousedown = (event) => event.preventDefault();
    element.onclick = action;
    parent.append(element);
    return element;
  }
  const toggle = button(
    row,
    '›',
    '展开替换',
    () => {
      replacement.hidden = !replacement.hidden;
      toggle.textContent = replacement.hidden ? '›' : '⌄';
      toggle.setAttribute('aria-expanded', String(!replacement.hidden));
      toggle.title = replacement.hidden ? '展开替换' : '收起替换';
      toggle.setAttribute('aria-label', toggle.title);
    },
    'il-find-toggle',
  );
  toggle.setAttribute('aria-expanded', 'false');
  function field(parent, placeholder) {
    const input = document.createElement('input');
    input.type = 'text';
    input.placeholder = placeholder;
    input.setAttribute('aria-label', placeholder);
    input.autocomplete = 'off';
    input.spellcheck = false;
    parent.append(input);
    return input;
  }
  const find = field(row, '查找');
  find.setAttribute('main-field', 'true');
  const options = {};
  for (const [key, label, title] of [
    ['caseSensitive', 'Aa', '区分大小写'],
    ['wholeWord', 'ab', '全词匹配'],
    ['regexp', '.*', '正则表达式'],
  ])
    options[key] = button(
      row,
      label,
      title,
      () => {
        const current = getSearchQuery(view.state);
        view.dispatch({
          effects: setSearchQuery.of(new SearchQuery({ ...current, [key]: !current[key] })),
        });
      },
      'il-find-option',
    );
  const count = document.createElement('span');
  count.className = 'il-find-count';
  count.setAttribute('aria-live', 'polite');
  row.append(count);
  const previous = button(row, '↑', '上一个匹配（Shift+Enter）', () => findPrevious(view));
  const next = button(row, '↓', '下一个匹配（Enter）', () => findNext(view));
  button(row, '×', '关闭查找（Esc）', () => {
    closeSearchPanel(view);
    view.focus();
  });
  const replace = field(replacement, '替换');
  button(replacement, '↵', '替换当前匹配', () => replaceNext(view));
  button(replacement, '⇥', '全部替换', () => replaceAll(view));
  dom.append(row, replacement);
  function change() {
    const current = getSearchQuery(view.state);
    view.dispatch({
      effects: setSearchQuery.of(
        new SearchQuery({ ...current, search: find.value, replace: replace.value }),
      ),
    });
  }
  let composing = false;
  let compositionEndedAt = 0;
  for (const input of [find, replace]) {
    input.addEventListener('compositionstart', () => {
      composing = true;
    });
    input.addEventListener('compositionend', () => {
      composing = false;
      compositionEndedAt = Date.now();
    });
  }
  find.oninput = replace.oninput = change;
  dom.onkeydown = (event) => {
    const ime =
      composing ||
      event.isComposing ||
      event.keyCode === 229 ||
      event.key === 'Process' ||
      Date.now() - compositionEndedAt < 100;
    if (event.key === 'Escape') {
      closeSearchPanel(view);
      view.focus();
    } else if (
      event.key === 'Enter' &&
      !ime &&
      (event.target === find || event.target === replace)
    ) {
      if (event.target === replace) replaceNext(view);
      else (event.shiftKey ? findPrevious : findNext)(view);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };
  function sync() {
    const query = getSearchQuery(view.state);
    find.value = query.search;
    replace.value = query.replace;
    for (const [key, element] of Object.entries(options))
      element.setAttribute('aria-pressed', String(query[key]));
    find.setAttribute('aria-invalid', String(!!query.search && !query.valid));
    let total = 0,
      current = 0;
    if (query.valid) {
      const selection = view.state.selection.main;
      const cursor = query.getCursor(view.state);
      for (let match = cursor.next(); !match.done && total < 10000; match = cursor.next()) {
        total++;
        if (match.value.from === selection.from && match.value.to === selection.to) current = total;
      }
    }
    count.textContent = !query.search
      ? ''
      : !query.valid
        ? '无效正则'
        : !total
          ? '无结果'
          : `${current || '–'}/${total}${total === 10000 ? '+' : ''}`;
    previous.disabled = next.disabled = !total;
  }
  sync();
  return {
    dom,
    top: true,
    update(update) {
      if (
        update.docChanged ||
        update.selectionSet ||
        update.transactions.some((tr) => tr.effects.some((effect) => effect.is(setSearchQuery)))
      )
        sync();
    },
  };
}
