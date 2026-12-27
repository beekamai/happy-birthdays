import { useEffect, useRef, useState } from "react";

import {
  ApiError,
  loginWithTelegram,
  type AuthConfig,
  type TelegramAuthData,
} from "./adminApi.ts";
import { useT } from "../lib/i18n.ts";

/* Telegram Login Widget wrapper.

   The official widget is an injected <script> that renders an iframe button and,
   on success, calls a GLOBAL callback named by `data-onauth="<fn>(user)"`. We
   register that callback on `window` under a unique name, have it POST the user
   object to our backend, then notify the parent via `onLogin()`. Both the script
   tag and the global are cleaned up on unmount so re-mounts don't leak.

   When the bot token isn't configured yet (`config.enabled === false`) there is
   nothing to log into, so we render a cozy notice instead of the widget. */

interface TelegramLoginButtonProps {
  config: AuthConfig;
  /** Called after a successful session exchange; resolves to false when no session stuck. */
  onLogin: () => Promise<boolean>;
}

/* A monotonically increasing id keeps each mount's global callback unique. */
let callbackSeq = 0;

const TG_OAUTH_ORIGIN = "https://oauth.telegram.org";

export function TelegramLoginButton({
  config,
  onLogin,
}: TelegramLoginButtonProps) {
  const { t } = useT();
  const containerRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [widgetRound, setWidgetRound] = useState(0);
  const stopSwitchRef = useRef<(() => void) | null>(null);

  const signIn = (user: TelegramAuthData) => {
    setBusy(true);
    setError(null);
    loginWithTelegram(user)
      .then(() => onLogin())
      .then((signedIn) => {
        if (!signedIn) setError(t("tg.sessionLost"));
      })
      .catch((e: unknown) => {
        if (e instanceof ApiError && e.message === "no_username") setError(t("tg.noUsername"));
        else setError(e instanceof Error ? e.message : t("tg.loginFailed"));
      })
      .finally(() => setBusy(false));
  };
  const signInRef = useRef(signIn);
  signInRef.current = signIn;

  useEffect(() => () => stopSwitchRef.current?.(), []);

  /* The widget's account lives in a cookie of oauth.telegram.org, out of reach of this
     site and of web.telegram.org. Its logout page drops that cookie and continues to a
     fresh login, which reports back to the opener like Telegram's own login popup. */
  const switchAccount = () => {
    stopSwitchRef.current?.();
    setError(null);
    const query = new URLSearchParams({
      bot_id: config.botId,
      origin: window.location.origin,
      request_access: "write",
      return_to: window.location.href,
    });
    const popup = window.open(
      `${TG_OAUTH_ORIGIN}/auth/logout?${query}`,
      "telegram_oauth_switch",
      "width=550,height=470",
    );
    if (!popup) {
      setError(t("tg.popupBlocked"));
      return;
    }

    const onMessage = (event: MessageEvent) => {
      if (event.source !== popup || event.origin !== TG_OAUTH_ORIGIN) return;
      try {
        const data = JSON.parse(event.data) as { event?: string; result?: TelegramAuthData };
        if (data.event === "auth_result" && data.result) signInRef.current(data.result);
      } catch {
        /* not a login result */
      }
    };
    window.addEventListener("message", onMessage);

    let closedTicks = 0;
    const timer = window.setInterval(() => {
      /* One extra tick lets a result posted right before the close arrive. */
      if (!popup.closed || ++closedTicks < 2) return;
      stop();
      setWidgetRound((n) => n + 1);
    }, 300);
    const stop = () => {
      window.clearInterval(timer);
      window.removeEventListener("message", onMessage);
      stopSwitchRef.current = null;
    };
    stopSwitchRef.current = stop;
  };

  useEffect(() => {
    if (!config.enabled || !config.botUsername) return;
    const container = containerRef.current;
    if (!container) return;

    const callbackName = `__tgAdminAuth_${++callbackSeq}`;
    const win = window as unknown as Record<string, unknown>;

    win[callbackName] = (user: TelegramAuthData) => signInRef.current(user);

    const script = document.createElement("script");
    script.src = "https://telegram.org/js/telegram-widget.js?22";
    script.async = true;
    script.setAttribute("data-telegram-login", config.botUsername);
    script.setAttribute("data-size", "large");
    script.setAttribute("data-userpic", "true");
    script.setAttribute("data-request-access", "write");
    script.setAttribute("data-onauth", `${callbackName}(user)`);
    container.appendChild(script);

    return () => {
      delete win[callbackName];
      container.innerHTML = "";
    };
  }, [config.enabled, config.botUsername, widgetRound]);

  if (!config.enabled) {
    return (
      <div className="rounded-[var(--radius-md)] border-[2px] border-dashed border-[var(--color-muted)] bg-[var(--color-cream)] px-5 py-4 text-center text-sm text-[var(--color-text-soft)]">
        <span className="mb-1 block text-2xl select-none" aria-hidden="true">
          🔧
        </span>
        {t("tg.notConfigured")}{" "}
        <code className="rounded bg-[var(--color-muted)]/50 px-1 font-mono text-[var(--color-text)]">
          TG_BOT_TOKEN
        </code>{" "}
        {t("tg.notConfiguredEnv")}
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-3">
      <div ref={containerRef} className="min-h-[48px]" />
      {busy && (
        <p className="text-sm text-[var(--color-text-soft)]">{t("tg.signingIn")}</p>
      )}
      {error && (
        <p className="text-sm font-bold text-[var(--color-lantern)]">{error}</p>
      )}
      {config.botId && (
        <button
          type="button"
          onClick={switchAccount}
          className="min-h-11 px-3 text-sm font-bold text-[var(--color-text-soft)] underline underline-offset-4 transition-colors hover:text-[var(--color-text)]"
        >
          {t("tg.switchAccount")}
        </button>
      )}
    </div>
  );
}
