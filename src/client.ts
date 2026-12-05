import WebSocket from 'ws';
import { AUTH_OK, buildAuth, buildRequestIds, buildRequestState } from './protocol';
import type { Config } from './types';
import type { Logger } from './logger';

/** Публичный интерфейс клиента. */
export type ZontClient = {
    start: () => void;
    stop: () => void;
};

type ZontClientOptions = {
    config: Config;
    logger: Logger;
    /** Пауза перед переподключением после разрыва, мс. */
    reconnectDelayMs?: number;
    /** Интервал опроса состояний всех объектов, мс. */
    pollIntervalMs?: number;
    /** Интервал проверки живости соединения (ping), мс. */
    pingIntervalMs?: number;
    /** Колбэк при штатной остановке (нужен, чтобы завершить процесс). */
    onStop: () => void;
};

const DEFAULT_RECONNECT_DELAY_MS = 5_000;
const DEFAULT_POLL_INTERVAL_MS = 60_000;
const DEFAULT_PING_INTERVAL_MS = 30_000;

/**
 * Создаёт клиент контроллера ZONT: соединение -> аутентификация -> список
 * объектов (req_ids:255) -> запрос состояния каждого объекта -> периодический
 * опрос раз в минуту -> лог всех push-сообщений контроллера.
 *
 * Клиент сам восстанавливает соединение после разрыва и следит за живостью
 * канала (keepalive по ping/pong).
 */
export function createZontClient(options: ZontClientOptions): ZontClient {
    const { config, logger, onStop } = options;
    const reconnectDelayMs = options.reconnectDelayMs ?? DEFAULT_RECONNECT_DELAY_MS;
    const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    const pingIntervalMs = options.pingIntervalMs ?? DEFAULT_PING_INTERVAL_MS;

    let ws: WebSocket | null = null;
    let authed = false;
    let isAlive = true;
    let stopping = false;
    let finished = false;

    const pending: string[] = [];
    const knownIds = new Set<number>();

    let reconnectTimer: NodeJS.Timeout | null = null;
    let flushTimer: NodeJS.Timeout | null = null;
    let pollTimer: NodeJS.Timeout | null = null;
    let pingTimer: NodeJS.Timeout | null = null;

    /** Запустить клиент: таймеры обслуживания + первое подключение. */
    function start(): void {
        // Периодический опрос состояний (как родной клиент) — гарантирует свежие
        // данные, даже если контроллер не пушит изменения, и работает как keepalive.
        pollTimer = setInterval(pollStates, pollIntervalMs);
        // Keepalive: проверка живости TCP-канала.
        pingTimer = setInterval(checkAlive, pingIntervalMs);
        connect();
    }

    /** Корректная остановка: без переподключения, с завершением процесса. */
    function stop(): void {
        if (stopping) return;
        stopping = true;
        clearTimers();
        if (ws && ws.readyState !== WebSocket.CLOSED) {
            ws.close();
        } else {
            finish();
        }
    }

    // ---------- Подключение ----------
    function connect(): void {
        isAlive = true;
        const socket = new WebSocket(`ws://${config.host}/ws`);
        ws = socket;

        socket.on('open', () => {
            logger.log(`Соединение открыто: ws://${config.host}/ws`);
            logger.log('Отправляю аутентификацию...');
            // L3: {"user":"<username>","pass":"<password>"} -> {"auth":200} | {"auth":401}
            socket.send(buildAuth(config.user, config.pass));
        });

        socket.on('message', (data: WebSocket.RawData) => handleMessage(data));

        socket.on('pong', () => {
            isAlive = true;
        });

        socket.on('error', (err: Error) => logger.log(`Ошибка соединения: ${err.message}`));

        socket.on('close', (code: number) => handleClose(code));
    }

    function handleMessage(data: WebSocket.RawData): void {
        let msg: Record<string, unknown>;
        try {
            msg = JSON.parse(data.toString()) as Record<string, unknown>;
        } catch {
            logger.log(`RAW (не JSON): ${data.toString().slice(0, 200)}`);
            return;
        }

        // ---- Ответ на аутентификацию ----
        if (typeof msg.auth === 'number') {
            if (msg.auth === AUTH_OK) {
                authed = true;
                logger.log('Аутентификация успешна. Запрашиваю список объектов...');
                // L3: {"req_ids":255} — все известные контроллеру ID
                ws?.send(buildRequestIds());
            } else {
                logger.log(`ОШИБКА АУТЕНТИФИКАЦИИ: auth=${msg.auth}`);
                logger.log('Проверь логин (имя пользователя контроллера) и пароль');
                logger.log('(пароль для управления с другого телефонного номера).');
                stop(); // переподключаться с неверным паролем смысла нет
            }
            return;
        }

        // ---- Список ID ----
        if (Array.isArray(msg.ids)) {
            const ids = msg.ids as number[];
            ids.forEach((id) => knownIds.add(id));
            logger.log(`Получено объектов: ${ids.length}`);
            for (const id of knownIds) {
                pending.push(buildRequestState(id));
            }
            flushPending();
            return;
        }

        // ---- Состояние объекта / прочие push-сообщения ----
        // До аутентификации контроллер тоже присылает сообщения — валидным
        // состоянием их считать нельзя, игнорируем.
        if (!authed) return;
        logger.log(JSON.stringify(msg));
    }

    function handleClose(code: number): void {
        if (stopping) {
            logger.log('Соединение закрыто (останов).');
            finish();
            return;
        }
        logger.log(`Соединение закрыто (код ${code}). Переподключение через ${reconnectDelayMs / 1000} секунд...`);
        authed = false;
        reconnectTimer = setTimeout(connect, reconnectDelayMs);
    }

    // ---------- Отправка очереди запросов состояния ----------
    function flushPending(): void {
        // Пачками по 5 с паузой 200 мс — не заваливаем контроллер
        const batch = pending.splice(0, 5);
        batch.forEach((m) => ws?.send(m));
        if (pending.length > 0) {
            flushTimer = setTimeout(flushPending, 200);
        }
    }

    // ---------- Периодический опрос состояний ----------
    function pollStates(): void {
        const socket = ws;
        if (!authed || !socket || socket.readyState !== WebSocket.OPEN) return;
        for (const id of knownIds) {
            socket.send(buildRequestState(id));
        }
    }

    // ---------- Keepalive ----------
    function checkAlive(): void {
        const socket = ws;
        if (!socket || socket.readyState !== WebSocket.OPEN) return;
        if (!isAlive) {
            logger.log('Соединение не отвечает на ping — рву и переподключаюсь');
            socket.terminate(); // вызовет 'close' -> переподключение
            return;
        }
        isAlive = false;
        socket.ping();
    }

    // ---------- Завершение ----------
    function finish(): void {
        if (finished) return;
        finished = true;
        onStop();
    }

    function clearTimers(): void {
        if (reconnectTimer) clearTimeout(reconnectTimer);
        if (flushTimer) clearTimeout(flushTimer);
        if (pollTimer) clearInterval(pollTimer);
        if (pingTimer) clearInterval(pingTimer);
        reconnectTimer = null;
        flushTimer = null;
        pollTimer = null;
        pingTimer = null;
    }

    return { start, stop };
}
