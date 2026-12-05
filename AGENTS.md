# AGENTS.md

Соглашения проекта для агентов и участников. Соблюдать во всём коде в `src/`.

## Экспорты

- **Не использовать `export default`.** Только именованные экспорты
  (`export function`, `export const`, `export type`) и импорты
  вида `import { name } from './module'`.

    ```ts
    // хорошо
    export function loadConfig(): Config {}
    import { loadConfig } from './config';

    // плохо
    export default function loadConfig() {}
    import loadConfig from './config';
    ```

## Классы

- **Не использовать классы без явного указания.** По умолчанию — обычные
  функции и фабрики, возвращающие объект с методами (состояние держим в
  замыкании, а не в полях класса).

    ```ts
    // хорошо
    export function createLogger(logDir: string): Logger {
        // ...
        return { log, close };
    }

    // плохо (если класс не запрошен явно)
    export class Logger {}
    ```

## Типы

- **Вместо `interface` использовать `type`.**

    ```ts
    // хорошо
    export type Config = { host: string; user: string; pass: string };

    // плохо
    export interface Config {
        host: string;
        user: string;
        pass: string;
    }
    ```

## Пакетный менеджер

- Проект использует **Yarn 4** (Berry) через Corepack; точная версия
  зафиксирована полем `packageManager` в `package.json`.
- Лок — `yarn.lock`, он коммитится. `package-lock.json` не используется.
- Раскладка зависимостей — классическая `node_modules`
  (`nodeLinker: node-modules` в `.yarnrc.yml`), чтобы `tsx` и `tsc`
  работали без Plug'n'Play.

## Прочее

- TypeScript в strict-режиме; код должен проходить `yarn typecheck`.
- Модули `src/` импортируются по относительным путям, без default-экспортов.
- Комментарии и сообщения для пользователя — на русском языке.
