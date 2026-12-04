import { useState } from 'react';
import { Btn } from '@kirocrew/app-sdk/ui';
import { joinLink } from '../lib/api';

export interface JoinCodeBoxProps {
  code: string;
}

/** Shows a table's Join Code and share link with copy buttons. */
export default function JoinCodeBox({ code }: JoinCodeBoxProps) {
  const [note, setNote] = useState('');
  async function copy(text: string, what: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      setNote(`${what} copied.`);
    } catch {
      setNote(`Could not copy automatically. Select the ${what.toLowerCase()} and copy it by hand.`);
    }
  }
  return (
    <section aria-label="Invite others to this table">
      <p>
        <strong>Join Code:</strong> <code data-testid="join-code">{code}</code>{' '}
        <Btn type="button" className="seance-btn" onClick={() => void copy(code, 'Join Code')} aria-label="Copy join code">
          Copy code
        </Btn>{' '}
        <Btn type="button" className="seance-btn" onClick={() => void copy(joinLink(code), 'Share link')} aria-label="Copy share link">
          Copy share link
        </Btn>
      </p>
      <p role="status" aria-live="polite">
        {note}
      </p>
    </section>
  );
}
