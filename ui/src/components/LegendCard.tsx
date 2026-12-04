import type React from 'react';
import { Btn } from '@kirocrew/app-sdk/ui';
import type { Legend } from '../lib/useBoards';

export interface LegendCardProps extends Omit<Legend, 'key'> {
  /** Not named `key`: React reserves that prop and never passes it to the component. */
  legendKey: string;
  busy: boolean;
  onStart: (key: string) => void;
}

const titleStyle: React.CSSProperties = { margin: '0 0 0.4rem', fontSize: '1rem' };
const blurbStyle: React.CSSProperties = { margin: '0 0 0.75rem', fontSize: '0.875rem' };

/** A quick-start scenario. Starting it creates a new private table. */
export default function LegendCard({ legendKey, title, blurb, busy, onStart }: LegendCardProps) {
  return (
    <div className="seance-legend-card">
      <article aria-label={`Legend: ${title}`}>
        <h3 style={titleStyle}>{title}</h3>
        <p style={blurbStyle}>{blurb}</p>
        <Btn
          type="button"
          primary
          className="seance-btn-primary"
          disabled={busy}
          aria-busy={busy}
          aria-label={`Start the legend ${title} as a new private table`}
          onClick={() => onStart(legendKey)}
        >
          Start this Legend
        </Btn>
      </article>
    </div>
  );
}
