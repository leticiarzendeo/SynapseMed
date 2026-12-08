import React, { useEffect, useMemo, useRef, useState } from 'react';
import { hojeBR, somarDiasBR } from '../utils/dateBR';

// Bloco "Constância" da tela Hoje (coluna da direita, abaixo do To do da faculdade).
// Estilo "habit tracker": uma linha por hábito de estudo, uma coluna por dia do mês.
// A usuária toca no quadrado para marcar o dia. Navega entre os meses.
// Salvo no localStorage (chaves synapsemed_*, então também vai para a nuvem).
// A linha "Estudei" continua usando a chave antiga (synapsemed_dias_estudados),
// então os dias marcados antes desta versão aparecem nela.

const KEY_ESTUDEI = 'synapsemed_dias_estudados';
const KEY_HABITOS = 'synapsemed_constancia_habitos';

interface Habito {
  id: string;
  nome: string;
  icone: string;
  /** Classes do quadrado marcado (cores do tema do app). */
  cheio: string;
  /** Cor do ícone da linha. */
  iconeCor: string;
}

const HABITOS: Habito[] = [
  { id: 'estudei', nome: 'Estudei', icone: 'menu_book', cheio: 'bg-primary-fixed-dim', iconeCor: 'text-primary-fixed-dim' },
  { id: 'conteudo', nome: 'Conteúdo novo', icone: 'school', cheio: 'bg-tertiary', iconeCor: 'text-on-surface' },
  { id: 'questoes', nome: 'Questões', icone: 'quiz', cheio: 'bg-primary', iconeCor: 'text-primary-fixed-dim' },
  { id: 'revisoes', nome: 'Revisões', icone: 'history', cheio: 'bg-tertiary-fixed-dim', iconeCor: 'text-tertiary-fixed-dim' },
  { id: 'flashcards', nome: 'Flashcards', icone: 'style', cheio: 'bg-secondary-fixed-dim', iconeCor: 'text-secondary-fixed-dim' },
];

const MESES = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

type Marcas = Record<string, string[]>;

const ehData = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);

const loadMarcas = (): Marcas => {
  const out: Marcas = {};
  try {
    const estudei = JSON.parse(localStorage.getItem(KEY_ESTUDEI) || '[]');
    out.estudei = Array.isArray(estudei) ? estudei.filter(ehData) : [];
  } catch {
    out.estudei = [];
  }
  try {
    const outros = JSON.parse(localStorage.getItem(KEY_HABITOS) || '{}');
    for (const h of HABITOS) {
      if (h.id === 'estudei') continue;
      const lista = outros && Array.isArray(outros[h.id]) ? outros[h.id] : [];
      out[h.id] = lista.filter(ehData);
    }
  } catch {
    for (const h of HABITOS) if (h.id !== 'estudei') out[h.id] = [];
  }
  return out;
};

