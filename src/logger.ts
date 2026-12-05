import fs from 'fs';
import path from 'path';

/** Логгер, дублирующий строки в консоль и в файл. */
export type Logger = {
    log: (msg: string) => void;
    close: () => void;
};

/**
 * Создаёт логгер, который пишет в консоль и в файл
 * logs/zont-ГГГГ-ММ-ДД.log внутри переданного каталога.
 */
export function createLogger(logDir: string): Logger {
    if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
    const stamp = new Date().toISOString().slice(0, 10);
    const stream = fs.createWriteStream(path.join(logDir, `zont-${stamp}.log`), { flags: 'a' });

    const log = (msg: string): void => {
        const line = `[${new Date().toISOString()}] ${msg}`;
        console.log(line);
        stream.write(line + '\n');
    };

    const close = (): void => {
        stream.end();
    };

    return { log, close };
}
