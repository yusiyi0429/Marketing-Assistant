import { useEffect, useState } from 'react';
import { fetching, get } from './http.ts';

/** 各个地址上一次取到的。地址里有工号，换一位签入不会看到前一位的。 */
const kept = new Map<string, unknown>();

/** 取一页的内容。以前取到过的先摆出来，新的到了再换；waiting 是新的还没有到，again 是再取一次，put 是提交以后服务已经给了新的，直接换上。 */
export function useLatest<T>(path: string): { answer: T | null; trouble: string | null; waiting: boolean; again: () => void; put: (answer: T) => void } {
  const [trouble, setTrouble] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(true);
  const [visit, setVisit] = useState(0);
  useEffect(() => {
    const over = (problem: string | null) => { setTrouble(problem); setWaiting(false); };
    setWaiting(true);
    return fetching(() => get<T>(path), (answer) => { kept.set(path, answer); over(null); }, over);
  }, [path, visit]);
  const [, setPuts] = useState(0);
  const put = (answer: T) => { kept.set(path, answer); setTrouble(null); setPuts((n) => n + 1); };
  return { answer: (kept.get(path) ?? null) as T | null, trouble, waiting, again: () => setVisit((n) => n + 1), put };
}