const diasNoMes = (ano: number, mes: number) => new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
const isoDe = (ano: number, mes: number, dia: number) =>
  `${ano}-${String(mes + 1).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;

/** Dias seguidos até hoje. Se hoje ainda não foi marcado, conta até ontem (a sequência segue viva). */
const sequenciaAtual = (dias: Set<string>, hoje: string): number => {
  let cursor = dias.has(hoje) ? hoje : somarDiasBR(hoje, -1);
  let n = 0;
  while (dias.has(cursor)) {
    n += 1;
    cursor = somarDiasBR(cursor, -1);
  }
  return n;
};

const maiorSequencia = (diasOrdenados: string[]): number => {
  let melhor = 0;
  let atual = 0;
  let anterior: string | null = null;
  for (const d of diasOrdenados) {
    atual = anterior && somarDiasBR(anterior, 1) === d ? atual + 1 : 1;
    melhor = Math.max(melhor, atual);
    anterior = d;
  }
  return melhor;
};

export const ConstanciaEstudos: React.FC = () => {
  const [marcas, setMarcas] = useState<Marcas>(loadMarcas);
  const hoje = hojeBR();
  const [anoHoje, mesHoje] = [Number(hoje.slice(0, 4)), Number(hoje.slice(5, 7)) - 1];
  const [visivel, setVisivel] = useState({ ano: anoHoje, mes: mesHoje });
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem(KEY_ESTUDEI, JSON.stringify(marcas.estudei || []));
      const { estudei: _e, ...outros } = marcas;
      localStorage.setItem(KEY_HABITOS, JSON.stringify(outros));
    } catch {
      /* armazenamento indisponível: segue só em memória */
    }
  }, [marcas]);

  const conjuntos = useMemo(() => {
    const m: Record<string, Set<string>> = {};
    for (const h of HABITOS) m[h.id] = new Set(marcas[h.id] || []);
    return m;
  }, [marcas]);

  // Um dia conta como "estudado" se qualquer hábito foi marcado nele.
  const diasEstudados = useMemo(() => {
    const s = new Set<string>();
    for (const h of HABITOS) for (const d of marcas[h.id] || []) s.add(d);
    return s;
  }, [marcas]);
  const sequencia = sequenciaAtual(diasEstudados, hoje);
  const recorde = useMemo(() => maiorSequencia([...diasEstudados].sort()), [diasEstudados]);

  const { ano, mes } = visivel;
  const total = diasNoMes(ano, mes);
  const dias = Array.from({ length: total }, (_, i) => isoDe(ano, mes, i + 1));
  const mesAtual = ano === anoHoje && mes === mesHoje;
  const diasPassados = dias.filter((d) => d <= hoje).length;
  const estudadosNoMes = dias.filter((d) => diasEstudados.has(d)).length;

  // No mês atual, encosta a coluna de hoje perto da borda direita (mostra os dias que passaram).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (mesAtual) {
      const col = el.querySelector<HTMLElement>('[data-hoje="1"]');
      if (col) el.scrollLeft = col.offsetLeft + col.offsetWidth * 2 - el.clientWidth;
    } else {
      el.scrollLeft = 0;
    }
  }, [ano, mes, mesAtual]);

  const mudarMes = (delta: number) =>
    setVisivel(({ ano: a, mes: m }) => {
      const n = m + delta;
      return { ano: a + Math.floor(n / 12), mes: ((n % 12) + 12) % 12 };
    });

  const alternar = (habito: string, dia: string) => {
    if (dia > hoje) return;
    setMarcas((prev) => {
      const lista = prev[habito] || [];
      return { ...prev, [habito]: lista.includes(dia) ? lista.filter((d) => d !== dia) : [...lista, dia] };
    });
  };

  return (
    <section className="bg-surface-container-lowest rounded-2xl border border-surface-container shadow-xs p-5 space-y-4">
      {/* Cabeçalho */}
      <div className="flex items-center gap-2.5">
        <div className="w-9 h-9 rounded-xl bg-primary/25 border border-primary-fixed-dim/40 flex items-center justify-center shrink-0">
          <span className="material-symbols-outlined text-on-surface text-[1.2rem]">event_available</span>
        </div>
        <div className="min-w-0">
          <h2 className="text-sm font-extrabold text-on-surface tracking-tight leading-tight">Constância</h2>
          <p className="text-[0.6875rem] text-secondary leading-tight mt-0.5">Toque num quadrado para marcar o dia</p>
        </div>
      </div>

      {/* Navegação do mês */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => mudarMes(-1)}
          aria-label="Mês anterior"
          className="w-7 h-7 rounded-full border border-outline flex items-center justify-center text-secondary hover:bg-surface-container transition-colors"
        >
          <span className="material-symbols-outlined text-[1.1rem]">chevron_left</span>
        </button>
        <div className="flex-1 text-center text-[0.8125rem] font-bold text-on-surface">
          {MESES[mes]} {ano}
        </div>
        <button
          type="button"
          onClick={() => mudarMes(1)}
          aria-label="Próximo mês"
          className="w-7 h-7 rounded-full border border-outline flex items-center justify-center text-secondary hover:bg-surface-container transition-colors"
        >
          <span className="material-symbols-outlined text-[1.1rem]">chevron_right</span>
        </button>
        <button
          type="button"
          onClick={() => setVisivel({ ano: anoHoje, mes: mesHoje })}
          disabled={mesAtual}
          className="ml-1 px-2 h-7 rounded-lg text-[0.75rem] font-bold text-on-surface hover:bg-surface-container disabled:text-secondary/50 disabled:hover:bg-transparent transition-colors"
        >
          Hoje
        </button>
      </div>

      {/* Grade: nomes fixos à esquerda, dias rolam na horizontal */}
      <div className="flex">
        <div className="shrink-0 pr-2">
          <div className="h-5 mb-1.5" />
          {HABITOS.map((h) => (
            <div key={h.id} className="h-[1.375rem] mb-1.5 flex items-center gap-1.5">
              <span className={`material-symbols-outlined text-[1rem] ${h.iconeCor}`}>{h.icone}</span>
              <span className="text-[0.6875rem] font-bold text-on-surface whitespace-nowrap">{h.nome}</span>
            </div>
          ))}
        </div>

        <div ref={scrollRef} className="relative flex-1 min-w-0 overflow-x-auto">
          <div className="flex gap-1 w-max pr-1">
            {dias.map((dia) => {
              const futuro = dia > hoje;
              const ehHoje = dia === hoje;
              return (
                <div key={dia} data-hoje={ehHoje ? '1' : undefined} className="flex flex-col items-center">
                  <div
                    className={`h-5 mb-1.5 w-[1.375rem] flex items-center justify-center text-[0.625rem] font-code-metric ${
                      ehHoje ? 'font-extrabold text-on-surface' : futuro ? 'text-secondary/50' : 'text-secondary'
                    }`}
                  >
                    {ehHoje ? (
                      <span className="px-1 rounded bg-primary text-on-primary">{Number(dia.slice(8))}</span>
                    ) : (
                      Number(dia.slice(8))
                    )}
                  </div>
                  {HABITOS.map((h) => {
                    const marcado = conjuntos[h.id].has(dia);
                    return (
                      <button
                        key={h.id}
                        type="button"
                        disabled={futuro}
                        onClick={() => alternar(h.id, dia)}
                        title={`${h.nome} · ${Number(dia.slice(8))}/${mes + 1}${futuro ? '' : marcado ? ' · feito' : ''}`}
                        aria-pressed={marcado}
                        className={`w-[1.375rem] h-[1.375rem] mb-1.5 rounded-md transition-all ${
                          marcado
                            ? `${h.cheio} hover:brightness-95`
                            : futuro
                            ? 'bg-surface-container-low/60 border border-surface-container cursor-default'
                            : 'bg-surface-container-low border border-surface-container hover:bg-surface-container-high'
                        }`}
                      />
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Números */}
      <div className="grid grid-cols-3 gap-2 pt-1 border-t border-surface-container">
        <div className="text-center pt-3">
          <div className="font-code-metric text-lg font-extrabold text-on-surface leading-none">{sequencia}</div>
          <div className="text-[0.625rem] text-secondary mt-1 leading-tight">
            {sequencia === 1 ? 'dia seguido' : 'dias seguidos'}
          </div>
        </div>
        <div className="text-center pt-3">
          <div className="font-code-metric text-lg font-extrabold text-on-surface leading-none">{recorde}</div>
          <div className="text-[0.625rem] text-secondary mt-1 leading-tight">recorde</div>
        </div>
        <div className="text-center pt-3">
          <div className="font-code-metric text-lg font-extrabold text-on-surface leading-none">
            {estudadosNoMes}
            <span className="text-xs text-secondary font-bold">/{diasPassados}</span>
          </div>
          <div className="text-[0.625rem] text-secondary mt-1 leading-tight">dias no mês</div>
        </div>
      </div>
    </section>
  );
};
