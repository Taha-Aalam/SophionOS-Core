import type { NextRequest } from "next/server";
import { AppError } from "./error-handler";
import type { AuthResult } from "./api-auth";
import { isWriteMethod } from "./ai-access-policy";
import { scopesForAccessMode, scopeSetAllows } from "./api-scopes";
import {
  isPermanentDeletePath,
  lookupRoutePermission,
} from "./route-permissions";

/**
 * Audit F7: the generic PATCH update surface accepts is_archived, so without
 * this check a write_limited key could archive/restore through it while the
 * dedicated archive/restore routes (perm.isArchive) deny the same key. The
 * per-key scopes column is parsed but ignored (mode preset only), so the
 * check keys off the granted mode preset. Clerk sessions keep full update
 * behavior (dashboard authority).
 */
export function assertApiKeyArchiveFieldAllowed(
  authResult: AuthResult,
  body: unknown,
): void {
  if (authResult.type !== "api_key") return;
  if (
    body !== null &&
    typeof body === "object" &&
    "is_archived" in body &&
    !scopeSetAllows(scopesForAccessMode(authResult.accessMode), "archive:write")
  ) {
    throw new AppError(
      "Write-limited keys cannot archive or restore. Upgrade the key to full write or use the dashboard.",
      403,
      "SCOPE_DENIED",
    );
  }
}

/**
 * Enforce scope presets, archive/bulk flags, and permanent-delete block for
 * API-key traffic. Clerk sessions skip scope checks (dashboard authority).
 */
export function enforceApiKeyRoutePermission(
  authResult: AuthResult,
  request: NextRequest,
): void {
  if (authResult.type !== "api_key") return;

  const method = request.method.toUpperCase();
  const path = new URL(request.url).pathname;

  // Permanent delete is dashboard-only for API keys and MCP.
  if (isPermanentDeletePath(path, method)) {
    throw new AppError(
      "Permanent delete is not available via API keys or MCP. Use the dashboard, or archive instead.",
      403,
      "PERMANENT_DELETE_DISABLED",
    );
  }

  const perm = lookupRoutePermission(path);
  // Fail closed: a route without a permission-map entry has no granted
  // scope, so it is denied for API keys instead of silently skipping the
  // scope check. Any future route must either map to a permission entry or
  // be API-key-inaccessible by construction. (Method-level access_mode
  // checks in ai-access-policy still run before this layer.)
  if (!perm) {
    throw new AppError(
      "This route is not available to API keys or MCP.",
      403,
      "SCOPE_DENIED",
    );
  }

  const grantedFromMode = scopesForAccessMode(authResult.accessMode);
  // Per-key scopes column may refine grants later; empty means mode preset only.
  const granted = grantedFromMode;

  if (isWriteMethod(method)) {
    if (perm.isBulk && !granted.includes("bulk:write")) {
      throw new AppError(
        "This API key cannot perform bulk write operations.",
        403,
        "SCOPE_DENIED",
      );
    }
    if (perm.isArchive && !granted.includes("archive:write")) {
      // write_limited lacks archive:write
      if ((authResult.accessMode ?? "read_only") === "write_limited") {
        throw new AppError(
          "Write-limited keys cannot archive or restore. Upgrade the key to full write or use the dashboard.",
          403,
          "SCOPE_DENIED",
        );
      }
      if (!scopeSetAllows(granted, "archive:write")) {
        throw new AppError(
          "This API key lacks archive:write scope.",
          403,
          "SCOPE_DENIED",
        );
      }
    }
    const required = perm.writeScope;
    if (required && !scopeSetAllows(granted, required)) {
      throw new AppError(
        `This API key lacks required scope: ${required}`,
        403,
        "SCOPE_DENIED",
      );
    }
  } else {
    const required = perm.readScope;
    if (required && !scopeSetAllows(granted, required)) {
      throw new AppError(
        `This API key lacks required scope: ${required}`,
        403,
        "SCOPE_DENIED",
      );
    }
  }
}
