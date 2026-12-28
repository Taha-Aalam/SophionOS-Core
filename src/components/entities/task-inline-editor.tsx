"use client";

import React, { startTransition, useState, useRef, useEffect } from 'react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

interface TaskInlineEditorProps {
  value: string;
  onSave: (value: string) => void;
  disabled?: boolean;
  completed?: boolean;
  className?: string;
}

export function TaskInlineEditor({
  value,
  onSave,
  disabled = false,
  completed = false,
  className,
}: TaskInlineEditorProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  useEffect(() => {
    startTransition(() => setDraft(value));
  }, [value]);

  const commit = () => {
    const trimmed = draft.trim();
    if (trimmed && trimmed !== value) {
      onSave(trimmed);
    } else {
      setDraft(value);
    }
    setEditing(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      setDraft(value);
      setEditing(false);
    }
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    commit();
  };

  if (editing) {
    return (
      <form onSubmit={handleSubmit} noValidate>
        <Input
          ref={inputRef}
          value={draft}
          required
          aria-invalid={draft.trim().length === 0 || undefined}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={handleKeyDown}
          className={cn('h-7 py-0 px-2 text-sm native-validate', className)}
        />
      </form>
    );
  }

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => setEditing(true)}
      className={cn(
        'block w-full text-start text-sm leading-tight wrap-anywhere',
        completed ? 'line-through text-muted-foreground' : 'cursor-text hover:text-foreground/80',
        className
      )}
    >
      {value}
    </button>
  );
}
