import { randomUUID } from 'node:crypto';
import mysql from 'mysql2/promise';

export const loanLimit = 3;

export class RequestError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function fail(status, code, message) {
  throw new RequestError(status, code, message);
}

function requiredText(value, label) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 160) {
    fail(400, 'INVALID_FIELD', `Поле «${label}» должно содержать от 1 до 160 символов.`);
  }
  return value.trim().replace(/\s+/gu, ' ');
}

function bookFields({ author, title, total }) {
  if (!Number.isSafeInteger(total) || total < 0 || total > 2147483647) {
    fail(400, 'INVALID_TOTAL', 'Количество экземпляров должно быть целым числом от 0 до 2147483647.');
  }
  return [requiredText(author, 'ФИО автора'), requiredText(title, 'Название'), total];
}

async function execute(db, sql, params = []) {
  const [result] = await db.execute(sql, params);
  return result;
}

async function first(db, sql, params) {
  const [row] = await execute(db, sql, params);
  return row;
}

function withAvailability(book) {
  return { ...book, available: book.total - book.issued };
}

const booksSelect = `
  SELECT id, author, title, total,
    (SELECT COUNT(*) FROM loans WHERE book_id = books.id) AS issued
  FROM books
`;
const loansSelect = 'SELECT id, reader_id AS readerId, book_id AS bookId FROM loans';

