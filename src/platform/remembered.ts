// 算一次要几秒的结果，存着最近的一份，key 没有变就不重算。在内存里，服务重启就没有了。
export function remembered<T>() {
  let last: { key: string; asked: Promise<T>; value: T | null } | null = null;
  return {
    /** 已经算好的。没有算过、还在算、key 变过的是空的。 */
    known: (key: string): T | null => (last?.key === key ? last.value : null),
    /** 同时来问的等同一次。没算成的不留着，下一个来问的重新算。 */
    ask(key: string, work: () => Promise<T>): Promise<T> {
      if (last?.key === key) return last.asked;
      const now: NonNullable<typeof last> = { key, asked: work(), value: null };
      last = now;
      now.asked.then((value) => { now.value = value; }, () => { if (last === now) last = null; });
      return now.asked;
    },
  };
}
