// 签入：选是哪一位。只认人，没有口令。
import type { Operator } from '../../src/api.ts';
import { Avatar, AvatarFallback } from '#ui/avatar';

export const SignIn = ({ operators, trouble, onPick }: { operators: Operator[]; trouble: string | null; onPick: (id: string) => void }) => (
  <main className="flex flex-1 flex-col items-center gap-14 px-4 pt-[18dvh] pb-12">
    <h1 className="animate-in font-heading text-4xl font-semibold duration-500 fade-in">签入</h1>
    <ul className="flex flex-wrap justify-center gap-x-6 gap-y-10 md:gap-x-12">
      {operators.map(({ id, name }, i) => (
        <li key={id} className="animate-in duration-500 fill-mode-both fade-in slide-in-from-bottom-4" style={{ animationDelay: `${Math.min(i, 10) * 70}ms` }}>
          <button type="button" onClick={() => onPick(id)} className="group flex w-32 flex-col items-center gap-4 rounded-4xl py-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/30">
            <Avatar className="size-28 shadow-xl shadow-shade/8 transition-all duration-300 ease-spring group-hover:-translate-y-1 group-hover:shadow-2xl group-active:scale-94">
              <AvatarFallback className="bg-card font-heading text-4xl text-card-foreground transition-colors duration-300 group-hover:bg-primary group-hover:text-primary-foreground">{name[0]}</AvatarFallback>
            </Avatar>
            <span className="text-center"><b className="block text-lg font-medium">{name}</b><small className="text-sm text-muted-foreground">{id}</small></span>
          </button>
        </li>
      ))}
    </ul>
    {trouble !== null && <p role="alert" className="text-sm text-destructive">{trouble}</p>}
  </main>
);
