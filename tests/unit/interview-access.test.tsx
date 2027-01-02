// @vitest-environment jsdom
import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { it, expect, vi } from "vitest";
import { ApiKeyPermissionDialog } from "@/components/settings/api-key-permission-dialog";
vi.mock("@/components/providers/i18n-provider", () => ({ useI18n: () => ({ t: (key: string) => key }) }));

it("requires explicit opt-in, discards cancelled edits and removes the grant on downgrade", async () => {
  const props = { keyName: "Laptop", keyId: "key", currentMode: "write_enabled",
    interviewEnabled: false, onSave: vi.fn(), onOpenChange: vi.fn() };
  const view = render(<ApiKeyPermissionDialog {...props} open />);
  const toggle = () => screen.getByRole("checkbox");
  expect(toggle()).not.toBeChecked();
  fireEvent.click(toggle());
  fireEvent.click(screen.getByText("action.cancel"));
  expect(props.onSave).not.toHaveBeenCalled();
  view.rerender(<ApiKeyPermissionDialog {...props} open={false} />);
  view.rerender(<ApiKeyPermissionDialog {...props} open />);
  expect(toggle()).not.toBeChecked();
  fireEvent.click(toggle());
  fireEvent.click(screen.getByText("action.save"));
  await waitFor(() => expect(props.onSave).toHaveBeenCalledWith("key", "write_enabled", true));
  view.rerender(<ApiKeyPermissionDialog {...props} open interviewEnabled />);
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "write_limited" } });
  expect(screen.queryByRole("checkbox")).toBeNull();
  fireEvent.click(screen.getByText("action.save"));
  expect(props.onSave).toHaveBeenCalledWith("key", "write_limited", false);
});
