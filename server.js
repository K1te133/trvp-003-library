import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { loanLimit, openLibrary, RequestError } from './db.js';

const port = Number(process.env.PORT ?? 3000);
let library;
try {
  const caFile = process.env.DB_SSL_CA;
  library = await openLibrary({
    host: process.env.DB_HOST ?? '127.0.0.1',
    port: Number(process.env.DB_PORT ?? 3306),
    user: process.env.DB_USER ?? 'root',
    password: process.env.DB_PASSWORD ?? '',
    database: process.env.DB_NAME ?? 'trvp_library',
    ssl: caFile ? { ca: await readFile(caFile) } : undefined,
  });
} catch (error) {
  const message = {
    ENOENT: 'Файл сертификата не найден. Проверьте путь DB_SSL_CA.',
    PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED: 'Укажите путь к сертификату MySQL ca.pem в DB_SSL_CA.',
    ER_ACCESS_DENIED_ERROR: 'Проверьте DB_USER и DB_PASSWORD.',
    ER_BAD_DB_ERROR: 'Выполните schema.sql в DBeaver.',
    ER_NO_SUCH_TABLE: 'Проверьте, что schema.sql выполнен целиком.',
  }[error.code] ?? 'Проверьте параметры подключения и запуск MySQL.';
  console.error(`Не удалось открыть базу MySQL (${error.code ?? 'ошибка подключения'}). ${message}`);
  process.exit(1);
}
const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/styles.css', ['styles.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
]);
const collections = {
  readers: { list: library.readers, get: library.getReader, add: library.addReader, edit: library.updateReader, remove: library.removeReader },
  books: { list: library.books, get: library.getBook, add: library.addBook, edit: library.updateBook, remove: library.removeBook },
  loans: { list: library.loans, get: library.getLoan, add: library.issue, edit: library.transfer, remove: library.returnBook },
};

function respond(response, status, data, headers = {}) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  response.end(data === undefined ? undefined : JSON.stringify(data));
}

async function readJson(request) {
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new RequestError(415, 'UNSUPPORTED_TYPE', 'Передайте данные в формате JSON.');
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > 16_384) {
      request.resume();
      throw new RequestError(413, 'BODY_TOO_LARGE', 'Запрос слишком большой.');
    }
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch {
    // Both invalid JSON and a non-object body receive the same response.
  }
  throw new RequestError(400, 'INVALID_JSON', 'Тело запроса должно содержать JSON-объект.');
}

async function api(request, response, path) {
  const { method } = request;
  if (path === '/api/settings') {
    if (method === 'GET') return respond(response, 200, { loanLimit });
    response.setHeader('Allow', 'GET');
    throw new RequestError(405, 'METHOD_NOT_ALLOWED', 'Метод запроса не поддерживается.');
  }
  const match = /^\/api\/(readers|books|loans)(?:\/([a-zA-Z0-9-]+))?$/.exec(path);
  if (!match) throw new RequestError(404, 'NOT_FOUND', 'Ресурс не найден.');
  const [, resource, id] = match;
  const collection = collections[resource];

  if (method === 'GET') return respond(response, 200, await (id ? collection.get(id) : collection.list()));
  if (method === 'POST' && !id) {
    const result = await collection.add(await readJson(request));
    return respond(response, 201, result, { Location: `/api/${resource}/${result.id}` });
  }
  if (method === 'PATCH' && id) return respond(response, 200, await collection.edit(id, await readJson(request)));
  if (method === 'DELETE' && id) {
    await collection.remove(id);
    return respond(response, 204);
  }
  response.setHeader('Allow', id ? 'GET, PATCH, DELETE' : 'GET, POST');
  throw new RequestError(405, 'METHOD_NOT_ALLOWED', 'Метод запроса не поддерживается.');
}

const server = createServer(async (request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  try {
    const path = new URL(request.url, 'http://localhost').pathname;
    if (path.startsWith('/api/')) return await api(request, response, path);
    const asset = assets.get(path);
    if (!asset) throw new RequestError(404, 'NOT_FOUND', 'Страница не найдена.');
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.setHeader('Allow', 'GET, HEAD');
      throw new RequestError(405, 'METHOD_NOT_ALLOWED', 'Метод запроса не поддерживается.');
    }
    const [file, type] = asset;
    const body = await readFile(new URL(`./public/${file}`, import.meta.url));
    response.writeHead(200, {
      'Content-Type': `${type}; charset=utf-8`,
      'Content-Length': body.length,
      'Cache-Control': 'no-cache',
    });
    response.end(request.method === 'HEAD' ? undefined : body);
  } catch (error) {
    if (error instanceof RequestError) {
      return respond(response, error.status, { code: error.code, message: error.message });
    }
    console.error(error);
    respond(response, 500, { code: 'SERVER_ERROR', message: 'Не удалось обработать запрос. Попробуйте ещё раз.' });
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Абонемент открыт: http://127.0.0.1:${server.address().port}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(() => library.close()));
}
