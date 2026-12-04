import type React from 'react';

export interface SeanceButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Solid blood red for the main action; otherwise a dark outline. */
  primary?: boolean;
}

/**
 * The app's own button, so the haunted styling never depends on whether the
 * host's `Btn` forwards `className`.
 */
export default function SeanceButton({ primary, className, type, ...rest }: SeanceButtonProps) {
  const cls = `${primary ? 'seance-btn-primary' : 'seance-btn'}${className ? ` ${className}` : ''}`;
  return <button type={type ?? 'button'} className={cls} {...rest} />;
}
