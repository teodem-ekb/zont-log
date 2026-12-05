import fs from 'fs';
import path from 'path';
import type { Config } from './types';

// ---------- Настройки ----------
// Приоритет источников (от низшего к высшему):
// 1) Файл config.json (копия config.example.json)
// 2) Переменные окружения ZONT_HOST / ZONT_USER / ZONT_PASS
// 3) Аргументы командной строки --host --user --pass (высший приоритет)

export function loadConfig(): Config {
    const cfg: Config = { host: '', user: '', pass: '' };

    const cfgPath = path.join(__dirname, '..', 'config.json');
    if (fs.existsSync(cfgPath)) {
        Object.assign(cfg, JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as Partial<Config>);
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
