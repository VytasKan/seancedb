import { useState, useEffect } from 'react';

const HANDLE_PATTERN = /^[a-zA-Z0-9_]{2,24}$/;
const HANDLE_ERROR_MSG = 'Handle must be 2–24 characters: letters, digits, or underscores.';

interface HandleEditorProps {
  currentHandle: string;
  sigil: string;
  onSave: (handle: string) => Promise<void>;
}

export default function HandleEditor({ currentHandle, sigil, onSave }: HandleEditorProps) {
  const [value, setValue] = useState(currentHandle);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Keep the input in sync if the parent updates currentHandle externally.
  useEffect(() => {
    setValue(currentHandle);
  }, [currentHandle]);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();

    setError(null);

    if (!HANDLE_PATTERN.test(value)) {
      setError(HANDLE_ERROR_MSG);
      return;
    }

    setSaving(true);
    try {
      await onSave(value);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save handle.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
        <span
          aria-label="Your sigil"
          role="img"
          style={{ userSelect: 'none', flexShrink: 0 }}
        >
          {sigil}
        </span>

        <label htmlFor="handle-input" className="sr-only">
          Display handle
        </label>
        <input
          id="handle-input"
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-describedby={error ? 'handle-error' : undefined}
          aria-invalid={error !== null}
          disabled={saving}
          maxLength={24}
          autoComplete="off"
          spellCheck={false}
        />

        <button type="submit" disabled={saving}>
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>

      {error && (
        <p id="handle-error" role="alert" style={{ marginTop: '0.25rem' }}>
          {error}
        </p>
      )}
    </form>
  );
}
