import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { describe, expect, it } from "vitest";

import en, { type TranslationKey } from "@/lib/i18n/dictionary";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const fullSrc = readFileSync(
  join(__dirname, "../../src/app/(dashboard)/resources/resources-content.tsx"),
  "utf-8",
);

// Scope the search to the ViewTabsList block so import names don't produce false matches.
const tabsStart = fullSrc.indexOf("<ViewTabsList");
const tabsEnd = fullSrc.indexOf("</ViewTabsList>") + "</ViewTabsList>".length;
const src = fullSrc.slice(tabsStart, tabsEnd);

describe("resources page tab order", () => {
  it("defines the requested tabs in the requested order", () => {
    const orderedLabels = [
      "All",
      "Inbox",
      "To Review",
      "Active",
      "Favorite",
      "By Topic",
      "By Area",
      "By Goal",
      "By Project",
      "Completed",
      "Archived",
    ];

    // Tab labels are dictionary keys now, so resolve them through the English
    // source before checking the rendered order.
    const labels = [...src.matchAll(/t\("([^"]+)"\)/g)].map(
      (match) => en[match[1] as TranslationKey],
    );
    expect(labels).toEqual(orderedLabels);
  });
});
