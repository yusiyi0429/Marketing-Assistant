import { useState } from 'react';
import type { Refused } from '../http.ts';

/** 点了以后等服务做完，做不成的给出原因。busy 是正在做哪一样。 */
export function useDoing() {
  const [busy, setBusy] = useState<string | null>(null);
  const [refused, setRefused] = useState<Refused | null>(null);
  async function run<T>(what: string, ask: () => Promise<T>, done: (answer: T) => void) {
    setBusy(what);
    setRefused(null);
    try {
      done(await ask());
    } catch (e) {
      setRefused(e as Refused);
    }
    setBusy(null);
  }
  return { busy, refused, run };
}
