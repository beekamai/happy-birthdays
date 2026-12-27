import type { TelegramAuthData } from "./adminApi.ts";

/* Login payload that the bot's `login_url` button leaves in the query string. It is
   lifted out as soon as the module loads, so the signed data never stays in the address
   bar or the history. */

function liftFromUrl(): TelegramAuthData | null {
  const params = Object.fromEntries(new URLSearchParams(window.location.search));
  if (!params.id || !params.auth_date || !params.hash) return null;
  window.history.replaceState(window.history.state, "", window.location.pathname);
  /* Values stay strings: the signature is computed over their exact text. */
  return params as unknown as TelegramAuthData;
}

let pending = liftFromUrl();

/** The payload from the URL, once; null afterwards. */
export function takeUrlLogin(): TelegramAuthData | null {
  const data = pending;
  pending = null;
  return data;
}
