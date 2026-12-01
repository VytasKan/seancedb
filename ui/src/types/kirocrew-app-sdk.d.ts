/**
 * Ambient type stubs for @kirocrew/app-sdk.
 *
 * The real package is provided by the Kiro Crew host at runtime and is listed
 * as an external in vite.config.ts. These stubs exist only to satisfy the
 * TypeScript compiler locally without requiring the package to be installed.
 */

declare module '@kirocrew/app-sdk' {
  /** Returns the app-level API proxy injected by the Kiro Crew host. */
  export function useAppApi(): Record<string, unknown>;
}

declare module '@kirocrew/app-sdk/ui' {
  import type { ReactNode } from 'react';

  export interface PageHeaderProps {
    title: string;
    subtitle?: string;
  }
  export function PageHeader(props: PageHeaderProps): JSX.Element;

  export interface CardProps {
    children?: ReactNode;
  }
  export function Card(props: CardProps): JSX.Element;

  export interface CardTitleProps {
    children?: ReactNode;
  }
  export function CardTitle(props: CardTitleProps): JSX.Element;
}

// CSS Modules — tell TypeScript that any *.module.css import is a plain object
// mapping class-name strings to their hashed equivalents.
declare module '*.module.css' {
  const classes: Readonly<Record<string, string>>;
  export default classes;
}
