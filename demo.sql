USE trvp_library;

-- Остаток и держатели экземпляров после выдачи, перевода и возврата.
SELECT
    b.title AS `Книга`,
    b.total AS `Всего`,
    COUNT(l.id) AS `На руках`,
    b.total - COUNT(l.id) AS `В наличии`,
    COALESCE(GROUP_CONCAT(r.name ORDER BY r.name SEPARATOR ', '), '—') AS `У кого на руках`
FROM trvp_library.books AS b
LEFT JOIN trvp_library.loans AS l ON l.book_id = b.id
LEFT JOIN trvp_library.readers AS r ON r.id = l.reader_id
WHERE b.id = 'B-4' OR b.title = 'Тестовая книга'
GROUP BY b.id, b.title, b.total
ORDER BY b.title;

-- Активные выдачи Анны Морозовой и Дмитрия Соколова.
SELECT r.id AS `ID читателя`, r.name AS `Читатель`, b.title AS `Книга`
FROM trvp_library.loans AS l
JOIN trvp_library.readers AS r ON r.id = l.reader_id
JOIN trvp_library.books AS b ON b.id = l.book_id
WHERE r.id IN ('R-1001', 'R-1002')
ORDER BY r.id, b.title;

-- Добавьте «Тестовый Читатель», измените его ФИО и удалите запись.
SELECT id AS `ID`, name AS `ФИО`
FROM trvp_library.readers
WHERE name LIKE 'Тестовый%'
ORDER BY name;
