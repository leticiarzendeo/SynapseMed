import React, { useEffect, useState } from 'react';
import { hojeBR, somarDiasBR } from '../utils/dateBR';

// Bloco "Constância" da tela Hoje (coluna da direita, abaixo do To do da faculdade).
// Três calendarinhos, um embaixo do outro: Estudei, Meditação e Atividade física.
// Um quadradinho por dia do mês: a usuária toca para marcar o dia. Um só seletor de mês para os três.
// Salvo no localStorage (chaves synapsemed_*, então também vai para a nuvem).

interface Habito {
  id: string;
  nome: string;
  icone: string;
  storageKey: string;
}

const HABITOS: Habito[] = [
  { id: 'estudei', nome: 'Estudei', icone: 'menu_book', storageKey: 'synapsemed_dias_estudados' },
  { id: 'meditacao', nome: 'Meditação', icone: 'self_improvement', storageKey: 'synapsemed_dias_meditacao' },
  { id: 'atividade', nome: 'Atividade física', icone: 'fitness_center', storageKey: 'synapsemed_dias_atividade_fisica' },
];
const LETRAS_DIAS = ['S', 'T', 'Q', 'Q', 'S', 'S', 'D'];
const MESES = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

const loadDias = (key: string): string[] => {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(parsed) ? parsed.filter((d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)) : [];
  } catch {
    return [];
  }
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
  const [marcas, setMarcas] = useState<Record<string, string[]>>(() =>
    Object.fromEntries(HABITOS.map((h) => [h.id, loadDias(h.storageKey)]))
  );
  const hoje = hojeBR();
  const anoHoje = Number(hoje.slice(0, 4));
  const mesHoje = Number(hoje.slice(5, 7)) - 1;
  const [visivel, setVisivel] = useState({ ano: anoHoje, mes: mesHoje });

  useEffect(() => {
    try {
      for (const h of HABITOS) localStorage.setItem(h.storageKey, JSON.stringify(marcas[h.id] || []));
    } catch {
      /* armazenamento indisponível: segue só em memória */
    }
  }, [marcas]);

  const { ano, mes } = visivel;
  const mesAtual = ano === anoHoje && mes === mesHoje;
  const diasDoMes = Array.from({ length: diasNoMes(ano, mes) }, (_, i) => isoDe(ano, mes, i + 1));
  // Espaços vazios antes do dia 1, para a semana começar na segunda.
  const dowDia1 = new Date(`${diasDoMes[0]}T12:00:00Z`).getUTCDay(); // 0=dom
  const vazios = dowDia1 === 0 ? 6 : dowDia1 - 1;
  const diasPassados = diasDoMes.filter((d) => d <= hoje).length;

  const mudarMes = (delta: number) =>
    setVisivel(({ ano: a, mes: m }) => {
      const n = m + delta;
      return { ano: a + Math.floor(n / 12), mes: ((n % 12) + 12) % 12 };
    });

  const alternar = (habitoId: string, dia: string) => {
    if (dia > hoje) return;
    setMarcas((prev) => {
      const lista = prev[habitoId] || [];
      return { ...prev, [habitoId]: lista.includes(dia) ? lista.filter((d) => d !== dia) : [...lista, dia] };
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
          <p className="text-[0.6875rem] text-secondary leading-tight mt-0.5">Toque no dia para marcar</p>
        </div>
      </div>

      {/* Navegação do mês (vale para os três) */}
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

      {/* Um calendarinho por controle, um embaixo do outro */}
      {HABITOS.map((h) => {
        const lista = marcas[h.id] || [];
        const conjunto = new Set<string>(lista);
        const sequencia = sequenciaAtual(conjunto, hoje);
        const recorde = maiorSequencia([...lista].sort());
        const feitosNoMes = diasDoMes.filter((d) => conjunto.has(d)).length;

        return (
          <div key={h.id} className="pt-3 border-t border-surface-container">
            {/* Título + números */}
            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="material-symbols-outlined text-[1rem] text-primary-fixed-dim">{h.icone}</span>
                <span className="text-xs font-bold text-on-surface truncate">{h.nome}</span>
              </div>
              <div className="flex items-center gap-2 text-[0.625rem] text-secondary whitespace-nowrap">
                <span title="Dias seguidos">
                  <span className="font-code-metric font-extrabold text-on-surface">{sequencia}</span> seguidos
                </span>
                <span title="Recorde de dias seguidos">
                  <span className="font-code-metric font-extrabold text-on-surface">{recorde}</span> recorde
                </span>
                <span title="Dias marcados no mês">
                  <span className="font-code-metric font-extrabold text-on-surface">{feitosNoMes}</span>/{diasPassados}
                </span>
              </div>
            </div>

            {/* Quadradinhos */}
            <div className="grid grid-cols-7 gap-1 w-fit mx-auto">
              {LETRAS_DIAS.map((l, i) => (
                <div key={i} className="w-5 text-center text-[0.5625rem] font-bold text-secondary/60">
                  {l}
                </div>
              ))}
              {Array.from({ length: vazios }, (_, i) => (
                <div key={`v${i}`} />
              ))}
              {diasDoMes.map((dia) => {
                const futuro = dia > hoje;
                const ehHoje = dia === hoje;
                const marcado = conjunto.has(dia);
                const n = Number(dia.slice(8));
                return (
                  <button
                    key={dia}
                    type="button"
                    disabled={futuro}
                    onClick={() => alternar(h.id, dia)}
                    title={futuro ? `${n}/${mes + 1}` : `${h.nome} · ${n}/${mes + 1} · ${marcado ? 'feito (toque para desmarcar)' : 'toque para marcar'}`}
                    aria-label={`${h.nome} ${n}/${mes + 1}`}
                    aria-pressed={marcado}
                    data-habito={h.id}
                    data-dia={dia}
                    className={`w-5 h-5 rounded-[0.3rem] text-[0.5625rem] font-code-metric leading-none flex items-center justify-center transition-colors ${
                      marcado
                        ? 'bg-primary-fixed-dim text-white hover:brightness-95'
                        : futuro
                        ? 'bg-surface-container-low/60 text-secondary/30 cursor-default'
                        : 'bg-surface-container-low border border-surface-container text-secondary/70 hover:bg-surface-container-high'
                    } ${ehHoje ? 'ring-2 ring-primary ring-offset-1 ring-offset-surface-container-lowest font-extrabold' : ''}`}
                  >
                    {n}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </section>
  );
};
