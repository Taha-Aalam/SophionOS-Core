"use client";
import { useI18n } from "@/components/providers/i18n-provider";

import { useCallback, useEffect, useState } from "react";
import { Check, Copy, KeyRound, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { formatDate, formatDateTime } from "@/lib/format";

interface ApiKeyRecord {
  id: string;
  name: string;
  last_used_at: string | null;
  expires_at: string | null;
  created_at: string | null;
  revoked_at: string | null;
}

async function apiFetch<T>(input: string, init?: RequestInit): Promise<T> {
  const res = await fetch(input, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const message = json?.error?.message ?? `Request failed (${res.status})`;
    throw new Error(message);
  }
  return json?.data as T;
}

export interface ApiKeyManagerProps {
  /** When true, shows the create form. Default true for /settings/api-keys. */
  showCreateForm?: boolean;
}

/**
 * Shared API key management UI — used by /settings/api-keys.
 * /settings/mcp links out to this page instead of embedding.
 */
export function ApiKeyManager({
  showCreateForm = true,
}: ApiKeyManagerProps) {
  const { t } = useI18n();
  const [keys, setKeys] = useState<ApiKeyRecord[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [newKeyName, setNewKeyName] = useState("");
  const [creating, setCreating] = useState(false);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const loadKeys = useCallback(async () => {
    try {
      const data = await apiFetch<ApiKeyRecord[]>("/api/v1/user/api-keys");
      setKeys(data ?? []);
      setLoadFailed(false);
    } catch (err) {
      setLoadFailed(true);
      toast.error(
        err instanceof Error ? err.message : t("apiKeyManager.failedToLoadApiKeys"),
      );
    } finally {
      setLoading(false);
    }
  }, [t]);

  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    void loadKeys();
  }, [loadKeys]);
  /* eslint-enable react-hooks/set-state-in-effect */

  async function createKey() {
    const name = newKeyName.trim();
    if (!name) {
      toast.error(t("apiKeyManager.giveTheKeyANameFirst"));
      return;
    }
    setCreating(true);
    try {
      const data = await apiFetch<{ key: string; record: ApiKeyRecord }>(
        "/api/v1/user/api-keys",
        { method: "POST", body: JSON.stringify({ name }) },
      );
      setRevealedKey(data.key);
      setNewKeyName("");
      toast.success(t("apiKeyManager.apiKeyCreatedCopyItNowItWontBeShownAgain"));
      await loadKeys();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("apiKeyManager.failedToCreateKey"));
    } finally {
      setCreating(false);
    }
  }

  async function revokeKey(id: string, name: string) {
    if (!window.confirm(`Revoke the API key "${name}"? This cannot be undone.`)) {
      return;
    }
    try {
      await apiFetch(`/api/v1/user/api-keys/${id}`, { method: "DELETE" });
      toast.success(t("apiKeyManager.apiKeyRevoked"));
      await loadKeys();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("apiKeyManager.failedToRevokeKey"));
    }
  }

  async function copy(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label);
      setTimeout(() => setCopied((c) => (c === label ? null : c)), 1500);
      toast.success(t("apiKeyManager.copiedToClipboard"));
    } catch {
      toast.error(t("apiKeyManager.couldNotCopyCopyManuallyInstead"));
    }
  }

  const activeKeys = keys.filter((k) => !k.revoked_at);

  function formatExpiry(k: ApiKeyRecord): string {
    if (!k.expires_at) return "";
    const d = new Date(k.expires_at);
    const now = new Date();
    if (d < now) return " (expired)";
    return ` · expires ${formatDate(d)}`;
  }

  return (
    <Card>
      <CardHeader className="space-y-1">
        <div className="flex items-center gap-2">
          <KeyRound className="size-5 text-primary" />
          <CardTitle className="text-base">{t("apiKeyManager.apiKeys")}</CardTitle>
        </div>
        <CardDescription>
          {t("apiKeyManager.keysAuthenticateYourMcpServerOrApiCallsEac")}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {showCreateForm && (
          <form
            className="flex flex-col gap-2 sm:flex-row sm:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              void createKey();
            }}
          >
            <div className="flex-1 space-y-1.5">
              <Label htmlFor="new-key-name">{t("apiKeyManager.newKeyName")}</Label>
              <Input
                id="new-key-name"
                placeholder={t("apiKeyManager.egCodexLaptop")}
                value={newKeyName}
                onChange={(e) => setNewKeyName(e.target.value)}
                disabled={creating}
              />
            </div>
            <Button type="submit" disabled={creating}>
              {creating ? (
                <><Loader2 aria-hidden className="size-4 animate-spin" /> {t("preferences.saving")}</>
              ) : (
                t("apiKeyCreateDialog.createKey")
              )}
            </Button>
          </form>
        )}

        {revealedKey && (
          <div className="rounded-md border border-primary/40 bg-primary/5 p-3">
            <p className="mb-2 text-sm font-medium">
              {t("apiKeyManager.yourNewKeyCopyItNowItWonapostBeShownAgain")}
            </p>
            <div className="flex items-center gap-2">
              <code className="flex-1 truncate rounded bg-muted px-2 py-1 font-mono text-xs">
                {revealedKey}
              </code>
              <Button
                size="sm"
                variant="outline"
                aria-label={t("apiKeyCreateDialog.copyKey")}
                onClick={() => void copy("revealed", revealedKey)}
              >
                {copied === "revealed" ? (
                  <Check className="size-4" />
                ) : (
                  <Copy className="size-4" />
                )}
              </Button>
            </div>
          </div>
        )}

        <Separator />

        {loading ? (
          <p className="text-sm text-muted-foreground">{t("apiKeyManager.loadingKeys")}</p>
        ) : loadFailed ? (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
            {t("apiKeyManager.failedToLoadApiKeys")}
            <Button variant="outline" onClick={() => { setLoading(true); void loadKeys(); }}>
              {t("action.retry")}
            </Button>
          </div>
        ) : activeKeys.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("apiKeyManager.noActiveKeysYet")}</p>
        ) : (
          <ul className="divide-y">
            {activeKeys.map((k) => (
              <li
                key={k.id}
                className="flex items-center justify-between gap-3 py-2"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{k.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {k.last_used_at
                      ? `Last used ${formatDateTime(k.last_used_at)}`
                      : t("apiKeyManager.neverUsed")}
                    {formatExpiry(k)}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`${t("revokeKeyDialog.revokeKey")} ${k.name}`}
                  onClick={() => void revokeKey(k.id, k.name)}
                >
                  <Trash2 className="size-4 text-destructive" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
