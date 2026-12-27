CREATE DATABASE trvp_library CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE trvp_library;

CREATE TABLE readers (
    id VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    name VARCHAR(160) NOT NULL
) ENGINE = InnoDB;

CREATE TABLE books (
    id VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    author VARCHAR(160) NOT NULL,
    title VARCHAR(160) NOT NULL,
    total INT NOT NULL,
    CONSTRAINT nonnegative_total CHECK (total >= 0),
    CONSTRAINT unique_book UNIQUE (author, title)
) ENGINE = InnoDB;

CREATE TABLE loans (
    id VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    reader_id VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    book_id VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    CONSTRAINT loan_reader FOREIGN KEY (reader_id) REFERENCES readers(id),
    CONSTRAINT loan_book FOREIGN KEY (book_id) REFERENCES books(id),
    CONSTRAINT unique_loan UNIQUE (reader_id, book_id),
    INDEX loans_by_book (book_id)
) ENGINE = InnoDB;

START TRANSACTION;

INSERT INTO readers (id, name) VALUES
    ('R-1001', 'Морозова Анна Викторовна'),
    ('R-1002', 'Соколов Дмитрий Андреевич'),
    ('R-1003', 'Волкова Елена Павловна'),
    ('R-1004', 'Иванов Максим Игоревич'),
    ('R-1005', 'Кузнецова Мария Олеговна');

INSERT INTO books (id, author, title, total) VALUES
    ('B-1', 'Михаил Афанасьевич Булгаков', 'Мастер и Маргарита', 5),
    ('B-2', 'Антон Павлович Чехов', 'Вишнёвый сад', 3),
    ('B-3', 'Фёдор Михайлович Достоевский', 'Преступление и наказание', 4),
    ('B-4', 'Лев Николаевич Толстой', 'Война и мир', 3),
    ('B-5', 'Александр Сергеевич Пушкин', 'Капитанская дочка', 6),
    ('B-6', 'Иван Сергеевич Тургенев', 'Отцы и дети', 1);

INSERT INTO loans (id, reader_id, book_id) VALUES
    ('L-1', 'R-1001', 'B-1'),
    ('L-2', 'R-1001', 'B-2'),
    ('L-3', 'R-1002', 'B-3'),
    ('L-4', 'R-1004', 'B-6');

COMMIT;
