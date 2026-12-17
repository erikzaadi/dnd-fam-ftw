import { useEffect } from 'react';

// Shared pages (stories, heroes) are for people with the link, not for search engines.
export const useNoIndex = () => {
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex';
    document.head.appendChild(meta);
    return () => {
      meta.remove();
    };
  }, []);
};
