import { createContext, useContext, useEffect, useState } from 'react';

/**
 * Minimal router without a dependency. History-API paths by default; hash paths when the app
 * is hosted where only one file is served (VITE_HASH_ROUTER=true, used by the live demo).
 * <Base prefix="/admin"> lets the dashboard use short paths ("/today") under its own prefix.
 */
const HASH = import.meta.env.VITE_HASH_ROUTER === 'true';
const current = () => (HASH ? location.hash.replace(/^#/, '') || '/' : location.pathname);
const RouterCtx = createContext({ path: '/', navigate: () => {} });
const BaseCtx = createContext('');

export function RouterProvider({ children }) {
  const [path, setPath] = useState(current());
  useEffect(() => {
    const on = () => setPath(current());
    window.addEventListener(HASH ? 'hashchange' : 'popstate', on);
    return () => window.removeEventListener(HASH ? 'hashchange' : 'popstate', on);
  }, []);
  const navigate = (to, { replace = false } = {}) => {
    if (to === current()) return;
    if (HASH) {
      if (replace) location.replace(`${location.pathname}${location.search}#${to}`);
      else location.hash = to;
    } else window.history[replace ? 'replaceState' : 'pushState']({}, '', to);
    setPath(to);
    window.scrollTo(0, 0);
  };
  return <RouterCtx.Provider value={{ path, navigate }}>{children}</RouterCtx.Provider>;
}

export const Base = ({ prefix, children }) => <BaseCtx.Provider value={prefix}>{children}</BaseCtx.Provider>;

/** Paths starting with "~" are absolute (outside the current Base). */
const resolve = (base, to) => (to.startsWith('~') ? to.slice(1) : base + (to === '/' && base ? '' : to));

export function useRouter() {
  const root = useContext(RouterCtx);
  const base = useContext(BaseCtx);
  const rel = base && (root.path === base || root.path.startsWith(`${base}/`)) ? root.path.slice(base.length) || '/' : root.path;
  return { path: rel, fullPath: root.path, navigate: (to, o) => root.navigate(resolve(base, to), o), href: (to) => (HASH ? `#${resolve(base, to)}` : resolve(base, to)) };
}

/** <a> that navigates in-app; modifier-clicks still open new tabs. */
export function Link({ to, children, ...rest }) {
  const { navigate, href } = useRouter();
  return (
    <a
      href={href(to)}
      {...rest}
      onClick={(e) => {
        rest.onClick?.(e);
        if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        navigate(to);
      }}
    >
      {children}
    </a>
  );
}
