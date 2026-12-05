/**
 * zont-log — подключение к контроллеру ZONT по локальному WebSocket.
 *
 * Сценарий: соединение -> аутентификация -> список объектов (req_ids:255)
 * -> запрос состояния каждого объекта -> периодический опрос раз в минуту
 * -> лог всех push-сообщений контроллера.
 *
 * Протокол: неофициальная документация PROTOCOL.md из проекта
 * https://github.com/asamofalov/zont-local (уровни подтверждённости команд L0..L3).
 * Работает на локальном веб-интерфейсе контроллера (прошивки 482+).
 *
 * Запуск: npm start
 * (или npx tsx src/index.ts --host 192.168.1.50 --user Пользователь --pass secret)
 */

import path from 'path';
import { loadConfig } from './config';
import { createLogger } from './logger';
import { createZontClient } from './client';

const config = loadConfig();

// ---------- Лог ----------
const logDir = path.join(__dirname, '..', 'logs');
const logger = createLogger(logDir);

const client = createZontClient({
    config,
    logger,
    onStop: () => {
        logger.close();
        process.exit(0);
    },
});

// Корректное завершение по Ctrl+C
process.on('SIGINT', () => {
    logger.log('Останов по SIGINT.');
    client.stop();
});

client.start(); // первый запуск

// Наблюдение: контроллер сам пушит изменения по мере появления, плюс
// раз в минуту клиент сам опрашивает состояния — как родной клиент ZONT.
