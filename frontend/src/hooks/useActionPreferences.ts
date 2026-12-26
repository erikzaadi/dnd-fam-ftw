import { useState } from 'react';

const confirmKey = 'dnd-fam-ftw:action-dock:always-confirm';
const numbersKey = 'dnd-fam-ftw:action-dock:show-numbers';

function read(key: string, fallback: boolean) {
  try {
    return localStorage.getItem(key) === String(!fallback) ? !fallback : fallback;
  } catch {
    return fallback;
  }
}

export const loadActionPreferences = () => ({
  alwaysConfirm: read(confirmKey, false),
  showNumbers: read(numbersKey, true),
});

export function useActionPreferences() {
  const [values, setValues] = useState(loadActionPreferences);
  function toggle(name: keyof typeof values) {
    const next = !values[name];
    setValues({ ...values, [name]: next });
    try {
      localStorage.setItem(name === 'alwaysConfirm' ? confirmKey : numbersKey, String(next));
    } catch {
      // Keep the preference for this session when storage is unavailable.
    }
  }
  return { ...values, toggle };
}
