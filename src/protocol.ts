/**
 * Примитивы протокола локального WebSocket контроллера ZONT.
 *
 * Протокол неофициальный (уровни подтверждённости команд L0..L3), источник:
 * https://github.com/asamofalov/zont-local/blob/main/PROTOCOL.md
 */

/** Код успешной аутентификации. */
export const AUTH_OK = 200;

/** Запрос всех известных контроллеру ID. */
export const REQ_ALL_IDS = 255;

/** L3: {"user":"<username>","pass":"<password>"} -> {"auth":200} | {"auth":401} */
export function buildAuth(user: string, pass: string): string {
    return JSON.stringify({ user, pass });
}

/** L3: {"req_ids":255} -> {"ids":[...]} — список всех объектов. */
export function buildRequestIds(): string {
    return JSON.stringify({ req_ids: REQ_ALL_IDS });
}

/** L3: {"id":X,"req_state":0} -> состояние объекта с указанным ID. */
export function buildRequestState(id: number): string {
    return JSON.stringify({ id, req_state: 0 });
}