export async function openLibrary(config) {
  const pool = mysql.createPool({ ...config, charset: 'utf8mb4_unicode_ci' });
  try {
    await pool.query('SELECT 1 FROM readers, books, loans LIMIT 0');
  } catch (error) {
    await pool.end();
    throw error;
  }

  async function transaction(action) {
    const connection = await pool.getConnection();
    try {
      await connection.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
      await connection.beginTransaction();
      try {
        const result = await action(connection);
        await connection.commit();
        return result;
      } catch (error) {
        await connection.rollback();
        throw error;
      }
    } finally {
      connection.release();
    }
  }

  async function getReader(id, db = pool, lock = false) {
    const reader = await first(db, 'SELECT id, name FROM readers WHERE id = ?' + (lock ? ' FOR UPDATE' : ''), [id]);
    if (!reader) fail(404, 'READER_NOT_FOUND', 'Читатель не найден.');
    return reader;
  }

  async function getBook(id, db = pool, lock = false) {
    if (lock && !await first(db, 'SELECT id FROM books WHERE id = ? FOR UPDATE', [id])) {
      fail(404, 'BOOK_NOT_FOUND', 'Книга не найдена.');
    }
    const book = await first(db, booksSelect + ' WHERE id = ?', [id]);
    if (!book) fail(404, 'BOOK_NOT_FOUND', 'Книга не найдена.');
    return withAvailability(book);
  }

  async function getLoan(id, db = pool, lock = false) {
    const loan = await first(db, loansSelect + ' WHERE id = ?' + (lock ? ' FOR UPDATE' : ''), [id]);
    if (!loan) fail(404, 'LOAN_NOT_FOUND', 'Выдача не найдена.');
    return loan;
  }

  async function countReaderLoans(db, readerId) {
    const row = await first(db, 'SELECT COUNT(*) AS count FROM loans WHERE reader_id = ?', [readerId]);
    return row.count;
  }

  async function validateRecipient(db, readerId, bookId) {
    await getReader(readerId, db, true);
    const duplicate = await first(db, 'SELECT id FROM loans WHERE reader_id = ? AND book_id = ?', [readerId, bookId]);
    const atLimit = await countReaderLoans(db, readerId) >= loanLimit;
    if (duplicate && atLimit) {
      fail(409, 'DUPLICATE_AND_LIMIT', `Эта книга уже есть у читателя. Также достигнут лимит — ${loanLimit} книги.`);
    }
    if (duplicate) fail(409, 'DUPLICATE_LOAN', 'Эта книга уже есть у читателя.');
    if (atLimit) fail(409, 'LOAN_LIMIT', `Достигнут лимит — ${loanLimit} книги на читателя.`);
  }

  async function writeBook(db, sql, params) {
    try {
      await execute(db, sql, params);
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') {
        fail(409, 'DUPLICATE_BOOK', 'Книга с таким названием и автором уже есть в каталоге.');
      }
      throw error;
    }
  }

  return {
    close: () => pool.end(),
    readers: () => execute(pool, 'SELECT id, name FROM readers ORDER BY name, id'),
    books: async () => (await execute(pool, booksSelect + ' ORDER BY title, id')).map(withAvailability),
    loans: () => execute(pool, loansSelect + ' ORDER BY id'),
    getReader,
    getBook,
    getLoan,
    async addReader(data) {
      const name = requiredText(data.name, 'ФИО');
      const id = randomUUID();
      await execute(pool, 'INSERT INTO readers (id, name) VALUES (?, ?)', [id, name]);
      return { id, name };
    },
    async updateReader(id, data) {
      if (Object.hasOwn(data, 'id')) fail(400, 'IMMUTABLE_ID', 'ID читателя нельзя изменить.');
      const name = requiredText(data.name, 'ФИО');
      return transaction(async db => {
        await getReader(id, db, true);
        await execute(db, 'UPDATE readers SET name = ? WHERE id = ?', [name, id]);
        return { id, name };
      });
    },
    removeReader(id) {
      return transaction(async db => {
        await getReader(id, db, true);
        if (await countReaderLoans(db, id)) {
          fail(409, 'READER_HAS_LOANS', 'Верните или переведите все книги читателя перед удалением.');
        }
        await execute(db, 'DELETE FROM readers WHERE id = ?', [id]);
      });
    },
    async addBook(data) {
      const [author, title, total] = bookFields(data);
      const id = randomUUID();
      await writeBook(pool, 'INSERT INTO books (id, author, title, total) VALUES (?, ?, ?, ?)', [id, author, title, total]);
      return { id, author, title, total, issued: 0, available: total };
    },
    updateBook(id, data) {
      return transaction(async db => {
        const book = await getBook(id, db, true);
        const [author, title, total] = bookFields({ ...book, ...data });
        if (total < book.issued) {
          fail(409, 'TOTAL_BELOW_ISSUED', `Количество экземпляров не может быть меньше выданного: ${book.issued}.`);
        }
        await writeBook(db, 'UPDATE books SET author = ?, title = ?, total = ? WHERE id = ?', [author, title, total, id]);
        return getBook(id, db);
      });
    },
    removeBook(id) {
      return transaction(async db => {
        const book = await getBook(id, db, true);
        if (book.issued) fail(409, 'BOOK_IS_ISSUED', 'Перед удалением книги верните все выданные экземпляры.');
        await execute(db, 'DELETE FROM books WHERE id = ?', [id]);
      });
    },
    issue(data) {
      const readerId = requiredText(data.readerId, 'Читатель');
      const bookId = requiredText(data.bookId, 'Книга');
      return transaction(async db => {
        const book = await getBook(bookId, db, true);
        await validateRecipient(db, readerId, bookId);
        if (!book.available) fail(409, 'OUT_OF_STOCK', 'В библиотеке нет свободных экземпляров этой книги.');
        const id = randomUUID();
        await execute(db, 'INSERT INTO loans (id, reader_id, book_id) VALUES (?, ?, ?)', [id, readerId, bookId]);
        return { id, readerId, bookId };
      });
    },
    transfer(id, data) {
      const readerId = requiredText(data.readerId, 'Получатель');
      return transaction(async db => {
        const loan = await getLoan(id, db, true);
        if (loan.readerId === readerId) fail(409, 'SAME_READER', 'Выберите другого читателя.');
        await validateRecipient(db, readerId, loan.bookId);
        await execute(db, 'UPDATE loans SET reader_id = ? WHERE id = ?', [readerId, id]);
        return { ...loan, readerId };
      });
    },
    async returnBook(id) {
      const result = await execute(pool, 'DELETE FROM loans WHERE id = ?', [id]);
      if (!result.affectedRows) fail(404, 'LOAN_NOT_FOUND', 'Выдача не найдена.');
    },
  };
}
