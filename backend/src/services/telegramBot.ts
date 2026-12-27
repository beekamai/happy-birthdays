/* Answers /start in the login bot with a `login_url` button. Telegram opens the site
   with the same signed payload the Login Widget sends, but for the account that is
   active in the app, so it is the way in when the widget is stuck on another account. */

import { BASE_URL, IS_DEV, TG_BOT_TOKEN } from "../config/constants";
import Logger from "../utils/Logger";

/** Production only: Telegram allows one poller per token and takes only https links. */
export const BOT_LOGIN_ENABLED = !IS_DEV && !!TG_BOT_TOKEN && BASE_URL.startsWith("https://");

const LOGIN_URL = URL.canParse("/account", BASE_URL) ? new URL("/account", BASE_URL).href : "";
const POLL_SECONDS = 50;
const RETRY_MS = 5_000;

interface ApiReply<T> {
    ok: boolean;
    result?: T;
    description?: string;
}

interface Update {
    update_id: number;
    message?: {
        text?: string;
        chat: { id: number; type: string };
        from?: { username?: string; language_code?: string };
    };
}

async function call<T>(method: string, body: object, timeoutMs: number): Promise<ApiReply<T>> {
    try {
        const res = await fetch(`https://api.telegram.org/bot${TG_BOT_TOKEN}/${method}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(timeoutMs),
        });
        return (await res.json()) as ApiReply<T>;
    } catch (error) {
        /* Only the name: the error itself can carry the URL, and the token is in it. */
        return { ok: false, description: error instanceof Error ? error.name : "unknown error" };
    }
}

const TEXTS = {
    ru: {
        open: (name: string) => `Нажми кнопку, и сайт откроется под аккаунтом @${name}.`,
        button: "Войти на сайт",
        noUsername:
            "У этого аккаунта нет @username, а сайт узнаёт людей по нему. Добавь его в настройках Telegram и снова отправь /start.",
    },
    en: {
        open: (name: string) => `Tap the button to open the site as @${name}.`,
        button: "Sign in",
        noUsername:
            "This account has no @username, and the site recognises people by it. Add one in Telegram settings and send /start again.",
    },
};

async function answer({ message }: Update): Promise<void> {
    if (message?.chat.type !== "private" || !/^\/start(\s|$)/.test(message.text ?? "")) return;

    const text = TEXTS[message.from?.language_code?.startsWith("ru") ? "ru" : "en"];
    const username = message.from?.username;
    const reply = await call(
        "sendMessage",
        username
            ? {
                  chat_id: message.chat.id,
                  text: text.open(username),
                  reply_markup: {
                      inline_keyboard: [
                          [{ text: text.button, login_url: { url: LOGIN_URL } }],
                      ],
                  },
              }
            : { chat_id: message.chat.id, text: text.noUsername },
        10_000,
    );
    if (!reply.ok) Logger.warn("TelegramBot", `reply not sent: ${reply.description}`);
}

/** Answer the bot until the process exits. */
export async function startTelegramBot(): Promise<void> {
    if (!BOT_LOGIN_ENABLED) {
        Logger.info("TelegramBot", "bot login is off: needs production, TG_BOT_TOKEN and an https BASE_URL");
        return;
    }

    let offset = 0;
    let failing = false;
    for (;;) {
        const updates = await call<Update[]>(
            "getUpdates",
            { offset, timeout: POLL_SECONDS, allowed_updates: ["message"] },
            (POLL_SECONDS + 10) * 1000,
        );
        if (!updates.ok || !updates.result) {
            if (!failing) Logger.warn("TelegramBot", `polling failed: ${updates.description}`);
            failing = true;
            await Bun.sleep(RETRY_MS);
            continue;
        }
        if (failing) Logger.info("TelegramBot", "polling recovered");
        failing = false;
        for (const update of updates.result) offset = update.update_id + 1;
        await Promise.all(updates.result.map(answer));
    }
}
