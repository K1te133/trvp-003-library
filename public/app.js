const workspace = document.querySelector('#workspace');
const editor = document.querySelector('#editor');
const form = document.querySelector('#editor-form');
const fieldArea = document.querySelector('#dialog-fields');
const warning = document.querySelector('#dialog-warning');
const submit = document.querySelector('#submit-dialog');
const cancel = document.querySelector('#cancel-dialog');
const tabs = document.querySelectorAll('[data-view]');
const state = { view: 'readers', activeReader: null, readers: [], books: [], loans: [], loanLimit: 0 };
let saveDialog;
let saving = false;

function node(tag, className = '', ...children) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.append(...children);
  return element;
}

function button(text, action, className) {
  const element = node('button', className, text);
  element.type = 'button';
  element.addEventListener('click', action);
  return element;
}

function table(label, columns, rows) {
  const headings = columns.map(text => {
    const heading = node('th', '', text);
    heading.scope = 'col';
    return heading;
  });
  const element = node('table', '', node('thead', '', node('tr', '', ...headings)), node('tbody', '', ...rows));
  element.setAttribute('aria-label', label);
  return node('div', 'table-wrap', element);
}

function row(...cells) {
  return node('tr', '', ...cells.map(content => node('td', '', content)));
}

async function api(path, method = 'GET', data) {
  const response = await fetch('/api' + path, {
    method,
    headers: data ? { 'Content-Type': 'application/json' } : {},
    body: data ? JSON.stringify(data) : undefined,
  });
  if (response.status === 204) return;
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || 'Не удалось выполнить операцию.');
  return result;
}

function errorText(error) {
  if (error instanceof TypeError || error instanceof SyntaxError) {
    return 'Не удалось получить ответ от сервера. Проверьте, запущено ли приложение.';
  }
  return error.message;
}

async function refresh() {
  const [readers, books, loans] = await Promise.all([api('/readers'), api('/books'), api('/loans')]);
  Object.assign(state, { readers, books, loans });
  if (!readers.some(reader => reader.id === state.activeReader)) {
    state.activeReader = readers[0]?.id ?? null;
  }
}

function heading(title, action) {
  return node('header', 'section-header', node('h2', '', title), action);
}

function renderReaders() {
  const detail = node('section', 'reader-card');
  detail.id = 'reader-detail';
  const entries = state.readers.map(reader => {
    const select = button(reader.name, () => {
      state.activeReader = reader.id;
      updateSelection();
    }, 'reader-link');
    select.setAttribute('aria-controls', detail.id);
    return { reader, select, row: row(select, reader.id) };
  });

  function updateSelection() {
    for (const entry of entries) {
      const selected = entry.reader.id === state.activeReader;
      entry.select.setAttribute('aria-pressed', String(selected));
      entry.row.classList.toggle('selected', selected);
    }
    renderReaderDetail(detail);
  }

  workspace.append(heading('Читатели', button('Добавить читателя', () => editReader())));
  if (!entries.length) {
    workspace.append(node('p', '', 'Список читателей пуст.'));
    return;
  }
  workspace.append(table('Список читателей', ['ФИО', 'ID'], entries.map(entry => entry.row)), detail);
  updateSelection();
}

function renderReaderDetail(detail) {
  const reader = state.readers.find(entry => entry.id === state.activeReader);
  const loans = state.loans.filter(loan => loan.readerId === reader.id);
  detail.replaceChildren(
    node('h2', '', reader.name),
    node('div', 'actions',
      button('Редактировать', () => editReader(reader)),
      button('Удалить читателя', () => confirmReader(reader))),
    node('h3', '', `Книги на руках (${loans.length} из ${state.loanLimit})`),
    button('Выдать книгу', () => issueBook(reader)),
  );
  if (!loans.length) {
    detail.append(node('p', '', 'Нет выданных книг.'));
    return;
  }
  const rows = [];
  for (const loan of loans) {
    const book = state.books.find(entry => entry.id === loan.bookId);
    if (!book) continue;
    rows.push(row(book.title, book.author, node('div', 'actions',
      button('Перевести', () => transferBook(loan, book)),
      button('Вернуть', () => confirmReturn(loan, book)))));
  }
  const books = table('Книги на руках', ['Название', 'ФИО автора', 'Действия'], rows);
  books.classList.add('loan-table');
  detail.append(books);
}

function renderBooks() {
  workspace.append(heading('Каталог книг', button('Добавить книгу', () => editBook())));
  if (!state.books.length) {
    workspace.append(node('p', '', 'Каталог пуст.'));
    return;
  }
  const rows = state.books.map(book => row(book.title, book.author, String(book.total), String(book.available),
    button('Редактировать', () => editBook(book))));
  workspace.append(table('Каталог книг', ['Название', 'ФИО автора', 'Всего', 'В наличии', 'Действия'], rows));
}

