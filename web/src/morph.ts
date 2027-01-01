// 页头中间那一块换样子时的动画，和跳到输入框的快捷键。
import { useEffect, useLayoutEffect, useRef } from 'react';

/** 上一个消失时的位置、大小和颜色。 */
let before: { box: DOMRect; color: string } | null = null;

/** 从上一个的样子动到自己的样子。动的是元素本身，不是浏览器的截图，动到一半也点得到。 */
export function useMorph() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    scrollTo(0, 0); // 换了一页，从头看起
    const el = ref.current!;
    const look = () => ({ box: el.getBoundingClientRect(), color: getComputedStyle(el).backgroundColor });
    const { box: to, color } = look();
    let run: Animation | undefined;
    if (before !== null && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const { box: from, color: old } = before;
      run = el.animate({
        width: [`${from.width}px`, `${to.width}px`], height: [`${from.height}px`, `${to.height}px`],
        margin: [`${(to.height - from.height) / 2}px ${(to.width - from.width) / 2}px`, '0px'], // 占的地方不变，旁边的不跟着动
        translate: [`${from.x - to.x + (from.width - to.width) / 2}px ${from.y - to.y + (from.height - to.height) / 2}px`, '0px 0px'],
        backgroundColor: [old, color], zIndex: [30, 30], // 从页头底下出来，要盖在页头上面
      }, { duration: 520, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' });
    }
    return () => { before = look(); run?.cancel(); };
  }, []);
  return ref;
}

/** 斜杠跳到输入框，手不离键盘。中文输入法下这个键出来的是顿号，所以看的是键位。 */
export function useSlash() {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const jump = (e: KeyboardEvent) => {
      if (e.code !== 'Slash' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || (e.target instanceof Element && e.target.matches('input, textarea'))) return;
      e.preventDefault();
      input.current?.focus();
    };
    addEventListener('keydown', jump);
    return () => removeEventListener('keydown', jump);
  }, []);
  return input;
}
