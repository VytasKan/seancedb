/**
 * Ambient type stubs for @kirocrew/app-sdk.
 *
 * The real package is provided by the Kiro Crew host at runtime and is listed
 * as an external in vite.config.ts. These stubs exist only to satisfy the
 * TypeScript compiler locally without requiring the package to be installed.
 */

declare module '@kirocrew/app-sdk' {
  /** Subset of the host's permission-scoped client used by this app. */
  export interface AppApi {
    /** Unparsed successful response; HTTP failures throw an error with `status` and `body`. */
    raw(path: string, init?: RequestInit): Promise<Response>;
  }
  /** Returns the app-level API client injected by the Kiro Crew host. */
  export function useAppApi(): AppApi;
}

declare module '@kirocrew/app-sdk/ui' {
  import type {
    ButtonHTMLAttributes,
    ComponentType,
    ForwardRefExoticComponent,
    HTMLAttributes,
    InputHTMLAttributes,
    ReactNode,
    RefAttributes,
  } from 'react';
  type Loose = { className?: string; children?: ReactNode; [prop: string]: unknown };
  export const PageHeader: ComponentType<{ title: ReactNode; subtitle?: string; actions?: ReactNode } & Loose>;
  export const Card: ComponentType<HTMLAttributes<HTMLDivElement> & Loose>;
  export const CardTitle: ComponentType<Loose>;
  export const Btn: ForwardRefExoticComponent<
    ButtonHTMLAttributes<HTMLButtonElement> & { danger?: boolean; primary?: boolean } & RefAttributes<HTMLButtonElement>
  >;
  export const Input: ForwardRefExoticComponent<
    InputHTMLAttributes<HTMLInputElement> & RefAttributes<HTMLInputElement>
  >;
  export const ContentSkeleton: ComponentType<Loose & { rows?: number }>;
  export const EmptyState: ComponentType<{
    icon: ReactNode;
    title: string;
    subtitle?: string;
    action?: ReactNode;
  } & Loose>;
  export interface Segment<T extends string = string> {
    key: T;
    label: string;
    icon?: ReactNode;
    disabled?: boolean;
  }
  export function SegmentedControl<T extends string = string>(props: {
    segments: Segment<T>[];
    value: T;
    onChange: (value: T) => void;
    ariaLabel?: string;
    compact?: boolean;
  }): import('react').ReactElement | null;
}
// CSS Modules — tell TypeScript that any *.module.css import is a plain object
// mapping class-name strings to their hashed equivalents.
declare module '*.module.css' {
  const classes: Readonly<Record<string, string>>;
  export default classes;
}