function render() {
  for (const tab of tabs) {
    if (tab.dataset.view === state.view) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  workspace.replaceChildren();
  if (state.view === 'readers') renderReaders();
  else renderBooks();
}

function field(label, name, value = '', type = 'text') {
  const input = node('input');
  Object.assign(input, { name, value, type, required: true });
  if (type === 'text') input.maxLength = 160;
  if (type === 'number') Object.assign(input, { min: '0', max: '2147483647', step: '1' });
  if (name === 'id') Object.assign(input, { readOnly: true, required: false });
  return node('label', '', node('span', '', label), input);
}

function selectField(label, name, options) {
  const select = node('select');
  Object.assign(select, { name, required: true });
  const first = new Option('Выберите из списка', '', true, true);
  first.disabled = true;
  select.add(first);
  for (const [id, text] of options) select.add(new Option(text, id));
  return node('label', '', node('span', '', label), select);
}

function openDialog({ title, fields, label, action, blocked = false }) {
  document.querySelector('#dialog-title').textContent = title;
  fieldArea.replaceChildren(...fields);
  warning.hidden = true;
  warning.textContent = '';
  submit.textContent = label;
  submit.disabled = blocked;
  saveDialog = action;
  editor.showModal();
  (fieldArea.querySelector('input:not([readonly]), select') ?? cancel).focus();
}

function editReader(reader) {
  const fields = [field('ФИО', 'name', reader?.name)];
  if (reader) fields.unshift(field('ID читателя', 'id', reader.id));
  openDialog({
    title: reader ? 'Редактировать читателя' : 'Добавить читателя',
    fields, label: 'Сохранить',
    async action(values) {
      const result = await api(reader ? `/readers/${reader.id}` : '/readers', reader ? 'PATCH' : 'POST',
        { name: values.get('name') });
      state.activeReader = result.id;
    },
  });
}

function editBook(book) {
  openDialog({
    title: book ? 'Редактировать книгу' : 'Добавить книгу',
    fields: [field('Название', 'title', book?.title), field('ФИО автора', 'author', book?.author),
      field('Общее количество экземпляров', 'total', book?.total ?? 1, 'number')],
    label: 'Сохранить',
    action: values => api(book ? `/books/${book.id}` : '/books', book ? 'PATCH' : 'POST', {
      title: values.get('title'), author: values.get('author'), total: Number(values.get('total')),
    }),
  });
}

function issueBook(reader) {
  const options = state.books.map(book => [book.id, `${book.title} — ${book.author} (в наличии: ${book.available})`]);
  openDialog({
    title: 'Выдать книгу',
    fields: [node('p', '', reader.name),
      options.length ? selectField('Книга', 'bookId', options) : node('p', '', 'Сначала добавьте книгу в каталог.')],
    label: 'Выдать', blocked: !options.length,
    action: values => api('/loans', 'POST', { readerId: reader.id, bookId: values.get('bookId') }),
  });
}

function transferBook(loan, book) {
  const options = state.readers.filter(reader => reader.id !== loan.readerId)
    .map(reader => [reader.id, `${reader.name} · ${reader.id}`]);
  openDialog({
    title: 'Перевести книгу',
    fields: [node('p', '', book.title),
      options.length ? selectField('Получатель', 'readerId', options) : node('p', '', 'Добавьте другого читателя для перевода.')],
    label: 'Перевести', blocked: !options.length,
    action: values => api(`/loans/${loan.id}`, 'PATCH', { readerId: values.get('readerId') }),
  });
}

function confirmReader(reader) {
  openDialog({
    title: 'Удалить читателя?', fields: [node('p', '', reader.name)], label: 'Удалить',
    action: () => api(`/readers/${reader.id}`, 'DELETE'),
  });
}

function confirmReturn(loan, book) {
  openDialog({
    title: 'Вернуть книгу в библиотеку?', fields: [node('p', '', book.title)], label: 'Вернуть',
    action: () => api(`/loans/${loan.id}`, 'DELETE'),
  });
}

function showLoadError(error) {
  for (const tab of tabs) tab.disabled = true;
  const message = node('p', 'warning', errorText(error));
  message.setAttribute('role', 'alert');
  workspace.replaceChildren(message, button('Повторить загрузку', loadView));
}

async function loadView() {
  workspace.setAttribute('aria-busy', 'true');
  for (const tab of tabs) tab.disabled = true;
  const loading = node('p', '', 'Загрузка данных…');
  loading.setAttribute('role', 'status');
  workspace.replaceChildren(loading);
  try {
    if (!state.loanLimit) {
      const settings = await api('/settings');
      state.loanLimit = settings.loanLimit;
    }
    await refresh();
    render();
    for (const tab of tabs) tab.disabled = false;
  } catch (error) {
    showLoadError(error);
  } finally {
    workspace.setAttribute('aria-busy', 'false');
  }
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (saving || submit.disabled) return;
  saving = true;
  submit.disabled = cancel.disabled = true;
  warning.hidden = true;
  try {
    await saveDialog(new FormData(form));
    try {
      await refresh();
      editor.close();
      render();
      workspace.querySelector('.section-header button')?.focus();
    } catch (error) {
      editor.close();
      showLoadError(error);
    }
  } catch (error) {
    warning.textContent = errorText(error);
    warning.hidden = false;
  } finally {
    submit.disabled = cancel.disabled = false;
    saving = false;
  }
});

cancel.addEventListener('click', () => editor.close());
editor.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
for (const tab of tabs) {
  tab.addEventListener('click', () => {
    state.view = tab.dataset.view;
    return loadView();
  });
}
loadView();
