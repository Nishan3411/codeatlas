"use client";

import { useCallback, useEffect, useState } from "react";

const TOKEN_KEY = "codeatlas-token";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function setToken(token: string) {
  sessionStorage.setItem(TOKEN_KEY, token);
}

function headers(json: boolean): HeadersInit {
  const token = typeof window === "undefined" ? null : sessionStorage.getItem(TOKEN_KEY);
  return { ...(json && { "Content-Type": "application/json" }), ...(token && { Authorization: `Bearer ${token}` }) };
}

async function request(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}) {
  let response: Response;
  try {
    response = await fetch(path, {
      method: init.method,
      signal: init.signal,
      headers: headers(init.body !== undefined),
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new ApiError(0, "The CodeAtlas server cannot be reached. Is it still running?");
  }
  if (!response.ok) {
    const detail = await response.json().then(
      (body) => body.detail,
      () => null,
    );
    throw new ApiError(response.status, typeof detail === "string" ? detail : `The request failed (${response.status}).`);
  }
  return response;
}

export async function api<T>(path: string, init?: { method?: string; body?: unknown; signal?: AbortSignal }): Promise<T> {
  const response = await request(path, init);
  return (response.status === 204 ? null : await response.json()) as T;
}

/** A plain link cannot carry the access token, so fetch the file and save it from memory. */
export async function download(path: string, name: string) {
  const url = URL.createObjectURL(await (await request(path)).blob());
  const link = Object.assign(document.createElement("a"), { href: url, download: name });
  link.click();
  URL.revokeObjectURL(url);
}

export function query(params: Record<string, string | number | boolean | null | undefined>): string {
  const out = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined && value !== "") out.set(key, String(value));
  }
  const text = out.toString();
  return text ? `?${text}` : "";
}

export interface Loaded<T> {
  data: T | null;
  error: ApiError | null;
  loading: boolean;
  reload: () => void;
}

/** GET a path and refetch when it changes. A null path means there is nothing to load yet. */
export function useApi<T>(path: string | null): Loaded<T> {
  const [state, setState] = useState<{ path: string | null; data: T | null; error: ApiError | null }>({
    path: null,
    data: null,
    error: null,
  });
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (path === null) return;
    const abort = new AbortController();
    api<T>(path, { signal: abort.signal }).then(
      (data) => setState({ path, data, error: null }),
      (error) => {
        if (!abort.signal.aborted) setState({ path, data: null, error });
      },
    );
    return () => abort.abort();
  }, [path, round]);
  const current = state.path === path;
  return {
    data: current ? state.data : null,
    error: current ? state.error : null,
    loading: path !== null && !current,
    reload: useCallback(() => setRound((r) => r + 1), []),
  };
}
