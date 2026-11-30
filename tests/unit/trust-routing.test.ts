import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { breadcrumbLabels, trustNavItems } from "@/components/layout/navigation";
import en from "@/lib/i18n/dictionary";

/** Legal prose lives in dictionary keys now; resolve to English for assertions. */
const resolveKeys = (source: string) =>
  source
    .replace(/\{t\("([^"]+)"\)\}/g, (_, key: string) => en[key as keyof typeof en] ?? "")
    .replace(/t\("([^"]+)"\)/g, (_, key: string) => en[key as keyof typeof en] ?? "");
import { TrustPage } from "@/components/trust/trust-page";
import { isActiveNavigationPath } from "@/lib/auth/auth-routing";
import { Lock } from "lucide-react";

export const TRUST_HREFS = [
  "/terms",
  "/privacy",
  "/security",
  "/subprocessors",
  "/data-and-ai",
  "/responsible-disclosure",
] as const;

export const SRC = fileURLToPath(new URL("../../src", import.meta.url));

describe("trust navigation", () => {
  it("lists exactly the six policy routes in reading order", () => {
    expect(trustNavItems.map((item) => item.href)).toEqual([...TRUST_HREFS]);
  });

  it("has a unique href and a visible label for every item", () => {
    const hrefs = trustNavItems.map((item) => item.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    for (const item of trustNavItems) {
      expect(en[item.labelKey].trim().length).toBeGreaterThan(0);
      // Lucide exports forwardRef objects; the emoji components are functions.
      expect(["function", "object"], item.labelKey).toContain(typeof item.icon);
      expect(item.icon, item.labelKey).toBeTruthy();
    }
  });

  it("uses the full Responsible Disclosure label", () => {
    const disclosure = trustNavItems.find(
      (item) => item.href === "/responsible-disclosure",
    );
    expect(disclosure && en[disclosure.labelKey]).toBe("Responsible Disclosure");
  });

  it("gives every policy segment a readable breadcrumb label", () => {
    for (const href of TRUST_HREFS) {
      const segment = href.slice(1);
      expect(breadcrumbLabels[segment], segment).toBeTruthy();
      expect(breadcrumbLabels[segment], segment).not.toBe(segment);
    }
    expect(breadcrumbLabels["responsible-disclosure"]).toBe("Responsible Disclosure");
    expect(breadcrumbLabels["data-and-ai"]).toBe("Data & AI");
  });

  it("highlights only the current policy page in the sidebar", () => {
    for (const current of TRUST_HREFS) {
      const active = TRUST_HREFS.filter((href) =>
        isActiveNavigationPath(current, href),
      );
      expect(active, current).toEqual([current]);
    }
  });
});

// This file is .ts (vitest's esbuild config here does not load JSX from it),
// so build the element with createElement.
const renderTrust = (title: string, description: string) =>
  renderToStaticMarkup(
    createElement(
      TrustPage,
      { icon: Lock, title, description },
      createElement("p", null, "Body"),
    ),
  );

describe("TrustPage heading block", () => {
  it("copies the app h1 class string exactly (font-heading included)", () => {
    const html = renderTrust("Privacy", "d");
    expect(html).toContain('class="text-2xl font-semibold tracking-tight font-heading"');
    expect(html).toContain(">Privacy</h1>");
  });

  it("copies the app description rhythm exactly", () => {
    const html = renderTrust("Privacy", "How we handle it.");
    expect(html).toContain('class="text-muted-foreground text-sm mt-1"');
    expect(html).toContain("How we handle it.");
  });

  it("matches the dashboard pages' adaptive frame (content-column-grid)", () => {
    const html = renderTrust("Privacy", "d");
    // Adaptive standard shell: grows by the sidebar width delta when the rail
    // is collapsed (see .content-column-grid in globals.css). No fixed cap.
    expect(html).toContain("content-column-grid");
    expect(html).not.toContain("max-w-7xl");
    expect(html).not.toContain("max-w-3xl"); // compressed width no longer matches areas/goals/projects
    expect(html).toContain("content-fade-in reveal-stagger");
    expect(html).toContain("legal-doc");
  });

  it("marks the decorative icon aria-hidden", () => {
    expect(renderTrust("Privacy", "d")).toContain('aria-hidden="true"');
  });
});

describe("legal-doc stylesheet", () => {
  const css = () => readFileSync(join(SRC, "app", "globals.css"), "utf8");

  it("contains a table containment rule (review D4)", () => {
    expect(css()).toMatch(/\.legal-doc table\s*\{[^}]*display:\s*block/);
    expect(css()).toMatch(/\.legal-doc table\s*\{[^}]*overflow-x:\s*auto/);
  });

  it("gives inline code a tight leading and the mono token (review N1)", () => {
    expect(css()).toMatch(/\.legal-doc code\s*\{[^}]*line-height:\s*1\.4/);
    expect(css()).toMatch(/\.legal-doc code\s*\{[^}]*font-family:\s*var\(--font-mono\)/);
  });

  it("did not add Tailwind Typography as a dependency", () => {
    const pkg = readFileSync(join(SRC, "..", "package.json"), "utf8");
    expect(pkg).not.toContain("@tailwindcss/typography");
  });
});

function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return filesUnder(full);
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

describe("trust route group", () => {
  it("keeps every policy page under the (trust) group", () => {
    for (const href of TRUST_HREFS) {
      const segment = href.slice(1);
      expect(existsSync(join(SRC, "app", "(trust)", segment, "page.tsx")), segment).toBe(true);
      expect(existsSync(join(SRC, "app", segment)), `${segment} must not stay at app root`).toBe(false);
    }
  });

  it("no longer ships the legacy trust page shell", () => {
    expect(existsSync(join(SRC, "components", "trust", "trust-page-shell.tsx"))).toBe(false);
    const offenders = filesUnder(SRC).filter((file) =>
      readFileSync(file, "utf8").includes("trust-page-shell"),
    );
    expect(offenders).toEqual([]);
  });

  it("wraps every policy page in TrustPage, never a page-level header", () => {
    for (const href of TRUST_HREFS) {
      const source = readFileSync(join(SRC, "app", "(trust)", href.slice(1), "page.tsx"), "utf8");
      expect(source, href).toContain("<TrustPage");
      expect(source, href).not.toContain("<header");
    }
  });

  it("stamps every policy page with a version and effective date", () => {
    for (const href of TRUST_HREFS) {
      const source = readFileSync(join(SRC, "app", "(trust)", href.slice(1), "page.tsx"), "utf8");
      expect(source, href).toContain("<PolicyMeta");
      expect(source, href).toMatch(/version="\d+\.\d+"/);
      expect(source, href).toMatch(/effective="[A-Z][a-z]+ \d+, \d{4}"/);
    }
  });

  it("never mentions the legacy Lifetime tier in any policy page", () => {
    // The legacy tier was never publicly sold, and the operator's rule is that
    // no policy text names it: a page that mentions it advertises a plan
    // nobody was ever offered.
    for (const href of TRUST_HREFS) {
      const source = readFileSync(join(SRC, "app", "(trust)", href.slice(1), "page.tsx"), "utf8");
      expect(source, href).not.toMatch(/lifetime/i);
      expect(source, href).not.toMatch(/\$150 one-time, first/);
    }
  });

  it("states the founding seat exactly as the marketing site sells it", () => {
    // Terms prose now lives in dictionary keys; resolve to English for the
    // product-truth assertion.
    const source = resolveKeys(readFileSync(join(SRC, "app", "(trust)", "terms", "page.tsx"), "utf8"));
    expect(source).toContain("$150");
    // A seat grants two years of Power from the payment instant.
    expect(source).toContain("two years of Power");
    expect(source).not.toContain("1 year of Pro");
    expect(source).toContain("14 days");
    // The plan names may be bolded inside the table cell.
    for (const plan of ["Free", "Pro", "Power", "Business"]) {
      expect(source, plan).toMatch(
        new RegExp(`<td>\\s*(<strong>)?${plan}(</strong>)?\\s*</td>`),
      );
    }
    // Business is sales-led: the public pricing page lists it, and the terms
    // name it as "Contact sales" rather than omitting a plan we do sell.
    expect(source).toContain("<td>Contact sales</td>");
  });
});

describe("privacy coverage beyond US and EU", () => {
  const privacy = () => resolveKeys(readFileSync(join(SRC, "app", "(trust)", "privacy", "page.tsx"), "utf8"));

  it("carries a GDPR notice for European users", () => {
    expect(privacy()).toContain("Notice to European users");
    expect(privacy()).toContain("Legal bases");
  });

  it("carries a U.S. state privacy notice", () => {
    expect(privacy()).toContain("Notice to U.S. state residents");
    expect(privacy()).toContain("CCPA");
  });

  it("carries an India DPDP notice with the statutory anchors", () => {
    // Prose wraps at 80 columns in the source; match against normalised text.
    const html = privacy().replace(/\s+/g, " ");
    expect(html).toContain("Digital Personal Data Protection Act, 2023");
    expect(html).toContain("Data Protection Board of India");
    expect(html).toContain("Data Principal");
    expect(html).toContain("Data Fiduciary");
    // Rule 14(3): grievance response never later than 90 days.
    expect(html).toContain("90");
  });

  it("promises no breach notification, because Core is self-hosted", () => {
    // Core does not operate an instance, so it has no breach-notification
    // duty to promise. The operator of the deployment has it instead.
    for (const href of TRUST_HREFS) {
      const source = readFileSync(join(SRC, "app", "(trust)", href.slice(1), "page.tsx"), "utf8");
      expect(source, href).not.toMatch(/breach[- ]notification commitment/i);
      expect(source, href).not.toMatch(/we will notify (you|affected)/i);
    }
    expect(privacy()).not.toContain("Data breach notification");
  });

  it("names no in-app assistant or chatbot register, because core has neither", () => {
    // Core ships no in-app assistant and no chatbot data purposes register.
    // The reviewed legal text describes both, so the ported pages name what
    // this codebase actually has instead.
    for (const href of TRUST_HREFS) {
      const source = readFileSync(join(SRC, "app", "(trust)", href.slice(1), "page.tsx"), "utf8");
      expect(source, href).not.toMatch(/\bSophi\b/);
      expect(source, href).not.toMatch(/chatbot/i);
    }
  });

  it("does not promise an erasure duty only large intermediaries carry", () => {
    // Rule 8 of the DPDP Rules applies to the Third Schedule classes, not to us.
    expect(privacy()).toContain("Third Schedule");
  });
});

describe("public access (blocker: never login-wall a legal document)", () => {
  const layout = () =>
    readFileSync(join(SRC, "app", "(trust)", "layout.tsx"), "utf8");

  it("never redirects to sign-in or anywhere else", () => {
    expect(layout()).not.toContain("redirectToSignIn");
    expect(layout()).not.toContain("redirect(");
  });

  it("keeps a signed-out branch whose logo links home", () => {
    expect(layout()).toContain("signedIn");
    expect(layout()).toContain('href="/"');
  });

  it("does not gate on onboarding completion", () => {
    expect(layout()).not.toContain("resolveDashboardDestination");
    expect(layout()).not.toContain("/onboarding");
  });
});

describe("shell height model (blocker D2: long documents must scroll)", () => {
  const layout = () =>
    readFileSync(join(SRC, "app", "(trust)", "layout.tsx"), "utf8");

  it("constrains the column around <main> so h-screen cannot clip it", () => {
    expect(layout()).toContain("min-h-0");
  });

  it("does not pin a fixed height on small viewports", () => {
    expect(layout()).toContain("min-h-screen");
    expect(layout()).toMatch(/lg:hidden/);
  });

  it("contains scroll chaining inside the desktop main pane", () => {
    expect(layout()).toContain("overscroll-contain");
  });
});

describe("trust nav wiring", () => {
  const sidebar = () =>
    readFileSync(join(SRC, "components", "layout", "sidebar.tsx"), "utf8");
  const drawer = () =>
    readFileSync(join(SRC, "components", "layout", "mobile-nav.tsx"), "utf8");

  it("renders the Policies group in both the sidebar and the mobile drawer", () => {
    for (const [name, source] of [
      ["sidebar", sidebar()],
      ["mobile-nav", drawer()],
    ] as const) {
      expect(source, name).toContain("trustNavItems");
      expect(source, name).toContain('t("chrome.policies")');
    }
  });

  it("keeps policies out of app navigation, behind a policy-mode switch", () => {
    // Policies must never render alongside Core/System; a policy page swaps the
    // whole nav, so both files gate the app groups on policyMode.
    for (const [name, source] of [
      ["sidebar", sidebar()],
      ["mobile-nav", drawer()],
    ] as const) {
      expect(source, name).toContain("isPolicyPath");
      expect(source, name).toContain("policyMode");
      // The Core/System groups must sit inside the non-policy branch.
      const nonPolicyBranch = source.slice(source.indexOf(") : ("));
      expect(nonPolicyBranch, name).toContain("coreNavItems");
      expect(nonPolicyBranch, name).toContain("systemNavItems");
      const policyBranch = source.slice(
        source.indexOf("policyMode ? ("),
        source.indexOf(") : ("),
      );
      expect(policyBranch, name).not.toContain("coreNavItems");
      expect(policyBranch, name).not.toContain("systemNavItems");
    }
  });

  it("drops the account footer on policy pages", () => {
    for (const [name, source] of [
      ["sidebar", sidebar()],
      ["mobile-nav", drawer()],
    ] as const) {
      expect(source, name).toMatch(/policyMode \? null : \(\s*<div[^>]*border-t/);
    }
  });

  it("draws every policy icon as an animated line icon, matching the page header", () => {
    const nav = readFileSync(join(SRC, "components", "layout", "navigation.ts"), "utf8");
    // Icons come from the vendored animated set, not raw lucide or emoji.
    expect(nav).toContain('from "@/components/icons"');
    for (const item of trustNavItems) {
      expect(item.icon, item.labelKey).toBeTruthy();
    }
    // Each page passes the same animated component its nav row uses.
    for (const href of TRUST_HREFS) {
      const page = readFileSync(join(SRC, "app", "(trust)", href.slice(1), "page.tsx"), "utf8");
      expect(page, href).toMatch(/icon=\{[A-Z]\w+Icon\}/);
    }
  });

  it("keeps the Policies group above the sidebar footer block", () => {
    const source = sidebar();
    // Review N6: Settings/Theme/avatar stay anchored below a scrolling nav.
    expect(source.indexOf("trustNavItems")).toBeLessThan(
      source.indexOf("border-t border-sidebar-border"),
    );
  });
});

describe("anonymous entry to the policies", () => {
  it("links the policy documents from the sign-in screen", () => {
    const authLayout = readFileSync(join(SRC, "app", "(auth)", "layout.tsx"), "utf8");
    expect(authLayout).toContain('href=\'/terms\'');
    expect(authLayout).toContain("Terms &amp; Policies");
  });

  it("links them from the profile dropdown", () => {
    const dropdown = readFileSync(
      join(SRC, "components", "layout", "profile-dropdown.tsx"),
      "utf8",
    );
    expect(dropdown).toContain('href: "/terms"');
  });
});

describe("policy reachability outside the app shell", () => {
  it("emails a footer link for every policy page", () => {
    const source = readFileSync(
      join(SRC, "lib", "notifications", "compose-brief.ts"),
      "utf8",
    );
    for (const href of TRUST_HREFS) {
      expect(source, href).toContain(`path: "${href}"`);
    }
  });

  it("no longer lists the live marketing-site footer as a limitation", () => {
    const doc = readFileSync(join(SRC, "..", "docs", "known-limitations.md"), "utf8");
    expect(doc, "stale 'marketing site does not link' limitation").not.toContain(
      "does not link to them yet",
    );
  });
});
