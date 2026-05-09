import type { LogtoConfig } from "@logto/vue";

export const logtoConfig: LogtoConfig = {
  endpoint: import.meta.env.VITE_LOGTO_ENDPOINT,
  appId: import.meta.env.VITE_LOGTO_APP_ID,
  scopes: ["openid", "profile", "email"],
};

export const callbackUrl = `${window.location.origin}/callback`;
export const postSignOutUrl = `${window.location.origin}/`;
