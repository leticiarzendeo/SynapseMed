import React, { useEffect, useMemo, useState } from 'react';
import { hojeBR, somarDiasBR } from '../utils/dateBR';

// Bloco "Constância" da tela Hoje (coluna da direita, abaixo do To do da faculdade).
// Um quadradinho por dia do mês: a usuária toca para marcar o dia.
// Três controles (Estudei, Meditação, Atividade física), escolhidos no seletor do topo.
// Navega entre os meses. Salvo no localStorage (chaves synapsemed_*, então também vai para a nuvem).

interface Habito {
  id: string;
  nome: string;
  icone: string;
  storageKey: string;
  /** Cor do quadrado marcado (cores do tema do app). */
  cheio: string;
}

const HABITOS: Habito[] = [
  { id: 'estudei', nome: 'Estudei', icone: 'menu_book', storageKey: 'synapsemed_dias_estudados', cheio: 'bg-primary-fixed-dim' },
  { id: 'meditacao', nome: 'Meditação', icone: 'self_improvement', storageKey: 'synapsemed_dias_meditacao', cheio: 'bg-tertiary-fixed-dim' },
  { id: 'atividade', nome: 'Atividade física', icone: 'fitness_center', storageKey: 'synapsemed_dias_atividade_fisica', cheio: 'bg-tertiary' },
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
  const [habitoId, setHabitoId] = useState(HABITOS[0].id);
  const habito = HABITOS.find((h) => h.id === habitoId) || HABITOS[0];
  const dias = marcas[habito.id] || [];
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

  const conjunto = useMemo(() => new Set(dias), [dias]);
  const sequencia = sequenciaAtual(conjunto, hoje);
  const recorde = useMemo(() => maiorSequencia([...dias].sort()), [dias]);

  const { ano, mes } = visivel;
  const mesAtual = ano === anoHoje && mes === mesHoje;
  const diasDoMes = Array.from({ length: diasNoMes(ano, mes) }, (_, i) => isoDe(ano, mes, i + 1));
  // Espaços vazios antes do dia 1, para a semana começar na segunda.
  const dowDia1 = new Date(`${diasDoMes[0]}T12:00:00Z`).getUTCDay(); // 0=dom
  const vazios = dowDia1 === 0 ? 6 : dowDia1 - 1;
  const diasPassados = diasDoMes.filter((d) => d <= hoje).length;
  const estudadosNoMes = diasDoMes.filter((d) => conjunto.has(d)).length;

  const mudarMes = (delta: number) =>
    setVisivel(({ ano: a, mes: m }) => {
      const n = m + delta;
      return { ano: a + Math.floor(n / 12), mes: ((n % 12) + 12) % 12 };
    });

  const alternar = (dia: string) => {
    if (dia > hoje) return;
    setMarcas((prev) => {
      const lista = prev[habito.id] || [];
      return { ...prev, [habito.id]: lista.includes(dia) ? lista.filter((d) => d !== dia) : [...lista, dia] };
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

      {/* Seletor: Estudei / Meditação / Atividade física */}
      <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-surface-container-low border border-surface-container">
        {HABITOS.map((h) => {
          const ativo = h.id === habito.id;
          return (
            <button
              key={h.id}
              type="button"
              onClick={() => setHabitoId(h.id)}
              aria-pressed={ativo}
              className={`flex flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 transition-colors ${
                ativo ? 'bg-surface-container-lowest shadow-xs text-on-surface' : 'text-secondary hover:text-on-surface'
              }`}
            >
              <span className="flex items-center gap-1">
                <span className={`w-2 h-2 rounded-sm ${h.cheio}`} />
                <span className="material-symbols-outlined text-[1rem]">{h.icone}</span>
              </span>
              <span className="text-[0.625rem] font-bold leading-tight text-center">{h.nome}</span>
            </button>
          );
        })}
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

      {/* Quadradinhos do mês */}
      <div>
        <div className="grid grid-cols-7 gap-1.5 mb-1">
          {LETRAS_DIAS.map((l, i) => (
            <div key={i} className="text-center text-[0.625rem] font-bold text-secondary/70">
              {l}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-x-1.5 gap-y-1">
          {Array.from({ length: vazios }, (_, i) => (
            <div key={`v${i}`} />
          ))}
          {diasDoMes.map((dia) => {
            const futuro = dia > hoje;
            const ehHoje = dia === hoje;
            const marcado = conjunto.has(dia);
            const n = Number(dia.slice(8));
            return (
              <div key={dia} className="flex flex-col items-center gap-0.5">
                <span
                  className={`text-[0.625rem] font-code-metric leading-none ${
                    ehHoje ? 'font-extrabold text-on-surface' : futuro ? 'text-secondary/40' : 'text-secondary'
                  }`}
                >
                  {ehHoje ? <span className="px-1 rounded bg-primary text-on-primary">{n}</span> : n}
                </span>
                <button
                  type="button"
                  disabled={futuro}
                  onClick={() => alternar(dia)}
                  title={futuro ? `${n}/${mes + 1}` : `${habito.nome} · ${n}/${mes + 1} · ${marcado ? 'feito (toque para desmarcar)' : 'toque para marcar'}`}
                  aria-label={`${habito.nome} ${n}/${mes + 1}`}
                  aria-pressed={marcado}
                  data-dia={dia}
                  className={`w-full aspect-square rounded-md transition-all ${
                    marcado
                      ? `${habito.cheio} hover:brightness-95`
                      : futuro
                      ? 'bg-surface-container-low/60 border border-surface-container cursor-default'
                      : 'bg-surface-container-low border border-surface-container hover:bg-surface-container-high'
                  }`}
                />
              </div>
            );
          })}
        </div>
      </div>

      {/* Números */}
      <div className="grid grid-cols-3 gap-2 border-t border-surface-container">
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
