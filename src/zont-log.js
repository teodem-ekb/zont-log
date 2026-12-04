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
 * (или node src/zont-log.js --host 192.168.1.50 --user Пользователь --pass secret)
 */

const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');

// ---------- Настройки ----------
// 1) Файл config.json (копия config.example.json)
// 2) Переменные окружения ZONT_HOST / ZONT_USER / ZONT_PASS
// 3) Аргументы командной строки --host --user --pass (высший приоритет)

function loadConfig() {
    const cfg = { host: null, user: null, pass: null };

    const cfgPath = path.join(__dirname, '..', 'config.json');
    if (fs.existsSync(cfgPath)) {
        Object.assign(cfg, JSON.parse(fs.readFileSync(cfgPath, 'utf8')));
    }

    if (process.env.ZONT_HOST) cfg.host = process.env.ZONT_HOST;
    if (process.env.ZONT_USER) cfg.user = process.env.ZONT_USER;
    if (process.env.ZONT_PASS) cfg.pass = process.env.ZONT_PASS;

    const args = process.argv.slice(2);
    for (let i = 0; i < args.length - 1; i++) {
        if (args[i] === '--host') cfg.host = args[i + 1];
        if (args[i] === '--user') cfg.user = args[i + 1];
        if (args[i] === '--pass') cfg.pass = args[i + 1];
    }

    if (!cfg.host || !cfg.user) {
        console.error(
            'Не заданы параметры подключения.\n' +
                'Скопируй config.example.json в config.json и заполни host/user/pass\n' +
                'или передай --host <IP> --user <логин> --pass <пароль>\n',
        );
        process.exit(1);
    }
    return cfg;
}

const cfg = loadConfig();

// ---------- Лог ----------
const logDir = path.join(__dirname, '..', 'logs');
if (!fs.existsSync(logDir)) fs.mkdirSync(logDir);

const stamp = new Date().toISOString().slice(0, 10);
const logStream = fs.createWriteStream(path.join(logDir, `zont-${stamp}.log`), {
    flags: 'a',
});

function log(msg) {
    const line = `[${new Date().toISOString()}] ${msg}`;
    console.log(line);
    logStream.write(line + '\n');
}

// ---------- Состояние ----------
let ws = null; // создаётся в connect(), пересоздаётся при каждом переподключении
let authed = false;
let isAlive = true;
let stopping = false; // флаг корректного завершения по Ctrl+C

const pending = []; // запросы состояния, которые шлём после получения списка ID
const knownIds = new Set();

function flushPending() {
    // Пачками по 5 с паузой 200 мс — не заваливаем контроллер
    const batch = pending.splice(0, 5);
    batch.forEach((m) => ws.send(m));
    if (pending.length > 0) setTimeout(flushPending, 200);
}

// ---------- Подключение ----------
function connect() {
    isAlive = true;
    ws = new WebSocket(`ws://${cfg.host}/ws`);

    ws.on('open', () => {
        log(`Соединение открыто: ws://${cfg.host}/ws`);
        log('Отправляю аутентификацию...');
        // L3: {"user":"<username>","pass":"<password>"} -> {"auth":200} | {"auth":401}
        ws.send(JSON.stringify({ user: cfg.user, pass: cfg.pass }));
    });

    ws.on('message', (data) => {
        let msg;
        try {
            msg = JSON.parse(data.toString());
        } catch {
            log(`RAW (не JSON): ${data.toString().slice(0, 200)}`);
            return;
        }

        // ---- Ответ на аутентификацию ----
        if (typeof msg.auth === 'number') {
            if (msg.auth === 200) {
                authed = true;
                log('Аутентификация успешна. Запрашиваю список объектов...');
                // L3: {"req_ids":255} — все известные контроллеру ID
                ws.send(JSON.stringify({ req_ids: 255 }));
            } else {
                log(`ОШИБКА АУТЕНТИФИКАЦИИ: auth=${msg.auth}`);
                log('Проверь логин (имя пользователя контроллера) и пароль');
                log('(пароль для управления с другого телефонного номера).');
                stopping = true; // переподключаться с неверным паролем смысла нет
                ws.close();
            }
            return;
        }

        // ---- Список ID ----
        if (Array.isArray(msg.ids)) {
            msg.ids.forEach((id) => knownIds.add(id));
            log(`Получено объектов: ${msg.ids.length}`);
            for (const id of knownIds) {
                pending.push(JSON.stringify({ id, req_state: 0 }));
            }
            flushPending();
            return;
        }

        // ---- Состояние объекта / прочие push-сообщения ----
        // До аутентификации контроллер тоже присылает сообщения — валидным
        // состоянием их считать нельзя, игнорируем.
        if (!authed) return;
        log(JSON.stringify(msg));
    });

    // ---- Периодический опрос состояний (как родной клиент, раз в минуту) ----
    // Гарантирует свежие данные, даже если контроллер не пушит изменения,
    // и заодно работает как keepalive для соединения.
    setInterval(() => {
        if (!authed || ws.readyState !== WebSocket.OPEN) return;
        for (const id of knownIds) {
            ws.send(JSON.stringify({ id, req_state: 0 }));
        }
    }, 60_000);

    // ---- Keepalive: проверка живости TCP-канала ----
    ws.on('pong', () => {
        isAlive = true;
    });

    setInterval(() => {
        if (ws.readyState !== WebSocket.OPEN) return;
        if (!isAlive) {
            log('Соединение не отвечает на ping — рву и переподключаюсь');
            ws.terminate(); // вызовет 'close' -> переподключение
            return;
        }
        isAlive = false;
        ws.ping();
    }, 30_000);

    ws.on('error', (err) => log(`Ошибка соединения: ${err.message}`));

    ws.on('close', (code) => {
        if (stopping) {
            log('Соединение закрыто (останов).');
            logStream.end();
            return;
        }
        log(`Соединение закрыто (код ${code}). Переподключение через 5 секунд...`);
        authed = false;
        setTimeout(connect, 5_000);
    });
}

// Корректное завершение по Ctrl+C
process.on('SIGINT', () => {
    log('Останов по SIGINT.');
    stopping = true;
    if (ws) ws.close();
});

connect(); // первый запуск

// Наблюдение: контроллер сам пушит изменения по мере появления, плюс
// раз в минуту скрипт сам опрашивает состояния — как родной клиент ZONT.
