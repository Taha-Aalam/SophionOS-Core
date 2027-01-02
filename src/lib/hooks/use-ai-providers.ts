"use client";

import { useCallback, useEffect, useState } from "react";
import type { ProviderCredentialMeta } from "@/lib/services/provider-credentials.service";

async function apiFetch<T>(input: string, init?: RequestInit): Promise<T> {
  const res = await fetch(input, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  if (!res.ok) {
    throw new Error(json?.error?.message ?? `Request failed (${res.status})`);
  }
  return json?.data as T;
}

export interface ConnectProviderPayload {
  provider: string;
  apiKey: string;
  baseUrl?: string | null;
  model?: string | null;
  label?: string | null;
}

type ProviderState = {
  providers: ProviderCredentialMeta[];
} & (
  | { request: symbol; error: null }
  | { request: null; error: string | null }
);

export function useAiProviders() {
  const [state, setState] = useState<ProviderState>({
    providers: [],
    request: Symbol(),
    error: null,
  });

  const refresh = useCallback(async () => {
    // Only the still-current load may publish its result.
    const request = Symbol();
    setState((prev) => ({ ...prev, request, error: null }));
    try {
      const data = await apiFetch<ProviderCredentialMeta[]>(
        "/api/v1/user/ai-providers",
      );
      setState((prev) => prev.request === request
        ? { providers: data ?? [], request: null, error: null }
        : prev);
    } catch (err) {
      const error = err instanceof Error ? err.message : "Failed to load AI providers";
      setState((prev) => prev.request === request
        ? { ...prev, request: null, error }
        : prev);
    }
  }, []);

  /* eslint-disable react-hooks/set-state-in-effect -- mount fetch */
  useEffect(() => {
    void refresh();
  }, [refresh]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const connect = useCallback(async (payload: ConnectProviderPayload) => {
    const meta = await apiFetch<ProviderCredentialMeta>(
      "/api/v1/user/ai-providers",
      { method: "PUT", body: JSON.stringify(payload) },
    );
    setState((prev) => ({
      providers: [meta, ...prev.providers.filter((p) => p.provider !== meta.provider)],
      request: null,
      error: null,
    }));
    return meta;
  }, []);

  const disconnect = useCallback(async (provider: string) => {
    await apiFetch(`/api/v1/user/ai-providers?provider=${provider}`, {
      method: "DELETE",
    });
    setState((prev) => ({
      providers: prev.providers.filter((p) => p.provider !== provider),
      request: null,
      error: null,
    }));
  }, []);

  return {
    providers: state.providers,
    loading: state.request !== null,
    error: state.error,
    refresh,
    connect,
    disconnect,
  };
}
