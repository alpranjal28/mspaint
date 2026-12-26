"use client";

import { useEffect, useState } from "react";
import axios, { AxiosError, AxiosRequestConfig } from "axios";
import { jwtDecode } from "jwt-decode";
import { HTTP_BACKEND_URL } from "../../config";

const TOKEN_KEY = "token";
const USERNAME_KEY = "username";

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(TOKEN_KEY);
}

export function getUsername(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(USERNAME_KEY);
}

export function saveSession(token: string, username?: string) {
  localStorage.setItem(TOKEN_KEY, token);
  if (username) localStorage.setItem(USERNAME_KEY, username);
}

/** Drops the access token but keeps the username, so we know to offer sign-in. */
export function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
}

/** True when the token decodes and has not expired (with a small clock-skew margin). */
export function isTokenFresh(token: string | null): boolean {
  if (!token) return false;
  try {
    const { exp } = jwtDecode<{ exp?: number }>(token);
    return typeof exp === "number" && exp * 1000 > Date.now() + 10_000;
  } catch {
    return false;
  }
}

/** Exchanges the httpOnly refresh cookie for a new access token. Never redirects. */
/**
 * Swaps the refresh cookie for a new access token. False means the server
 * said no (signed out). Can't reach the server: throws, because that says
 * nothing about the session, and signing someone out over bad wifi would
 * lose their unsaved work.
 */
export async function refreshAccessToken(): Promise<boolean> {
  try {
    const { data } = await axios.post<{ token: string; username?: string }>(
      `${HTTP_BACKEND_URL}/refresh-token`,
      {},
      { withCredentials: true }
    );
    if (!data.token) return false;
    saveSession(data.token, data.username);
    return true;
  } catch (err) {
    if (err instanceof AxiosError && !err.response) throw err;
    return false;
  }
}

/**
 * Only allow same-site paths as post-auth destinations. The browser's own
 * parser decides, not the text: it reads "/\\evil.com" and "/<tab>/evil.com"
 * as other sites too. Returns the full URL, so nothing is parsed differently
 * the second time.
 */
export function safeNext(next: string | null | undefined, fallback = "/room") {
  if (!next?.startsWith("/")) return fallback;
  try {
    const url = new URL(next, window.location.origin);
    return url.origin === window.location.origin ? url.href : fallback;
  } catch {
    return fallback;
  }
}

function currentPath() {
  return window.location.pathname + window.location.search;
}

/**
 * Where to send someone without a session: returning users (we've seen their
 * username on this device) go to sign-in, everyone else to sign-up.
 */
export function redirectToAuth(next: string = currentPath()) {
  const page = getUsername() ? "/signin" : "/signup";
  window.location.replace(`${page}?next=${encodeURIComponent(next)}`);
}

export async function signOut() {
  try {
    await axios.post(
      `${HTTP_BACKEND_URL}/logout`,
      {},
      { withCredentials: true }
    );
  } catch {
    // Clearing local state is what matters; the cookie expires on its own.
  }
  clearSession();
  window.location.href = "/";
}

/**
 * Resolves to a usable access token, refreshing it if needed.
 * Returns null when the user has no recoverable session.
 */
/** A token valid right now, or null when signed out. Throws when the server can't be reached. */
export async function ensureSession(): Promise<string | null> {
  const token = getToken();
  if (isTokenFresh(token)) return token;
  if (await refreshAccessToken()) return getToken();
  clearSession();
  return null;
}

export type GateStatus = "checking" | "allowed";

/** Gate for signed-in-only pages: redirects to sign-up/sign-in when there is no session. */
export function useRequireAuth(): GateStatus {
  const [status, setStatus] = useState<GateStatus>("checking");
  useEffect(() => {
    let cancelled = false;
    ensureSession().then(
      (token) => {
        if (cancelled) return;
        if (token) setStatus("allowed");
        else redirectToAuth();
      },
      // Offline: let the page in to show its own "can't reach" state.
      () => !cancelled && setStatus("allowed")
    );
    return () => {
      cancelled = true;
    };
  }, []);
  return status;
}

/** Gate for the sign-in/sign-up pages: signed-in users are sent on to the app. */
export function useRedirectIfAuthed(): GateStatus {
  const [status, setStatus] = useState<GateStatus>("checking");
  useEffect(() => {
    // Only trust a fresh token here; don't hit the network just to render a form.
    if (isTokenFresh(getToken())) {
      const next = new URLSearchParams(window.location.search).get("next");
      window.location.replace(safeNext(next));
    } else {
      setStatus("allowed");
    }
  }, []);
  return status;
}

/**
 * Makes an authenticated request. On 401 it refreshes once and retries once;
 * if that fails the session is over and the user is sent to sign in.
 */
export async function authedRequest<T>(
  config: AxiosRequestConfig
): Promise<T> {
  const send = () =>
    axios.request<T>({
      ...config,
      url: config.url?.startsWith("http")
        ? config.url
        : `${HTTP_BACKEND_URL}${config.url}`,
      headers: { ...config.headers, Authorization: getToken() ?? "" },
    });

  try {
    return (await send()).data;
  } catch (err) {
    if (!(err instanceof AxiosError) || err.response?.status !== 401) throw err;
  }

  if (await refreshAccessToken()) {
    try {
      return (await send()).data;
    } catch (err) {
      if (!(err instanceof AxiosError) || err.response?.status !== 401)
        throw err;
    }
  }

  clearSession();
  redirectToAuth();
  // Keep callers from rendering an error while the redirect happens.
  return new Promise<T>(() => {});
}

export function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof AxiosError) {
    if (!err.response) return "Can't reach the server. Is it running?";
    const msg = err.response.data?.message;
    if (typeof msg === "string" && msg) return msg;
  }
  return fallback;
}
