import type { ReactNode } from 'react';
import { useLocation } from 'react-router-dom';

/** Re-mounts on each route change so the page fades + rises in. */
export function PageTransition({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return (
    <div key={pathname} className="page-enter">
      {children}
    </div>
  );
}

/** Thin laurel bar that sweeps across the top of the screen on every navigation. */
export function RouteProgress() {
  const { pathname } = useLocation();
  return <div key={pathname} aria-hidden className="route-progress" />;
}

export default PageTransition;
