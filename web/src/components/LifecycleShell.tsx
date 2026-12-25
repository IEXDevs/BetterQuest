import type { ReactNode } from 'react';
import { ThemeProvider } from './theme-provider';

export function LifecycleShell({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <div className="theme-blur-veil" aria-hidden="true" />
      {children}
    </ThemeProvider>
  );
}
