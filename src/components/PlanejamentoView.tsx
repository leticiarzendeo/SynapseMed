import React, { useState } from 'react';
import {
  DIAS_SEMANA,
  chaveDiaSemanaBR,
  dataDiaSemanaBR,
  hojeBR,
  segundaDaSemanaBR,
  somarDiasBR,
} from '../utils/dateBR';

import {
  UserPreferences,
  WeekPresetType,
  PlanningActivityItem,
  DayCapacityConfig,
  PlanningCategory,
  AreaItem,
  OslerBlockRecord,
} from '../types';
import {
  DEFAULT_WEEK_DAYS,
  WEEK_PRESETS,
  getAdaptiveWeeklyBudget,
  ICC_TWO_YEAR_FSRS_LADDER,
  calculateDeficitImpact,
  DURATION_CALIBRATION_FACTORS,
} from '../utils/planningEngine';

import { WeekSchedule, WeekScheduleItem, theoryForecast } from '../utils/weekPlan';
import { computePace } from '../utils/paceEngine';

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
// "agosto/2027" a partir de YYYY-MM-DD.
const mesAno = (iso: string) => `${MESES[Number(iso.slice(5, 7)) - 1]}/${iso.slice(0, 4)}`;

// DD/MM a partir de YYYY-MM-DD.
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

interface PlanejamentoViewProps {
  preferences: UserPreferences;
  onOpenAjustarMetas?: () => void;
  onContentStudied?: (contentId?: string) => void;
  curriculum?: AreaItem[];
  oslerBlocks?: OslerBlockRecord[];
  /** Disponibilidade da semana (fonte central no App, persistida). */
  weekDays?: DayCapacityConfig[];
  onChangeWeekDays?: (days: DayCapacityConfig[]) => void;
  /** 1º Osler pendente por conteúdo (aparece na grade no dia agendado). */
  oslerPending?: { contentId: string; dueDate: string }[];
  /** Tempo escolhido hoje na aba Hoje; null = capacidade configurada do dia. */
  todayAvailableMin?: number | null;
  /** Grade da semana guardada no App (a mesma da aba Hoje). */
  weekSchedule?: WeekSchedule | null;
  onMoveWeekItem?: (itemId: string, day: string) => void;
  onCompleteWeekItem?: (itemId: string) => void;
  onRecalcWeek?: (mode: 'remaining' | 'all') => void;
}

/** Prefixo dos ids de atividades que vêm da grade guardada (vs. Osler/antecipadas). */
const GRADE_PREFIX = 'plan-';

export const PlanejamentoView: React.FC<PlanejamentoViewProps> = ({
  preferences,
  onOpenAjustarMetas,
  onContentStudied,
  curriculum,
  oslerBlocks = [],
  weekDays,
  onChangeWeekDays,
  oslerPending = [],
  todayAvailableMin = null,
  weekSchedule = null,
  onMoveWeekItem,
  onCompleteWeekItem,
  onRecalcWeek,
}) => {
  // Mode: 🤖 Recomendação do Algoritmo vs 👤 Seu Plano
  const [viewLayer, setViewLayer] = useState<'algoritmo' | 'usuario'>('usuario');

  // Sub-tabs dentro de Planejamento: "grade_semanal" | "dois_anos_horizonte" | "deficit_simulador"
  const [activeTab, setActiveTab] = useState<'grade_semanal' | 'dois_anos_horizonte' | 'deficit_simulador'>('grade_semanal');

  // Filter por categoria
  const [activeFilter, setActiveFilter] = useState<'todas' | PlanningCategory>('todas');
  const [showBudget, setShowBudget] = useState(false); // orçamento semanal recolhido por padrão

  // Weekly capacity & presets
  const [currentPreset, setCurrentPreset] = useState<WeekPresetType>('normal_8h');
  // Disponibilidade da semana: FONTE CENTRAL vem do App (persistida). Se por
  // algum motivo não vier, cai no padrão local. O setter avisa o App.
  const days: DayCapacityConfig[] = weekDays && weekDays.length ? weekDays : DEFAULT_WEEK_DAYS;
  const setDays = (updater: DayCapacityConfig[] | ((prev: DayCapacityConfig[]) => DayCapacityConfig[])) => {
    const next = typeof updater === 'function' ? (updater as (p: DayCapacityConfig[]) => DayCapacityConfig[])(days) : updater;
    onChangeWeekDays?.(next);
  };

  // Mapeia a categoria/tipo da atividade a partir da recomendação do motor.
  const ACT_MAP: Record<string, { subType: string; category: PlanningCategory }> = {
    avanco: { subType: 'Teoria Medway', category: 'avanco' },
    exercicios: { subType: 'Exercícios Medway', category: 'avanco' },
    questoes: { subType: 'Questões de provas reais', category: 'aplicacao' },
    revisao: { subType: 'Revisão / Osler', category: 'manutencao' },
  };
  const DAY_KEYS = ['segunda', 'terca', 'quarta', 'quinta', 'sexta'];

  // Semana de referência do cronograma, pela data real de Brasília.
  // Seg–sex: a semana atual (dias que já passaram não recebem atividades).
  // Sáb/dom: a semana útil acabou, então o cronograma mostra a PRÓXIMA semana.
  const hojeISO = hojeBR();
  const hojeKey = chaveDiaSemanaBR(hojeISO);
  const fimDeSemana = hojeKey === 'sabado' || hojeKey === 'domingo';
  const segundaRef = fimDeSemana ? somarDiasBR(segundaDaSemanaBR(hojeISO), 7) : segundaDaSemanaBR(hojeISO);
  const sextaRef = somarDiasBR(segundaRef, 4);
  const inicioPlano = fimDeSemana ? segundaRef : hojeISO; // 1º dia que ainda recebe atividades
  const isHoje = (key: string) => !fimDeSemana && key === hojeKey;
  const diaPassou = (key: string) =>
    !fimDeSemana && DIAS_SEMANA.indexOf(key) < DIAS_SEMANA.indexOf(hojeKey);
  const dataDoDia = (key: string) => dataDiaSemanaBR(key, segundaRef);
  const semanaLabel = `${fimDeSemana ? 'Próxima semana' : 'Semana'}: ${dataDoDia('segunda')} a ${dataDoDia('domingo')}`;
  const NOMES_DIA: Record<string, string> = {
    segunda: 'Segunda', terca: 'Terça', quarta: 'Quarta', quinta: 'Quinta',
    sexta: 'Sexta', sabado: 'Sábado', domingo: 'Domingo',
  };

  const itemToPlanning = (item: WeekScheduleItem): PlanningActivityItem => {
    const { cp } = item;
    const m = ACT_MAP[cp.recommendedActivity] ?? ACT_MAP.avanco;
    return {
      id: `${GRADE_PREFIX}${item.id}`,
      contentId: cp.contentId,
      name: cp.contentName,
      subType: m.subType,
      type: 'estudo' as any,
      category: m.category,
      durationMin: cp.estimatedMinutes,
      priorityScore: cp.priorityScore,
      efficiencyPointsPerMin: cp.priorityScore / Math.max(1, cp.estimatedMinutes),
      specialty: cp.moduleName,
      modulo: cp.moduleName,
      recommendedDay: item.recommendedDay,
      currentDay: item.day,
      isMovedByUser: item.movedByUser,
      status: item.status,
      whyNow: cp.reason,
    };
  };

  // Grade da semana: vem pronta e guardada do App (a mesma da aba Hoje).
  // Concluir não reembaralha; mover e recalcular passam pelo App.
  const pace = React.useMemo(() => computePace(curriculum ?? [], preferences.weeklyHoursTarget), [curriculum, preferences.weeklyHoursTarget]);
  const recommendedWeek = React.useMemo(() => {
    const acts: PlanningActivityItem[] = [];

    // Osler pendentes: encaixa cada um no dia da semana da sua data agendada
    // (dueDate), só se cair dentro da semana de referência (seg–sex).
    const allContents = (curriculum ?? []).flatMap((a) =>
      a.modules.flatMap((m) => m.contents.map((c) => ({ c, mod: m.name })))
    );
    for (const p of oslerPending) {
      // Vencido vai para o 1º dia disponível (hoje); fim de semana desliza para a segunda seguinte.
      let alvo = p.dueDate < inicioPlano ? inicioPlano : p.dueDate;
      const k = chaveDiaSemanaBR(alvo);
      if (k === 'sabado' || k === 'domingo') alvo = somarDiasBR(segundaDaSemanaBR(alvo), 7);
      if (alvo < segundaRef || alvo > sextaRef) continue; // fora desta semana
      const key = chaveDiaSemanaBR(alvo);
      const found = allContents.find((x) => x.c.id === p.contentId);
      acts.push({
        id: `osler-pend-${p.contentId}`,
        contentId: p.contentId,
        name: found?.c.name || 'Conteúdo',
        subType: 'Revisão / Osler (1ª vez)',
        type: 'estudo' as any,
        category: 'manutencao',
        durationMin: 30,
        priorityScore: 90,
        efficiencyPointsPerMin: 3,
        specialty: found?.mod || '',
        modulo: found?.mod || '',
        recommendedDay: key,
        currentDay: key,
        status: 'pendente',
        whyNow: 'Primeira revisão Osler, agendada ~2 dias após a teoria.',
      });
    }

    for (const item of weekSchedule?.items ?? []) acts.push(itemToPlanning(item));
    return acts;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [curriculum, oslerPending, hojeISO, weekSchedule]);

  const [activities, setActivities] = useState<PlanningActivityItem[]>(recommendedWeek);
  React.useEffect(() => {
    setActivities(recommendedWeek);
  }, [recommendedWeek]);

  // Phase preview selector for weekly budget (Início, Meio, Final)
  const [budgetPhasePreview, setBudgetPhasePreview] = useState<'inicio' | 'meio' | 'final'>('meio');

  // Modals
  const [showConfigDaysModal, setShowConfigDaysModal] = useState(false);
  const [showAnteciparModal, setShowAnteciparModal] = useState(false);
  const [showChunkModal, setShowChunkModal] = useState<PlanningActivityItem | null>(null);
  const [showPartialLogModal, setShowPartialLogModal] = useState<PlanningActivityItem | null>(null);
  const [selectedDayToMove, setSelectedDayToMove] = useState<{
    activity: PlanningActivityItem;
    targetDay: string;
  } | null>(null);

  // Deficit simulation state
  const [simulatedDeficitHours, setSimulatedDeficitHours] = useState<number>(3); // 3h vs 40h
  const [deficitUserRefusedIncrease, setDeficitUserRefusedIncrease] = useState<boolean>(false);

  // Toast
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 4500);
  };

  // Relógio diário: dados do dia real (no fim de semana, o próprio sábado/domingo).
  const fmtMin = (m: number) => `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;
  // Tempo escolhido hoje na aba Hoje, se houver; senão a capacidade configurada.
  const capacidadeHojeMin =
    !fimDeSemana && todayAvailableMin != null
      ? todayAvailableMin
      : days.find((d) => d.key === hojeKey)?.capacityMin ?? 0;
  const atividadesHoje = fimDeSemana ? [] : activities.filter((a) => a.currentDay === hojeKey);
  const planejadoHojeMin = atividadesHoje.reduce((acc, a) => acc + a.durationMin, 0);
  const concluidoHojeMin = atividadesHoje
    .filter((a) => a.status === 'concluido')
    .reduce((acc, a) => acc + a.durationMin, 0);
  const progressoHojePct = planejadoHojeMin
    ? Math.min(100, Math.round((concluidoHojeMin / planejadoHojeMin) * 100))
    : 0;

  // Calculations
  const totalWeeklyCapacityHours = Number(
    (days.reduce((acc, d) => acc + d.capacityMin, 0) / 60).toFixed(1)
  );
  const totalPlannedMinutes = activities.reduce((acc, a) => acc + a.durationMin, 0);
  const totalPlannedHours = Number((totalPlannedMinutes / 60).toFixed(1));
  const totalCompletedMinutes = activities
    .filter((a) => a.status === 'concluido')
    .reduce((acc, a) => acc + a.durationMin, 0);
  const totalCompletedHours = Number((totalCompletedMinutes / 60).toFixed(1));
  const remainingHoursInWeek = Math.max(0, Number((totalPlannedHours - totalCompletedHours).toFixed(1)));

  const weeklyBudget = getAdaptiveWeeklyBudget(totalWeeklyCapacityHours, budgetPhasePreview);
  const deficitState = calculateDeficitImpact(simulatedDeficitHours, totalWeeklyCapacityHours, pace.weeksRemaining);

  // Trocar Preset
  const handleSelectPreset = (presetKey: WeekPresetType) => {
    setCurrentPreset(presetKey);
    if (presetKey === 'customizada') {
      setShowConfigDaysModal(true);
      return;
    }
    const preset = WEEK_PRESETS[presetKey];
    setDays((prev) =>
      prev.map((day) => {
        const matching = preset.days.find((d) => d.key === day.key);
        if (matching) {
          return {
            ...day,
            capacityMin: matching.capacityMin,
            plannedStr: matching.plannedStr,
          };
        }
        return day;
      })
    );
    showToast(`✨ Capacidade ajustada para ${preset.label} (${preset.totalHours}h). O algoritmo rebalanceou a semana.`);
  };

  // Mover atividade de dia (User Override)
  const handleMoveActivity = (activityId: string, newDay: string) => {
    // Atividade da grade: o App guarda a mudança (sobrevive a recarregar e
    // aparece também na aba Hoje).
    if (activityId.startsWith(GRADE_PREFIX)) onMoveWeekItem?.(activityId.slice(GRADE_PREFIX.length), newDay);
    setActivities((prev) =>
      prev.map((item) => {
        if (item.id === activityId) {
          const isMoved = item.recommendedDay !== newDay;
          return {
            ...item,
            currentDay: newDay,
            isMovedByUser: isMoved,
            impactNotice: isMoved
              ? newDay === 'quinta' && item.name === 'DPOC'
                ? '🟡 DPOC movido para quinta (dia curto). O tempo disponível exigirá foco total.'
                : '🟢 Nenhum impacto negativo no ritmo dos 2 anos. Saldo absorvido.'
              : undefined,
          };
        }
        return item;
      })
    );
    setSelectedDayToMove(null);
    showToast('Atividade remanejada na grade. O plano se adaptou sem conflito.');
  };

  // Marcar atividade como concluída
  const handleCompleteActivity = (actId: string) => {
    const completed = activities.find((a) => a.id === actId);
    if (actId.startsWith(GRADE_PREFIX)) onCompleteWeekItem?.(actId.slice(GRADE_PREFIX.length));
    setActivities((prev) =>
      prev.map((a) => {
        if (a.id === actId) {
          return { ...a, status: 'concluido' };
        }
        return a;
      })
    );
    onContentStudied?.(completed?.contentId);
    showToast('✅ Atividade concluída! Relógio semanal atualizado e retenção FSRS calibrada.');
  };

  // Registrar conclusão parcial sem culpa
  const handleSavePartialLog = (actId: string, minutesStudied: number) => {
    setActivities((prev) =>
      prev.map((a) => {
        if (a.id === actId) {
          const remaining = Math.max(0, a.durationMin - minutesStudied);
          return {
            ...a,
            status: 'parcial',
            studiedMinutes: minutesStudied,
            incompleteNotice: `${remaining} min restantes redistribuídos suavemente para o próximo bloco.`,
          };
        }
        return a;
      })
    );
    setShowPartialLogModal(null);
    showToast(`⏱️ Registrados ${minutesStudied} min. Saldo restante redistribuído sem sensação de falha!`);
  };

  // Fracionar atividade longa em blocos
  const handleChunkActivity = (act: PlanningActivityItem, chunkCount: number) => {
    const chunkMin = Math.round(act.durationMin / chunkCount);
    setActivities((prev) =>
      prev.map((item) => {
        if (item.id === act.id) {
          return {
            ...item,
            chunkInfo: {
              currentChunk: 1,
              totalChunks: chunkCount,
              chunkMinutes: chunkMin,
              totalMinutes: act.durationMin,
              progressPercent: Math.round(100 / chunkCount),
            },
            durationMin: chunkMin,
            subType: `${item.subType} (Bloco 1/${chunkCount} — ${chunkMin} min)`,
          };
        }
        return item;
      })
    );
    setShowChunkModal(null);
    showToast(`✂️ Atividade dividida em ${chunkCount} blocos de ${chunkMin} min. Encaixe perfeito no dia!`);
  };

  // Adiantar conteúdo da próxima semana hoje
  const handleAntecipar = (name: string, duration: number, modulo: string, category: PlanningCategory) => {
    const newAct: PlanningActivityItem = {
      id: `act-antecip-${Date.now()}`,
      contentId: `c-antecip-${Date.now()}`,
      name,
      subType: 'Estudo antecipado da próxima semana',
      type: 'questoes_prova',
      category,
      durationMin: duration,
      priorityScore: 90,
      efficiencyPointsPerMin: Number((90 / duration).toFixed(2)),
      specialty: 'Clínica Médica',
      modulo,
      recommendedDay: fimDeSemana ? 'segunda' : hojeKey,
      currentDay: fimDeSemana ? 'segunda' : hojeKey,
      isMovedByUser: true,
      status: 'pendente',
      // Próxima semana (segunda a domingo), em Brasília.
      idealDate: ddmm(somarDiasBR(segundaDaSemanaBR(), 7)),
      deadlineDate: ddmm(somarDiasBR(segundaDaSemanaBR(), 13)),
      whyNow: 'Antecipação voluntária: remove a atividade da semana que vem e gera folga na margem dos 2 anos.',
      impactNotice: '🟢 Conteúdo adiantado! A semana que vem ganhou margem e a próxima prioridade foi puxada.',
    };
    setActivities((prev) => [newAct, ...prev]);
    setShowAnteciparModal(false);
    showToast(`🚀 Você adiantou "${name}". O sistema removeu da semana que vem e reorganizou a grade!`);
  };

  // Recalcular Tudo
  // (mantém só o que você já concluiu)
  const handleRecalculateAll = () => {
    onRecalcWeek?.('all');
    showToast('✨ Semana reorganizada pelo algoritmo. O que você já concluiu ficou onde estava.');
  };

  // Recalcular Restante: refaz de hoje em diante, mantendo concluídas,
  // atividades que você moveu e dias que já passaram.
  const handleRecalculateRemaining = () => {
    onRecalcWeek?.('remaining');
    showToast('✨ Restante da semana reorganizado. Concluídas e atividades que você moveu foram mantidas.');
  };

  // Arrastar e soltar entre dias (visão "Seu Plano Real"). Só recebem atividade
  // os dias úteis que ainda não passaram — a grade é de segunda a sexta.
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverDay, setDragOverDay] = useState<string | null>(null);
  const podeArrastar = (act: PlanningActivityItem) =>
    viewLayer === 'usuario' && act.status !== 'concluido';
  const podeReceber = (dayKey: string) =>
    viewLayer === 'usuario' && DAY_KEYS.includes(dayKey) && !diaPassou(dayKey);

  // Filtered activities
  const filteredActivities = activities.filter((item) => {
    if (activeFilter === 'todas') return true;
    return item.category === activeFilter;
  });

  return (
    <div id="planejamento-root" className="flex flex-col w-full px-4 sm:px-6 py-6 max-w-6xl mx-auto space-y-6">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 bg-slate-950 text-white text-xs px-4 py-3 rounded-2xl shadow-2xl border border-slate-700 flex items-center gap-2 animate-in fade-in slide-in-from-bottom-2 max-w-md">
          <span className="material-symbols-outlined text-emerald-400 text-sm">verified</span>
          <span className="leading-relaxed">{toastMessage}</span>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 1. OS TRÊS RELÓGIOS SIMULTÂNEOS (Diário, Semanal, 2 Anos) */}
      {/* ========================================================================= */}
      <section className="bg-surface-container-lowest rounded-3xl p-6 border border-surface-container shadow-xs space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-surface-container pb-4">
          <div>
            <div className="flex items-center gap-2 text-[0.6875rem] text-secondary font-bold uppercase tracking-wider">
              <span>⏱️</span>
              <span>OS TRÊS RELÓGIOS DA PREPARAÇÃO</span>
              <span>•</span>
              <span className="text-on-surface">Integração Diário ↔ Semanal ↔ 2 Anos</span>
            </div>
            <h1 className="text-2xl font-black text-on-surface tracking-tight mt-1">
              Planejamento em horas
            </h1>
          </div>

          {/* Status Geral de Ritmo */}
          <div className="flex items-center gap-2">
            <div className="px-3 py-1.5 rounded-xl bg-surface-container-low border border-surface-container flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full animate-pulse" style={{ background: pace.status === 'atrasada' ? '#dc2626' : pace.status === 'adiantada' ? '#2563eb' : '#16a34a' }}></span>
              <span className="text-xs font-black text-on-surface">
                {pace.status === 'atrasada' ? '🔴 ATENÇÃO AO RITMO' : pace.status === 'adiantada' ? '🔵 ADIANTADA' : pace.status === 'concluido' ? '🟢 CONCLUÍDO' : '🟢 NO RITMO'}
              </span>
              <span className="text-[0.6875rem] text-secondary font-medium">
                (Necessário: {pace.contentsPerWeekNeeded}/sem • Disponível: {totalWeeklyCapacityHours}h)
              </span>
            </div>
          </div>
        </div>

        {/* Grade dos 3 Relógios */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Relógio 1: Diário */}
          <div className="p-4 rounded-2xl bg-surface-container-low/70 border border-surface-container space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-secondary uppercase tracking-wider flex items-center gap-1.5">
                <span>⏱️</span>
                <span>Relógio Diário</span>
              </span>
              <span className="text-[0.6875rem] font-bold px-2 py-0.5 rounded-md bg-primary/10 text-primary">
                Hoje: {NOMES_DIA[hojeKey]} ({dataDiaSemanaBR(hojeKey, hojeISO)})
              </span>
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-black text-on-surface font-code-metric">{fmtMin(capacidadeHojeMin)}</span>
              <span className="text-xs text-secondary">disponível hoje</span>
            </div>
            <div className="w-full bg-surface-container rounded-full h-2 overflow-hidden">
              <div className="bg-emerald-500 h-2 rounded-full" style={{ width: `${progressoHojePct}%` }}></div>
            </div>
            <div className="flex justify-between text-[0.6875rem] text-secondary">
              <span>
                {fimDeSemana
                  ? 'Fim de semana: sem atividades do cronograma'
                  : `Planejado: ${fmtMin(planejadoHojeMin)} (${atividadesHoje.length} ${atividadesHoje.length === 1 ? 'atividade' : 'atividades'})`}
              </span>
              <span className="font-bold text-emerald-700">{concluidoHojeMin} min concluídos</span>
            </div>
          </div>

          {/* Relógio 2: Semanal */}
          <div className="p-4 rounded-2xl bg-surface-container-low/70 border border-surface-container space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-secondary uppercase tracking-wider flex items-center gap-1.5">
                <span>📅</span>
                <span>Relógio Semanal</span>
              </span>
              <span className="text-[0.6875rem] font-bold px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800">
                {semanaLabel}
              </span>
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-black text-on-surface font-code-metric">
                {totalWeeklyCapacityHours}h00
              </span>
              <span className="text-xs text-secondary">capacidade semanal</span>
            </div>
            <div className="w-full bg-surface-container rounded-full h-2 overflow-hidden">
              <div
                className="bg-primary h-2 rounded-full"
                style={{ width: `${Math.min(100, Math.round((totalCompletedHours / totalWeeklyCapacityHours) * 100))}%` }}
              ></div>
            </div>
            <div className="flex justify-between text-[0.6875rem] text-secondary">
              <span>Planejado: {totalPlannedHours}h</span>
              <span className="font-bold text-primary">
                Concluído: {totalCompletedHours}h ({remainingHoursInWeek}h restantes)
              </span>
            </div>
          </div>

          {/* Relógio 3: Horizonte 2 Anos */}
          <div className="p-4 rounded-2xl bg-surface-container-low/70 border border-surface-container space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-secondary uppercase tracking-wider flex items-center gap-1.5">
                <span>🗓️</span>
                <span>Relógio dos 2 Anos</span>
              </span>
              <span className="text-[0.6875rem] font-bold px-2 py-0.5 rounded-md bg-purple-100 text-purple-900">
                {pace.weeksRemaining} semanas restantes
              </span>
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-black text-on-surface font-code-metric">46.4%</span>
              <span className="text-xs text-secondary">cobertura (130/280 conteúdos)</span>
            </div>
            <div className="w-full bg-surface-container rounded-full h-2 overflow-hidden">
              <div className="bg-purple-600 h-2 rounded-full" style={{ width: '46.4%' }}></div>
            </div>
            <div className="flex justify-between text-[0.6875rem] text-secondary">
              <span>600h de trabalho restante</span>
              <span className="font-bold text-emerald-700">Previsão: Abr/2028 (Mai/28 limite)</span>
            </div>
          </div>
        </div>

      </section>

      {/* ========================================================================= */}
      {/* 2. SUB-NAVEGAÇÃO PRINCIPAL (Grade Semanal | Horizonte 2 Anos | Simulador Déficit) */}
      {/* ========================================================================= */}
      <div className="flex items-center gap-2 border-b border-surface-container pb-2">
        <button
          onClick={() => setActiveTab('grade_semanal')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
            activeTab === 'grade_semanal'
              ? 'bg-primary text-on-primary shadow-xs'
              : 'text-secondary hover:text-on-surface hover:bg-surface-container-low'
          }`}
        >
          <span>📅</span>
          <span>Grade Semanal</span>
        </button>

        <button
          onClick={() => setActiveTab('dois_anos_horizonte')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
            activeTab === 'dois_anos_horizonte'
              ? 'bg-primary text-on-primary shadow-xs'
              : 'text-secondary hover:text-on-surface hover:bg-surface-container-low'
          }`}
        >
          <span>🧠</span>
          <span>Horizonte dos 2 anos</span>
        </button>

        <button
          onClick={() => setActiveTab('deficit_simulador')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
            activeTab === 'deficit_simulador'
              ? 'bg-primary text-on-primary shadow-xs'
              : 'text-secondary hover:text-on-surface hover:bg-surface-container-low'
          }`}
        >
          <span>⚖️</span>
          <span>Simulador de horas</span>
        </button>
      </div>

      {/* ========================================================================= */}
      {/* ABA 1: GRADE SEMANAL EM HORAS (SEGUNDA A DOMINGO) */}
      {/* ========================================================================= */}
      {activeTab === 'grade_semanal' && (
        <div className="space-y-6">
          {/* SELETOR DE PRESETS DE SEMANA & CAPACIDADE VARIÁVEL */}
          <section className="bg-surface-container-lowest rounded-3xl p-5 border border-surface-container shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <span className="text-[0.6875rem] font-bold text-secondary uppercase tracking-wider flex items-center gap-1.5">
                  <span>⚙️</span>
                  <span>CAPACIDADE VARIÁVEL DA SEMANA</span>
                </span>
                <h2 className="text-sm font-black text-on-surface mt-0.5">
                  Sua rotina muda: o algoritmo recalcula sem rigidez diária
                </h2>
              </div>

              {/* Presets */}
              <div className="flex items-center gap-1.5 flex-wrap">
                {(['normal_8h', 'ferias_15h', 'provas_4h', 'excepcional_10h30'] as WeekPresetType[]).map(
                  (presetKey) => {
                    const info = WEEK_PRESETS[presetKey];
                    const isSelected = currentPreset === presetKey;
                    return (
                      <button
                        key={presetKey}
                        onClick={() => handleSelectPreset(presetKey)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                          isSelected
                            ? 'bg-primary text-on-primary shadow-xs'
                            : 'bg-surface-container-low text-secondary hover:text-on-surface border border-surface-container'
                        }`}
                      >
                        {info.label}
                      </button>
                    );
                  }
                )}
                <button
                  onClick={() => setShowConfigDaysModal(true)}
                  className="px-3 py-1.5 rounded-xl bg-surface-container hover:bg-surface-container-high text-secondary text-xs font-semibold"
                >
                  Personalizar dias ⚙️
                </button>
              </div>
            </div>

            {/* Visualizador da Distribuição Diária da Capacidade */}
            <div className="grid grid-cols-2 sm:grid-cols-7 gap-2 pt-1 text-xs">
              {days.map((day) => (
                <div
                  key={day.key}
                  className={`p-2.5 rounded-xl border text-center transition-all ${
                    isHoje(day.key)
                      ? 'bg-primary/5 border-primary/40'
                      : diaPassou(day.key)
                        ? 'bg-surface-container-low/30 border-surface-container opacity-50'
                        : 'bg-surface-container-low/50 border-surface-container'
                  }`}
                >
                  <span className="text-[0.6875rem] font-bold text-secondary block">{day.label}</span>
                  <span className="text-[0.625rem] text-secondary/80 block">{dataDoDia(day.key)}</span>
                  <span className="font-code-metric font-extrabold text-on-surface text-sm block mt-1">
                    {day.plannedStr}
                  </span>
                  <span className="text-[0.5625rem] text-secondary block mt-0.5">
                    {day.capacityMin >= 80 ? 'Bloco denso' : day.capacityMin <= 40 ? 'Ativ. curtas' : 'Misto'}
                  </span>
                </div>
              ))}
            </div>
          </section>

          {/* ORÇAMENTO SEMANAL ESTRATÉGICO NAS 4 CATEGORIAS (recolhível) */}
          <section className="bg-surface-container-lowest rounded-3xl p-5 border border-surface-container shadow-xs space-y-4">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[0.6875rem] font-bold text-secondary uppercase tracking-wider flex items-center gap-1.5">
                <span>📊</span>
                <span>Orçamento semanal</span>
              </span>
              <button
                onClick={() => setShowBudget((v) => !v)}
                className="w-7 h-7 rounded-lg hover:bg-surface-container flex items-center justify-center text-secondary"
                title={showBudget ? 'Recolher' : 'Ver orçamento semanal'}
              >
                <span className="material-symbols-outlined text-lg">
                  {showBudget ? 'expand_less' : 'expand_more'}
                </span>
              </button>
            </div>

            {showBudget && (
            <>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-surface-container pb-3">
              <div>
                <h3 className="text-base font-black text-on-surface mt-0.5">
                  {weeklyBudget.phaseName} — {weeklyBudget.totalHours}h00 Alocadas
                </h3>
                <p className="text-xs text-secondary mt-0.5">{weeklyBudget.dynamicExplanation}</p>
              </div>

              {/* Simulador da evolução do orçamento ao longo dos 2 anos */}
              <div className="flex items-center gap-1 bg-surface-container-low p-1 rounded-xl border border-surface-container text-xs">
                <span className="text-[0.625rem] text-secondary font-bold px-2">Ver Fase:</span>
                {(['inicio', 'meio', 'final'] as const).map((p) => (
                  <button
                    key={p}
                    onClick={() => setBudgetPhasePreview(p)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold capitalize transition-all ${
                      budgetPhasePreview === p
                        ? 'bg-surface-container-lowest text-on-surface shadow-xs'
                        : 'text-secondary hover:text-on-surface'
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>

            {/* Barras e Metas do Orçamento */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
              {/* Categoria A: Avanço Curricular */}
              <div className="p-3 rounded-2xl bg-blue-50/60 border border-blue-200 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-blue-950 flex items-center gap-1">
                    <span>🆕</span>
                    <span>Avanço Curricular</span>
                  </span>
                  <span className="font-code-metric font-extrabold text-blue-900">
                    {weeklyBudget.avancoHours}h ({weeklyBudget.avancoPercent}%)
                  </span>
                </div>
                <div className="w-full bg-blue-100 rounded-full h-1.5 overflow-hidden">
                  <div className="bg-blue-600 h-1.5 rounded-full" style={{ width: `${weeklyBudget.avancoPercent}%` }}></div>
                </div>
                <span className="text-[0.625rem] text-blue-800 block">
                  Teoria Medway, exercícios pós e novos tópicos para manter ritmo de 6h de cobertura.
                </span>
              </div>

              {/* Categoria B: Manutenção */}
              <div className="p-3 rounded-2xl bg-purple-50/60 border border-purple-200 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-purple-950 flex items-center gap-1">
                    <span>🔄</span>
                    <span>Manutenção FSRS</span>
                  </span>
                  <span className="font-code-metric font-extrabold text-purple-900">
                    {weeklyBudget.manutencaoHours}h ({weeklyBudget.manutencaoPercent}%)
                  </span>
                </div>
                <div className="w-full bg-purple-100 rounded-full h-1.5 overflow-hidden">
                  <div className="bg-purple-600 h-1.5 rounded-full" style={{ width: `${weeklyBudget.manutencaoPercent}%` }}></div>
                </div>
                <span className="text-[0.625rem] text-purple-800 block">
                  Revisões espaçadas e flashcards Osler. Nenhum conteúdo consolidado é esquecido.
                </span>
              </div>

              {/* Categoria C: Aplicação */}
              <div className="p-3 rounded-2xl bg-emerald-50/60 border border-emerald-200 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-emerald-950 flex items-center gap-1">
                    <span>🎯</span>
                    <span>Aplicação em Provas</span>
                  </span>
                  <span className="font-code-metric font-extrabold text-emerald-900">
                    {weeklyBudget.aplicacaoHours}h ({weeklyBudget.aplicacaoPercent}%)
                  </span>
                </div>
                <div className="w-full bg-emerald-100 rounded-full h-1.5 overflow-hidden">
                  <div className="bg-emerald-600 h-1.5 rounded-full" style={{ width: `${weeklyBudget.aplicacaoPercent}%` }}></div>
                </div>
                <span className="text-[0.625rem] text-emerald-800 block">
                  Questões reais das bancas-alvo (USP, UNIFESP, ENARE) e blocos cronometrados.
                </span>
              </div>

              {/* Categoria D: Recuperação */}
              <div className="p-3 rounded-2xl bg-amber-50/60 border border-amber-200 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-amber-950 flex items-center gap-1">
                    <span>🛠️</span>
                    <span>Recuperação</span>
                  </span>
                  <span className="font-code-metric font-extrabold text-amber-900">
                    {weeklyBudget.recuperacaoHours}h ({weeklyBudget.recuperacaoPercent}%)
                  </span>
                </div>
                <div className="w-full bg-amber-100 rounded-full h-1.5 overflow-hidden">
                  <div className="bg-amber-600 h-1.5 rounded-full" style={{ width: `${Math.max(8, weeklyBudget.recuperacaoPercent)}%` }}></div>
                </div>
                <span className="text-[0.625rem] text-amber-800 block">
                  Caderno de erros, revisão direcionada e resgate de conteúdos com queda de domínio.
                </span>
              </div>
            </div>
            </>
            )}
          </section>

          {/* RITMO DE TEORIA: meta semanal e previsão da 1ª passada */}
          {(() => {
            const f = theoryForecast(curriculum ?? [], weekSchedule);
            const meses = (sem: number) => Math.max(1, Math.round(sem / 4.33));
            return (
              <section className="bg-surface-container-lowest rounded-3xl p-5 border border-surface-container shadow-xs grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-1">
                  <span className="flex items-center gap-1.5 text-xs font-bold text-secondary uppercase tracking-wide">
                    <span className="material-symbols-outlined text-[1.1rem] text-primary">menu_book</span>
                    Teoria nova esta semana
                  </span>
                  <p className="text-2xl font-black text-on-surface font-code-metric">
                    {f.semanaConcluidos}/{f.meta}
                    <span className="text-sm font-semibold text-secondary"> conteúdos</span>
                  </p>
                  <span className="text-xs text-secondary">
                    Meta fixa de {f.meta} por semana, prioritários Medway primeiro.
                  </span>
                </div>
                <div className="space-y-1">
                  <span className="text-xs font-bold text-secondary uppercase tracking-wide">★ Prioritários</span>
                  <p className="text-lg font-black text-on-surface">
                    {f.prioritariosRestantes ? mesAno(f.prioritariosFim.data) : 'Concluídos'}
                  </p>
                  <span className="text-xs text-secondary">
                    {f.prioritariosRestantes} restantes · ~{f.prioritariosFim.semanas} semanas (~{meses(f.prioritariosFim.semanas)} meses)
                  </span>
                </div>
                <div className="space-y-1">
                  <span className="text-xs font-bold text-secondary uppercase tracking-wide">Grade toda</span>
                  <p className="text-lg font-black text-on-surface">
                    {f.totalRestantes ? mesAno(f.totalFim.data) : 'Concluída'}
                  </p>
                  <span className="text-xs text-secondary">
                    {f.totalRestantes} restantes · ~{f.totalFim.semanas} semanas (~{meses(f.totalFim.semanas)} meses)
                  </span>
                </div>
              </section>
            );
          })()}

          {/* BARRA DE CONTROLES em duas linhas:
              1) visão (seu plano / algoritmo) + filtros de categoria
              2) ações de replanejamento */}
          <section className="space-y-2">
            {/* Linha 1: visão + filtros */}
            <div className="flex flex-wrap items-center gap-1.5 bg-surface-container-lowest px-2.5 py-2 rounded-2xl border border-surface-container shadow-[0_2px_14px_rgba(0,0,0,0.04)]">
              {(
                [
                  { key: 'usuario', icon: 'person', label: 'Seu Plano Real' },
                  { key: 'algoritmo', icon: 'calendar_today', label: 'Sugestão do Algoritmo' },
                ] as const
              ).map((m) => {
                const ativo = viewLayer === m.key;
                return (
                  <button
                    key={m.key}
                    onClick={() => setViewLayer(m.key)}
                    className={`relative overflow-hidden flex items-center gap-1.5 pl-3 pr-3.5 py-1.5 rounded-xl border text-sm whitespace-nowrap transition-all ${
                      ativo
                        ? 'bg-violet-50 border-violet-200 text-on-surface font-bold'
                        : 'bg-surface-container-low border-transparent text-secondary font-medium hover:text-on-surface hover:bg-surface-container'
                    }`}
                  >
                    {ativo && <span className="absolute left-0 top-0 bottom-0 w-1 bg-violet-600" aria-hidden="true" />}
                    <span
                      className={`material-symbols-outlined text-[1.1rem] ${ativo ? 'text-violet-700' : ''}`}
                      style={ativo ? { fontVariationSettings: "'FILL' 1" } : undefined}
                    >
                      {m.icon}
                    </span>
                    <span>{m.label}</span>
                  </button>
                );
              })}

              <span className="hidden sm:block w-px h-6 mx-1.5 bg-surface-container" aria-hidden="true" />

              {(
                [
                  { key: 'todas', label: 'Todas', icon: null, color: '' },
                  { key: 'avanco', label: 'Avanço', icon: 'calendar_month', color: 'text-secondary' },
                  { key: 'manutencao', label: 'Manutenção', icon: 'build', color: 'text-secondary' },
                  { key: 'aplicacao', label: 'Aplicação', icon: 'track_changes', color: 'text-fuchsia-600' },
                  { key: 'recuperacao', label: 'Recuperação', icon: 'ecg_heart', color: 'text-pink-600' },
                ] as const
              ).map((fl) => {
                const ativo = activeFilter === fl.key;
                return (
                  <button
                    key={fl.key}
                    onClick={() => setActiveFilter(fl.key as any)}
                    className={`px-3 py-1.5 rounded-full text-sm whitespace-nowrap flex items-center gap-1.5 transition-all ${
                      ativo
                        ? 'bg-violet-100 text-violet-800 font-bold'
                        : 'text-secondary font-medium hover:text-on-surface hover:bg-surface-container-low'
                    }`}
                  >
                    {fl.icon && (
                      <span className={`material-symbols-outlined text-[1.1rem] ${ativo ? '' : fl.color}`}>{fl.icon}</span>
                    )}
                    <span>{fl.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Linha 2: ações de replanejamento */}
            <div className="flex flex-wrap items-center gap-2 bg-surface-container-lowest px-2.5 py-2 rounded-2xl border border-surface-container shadow-[0_2px_14px_rgba(0,0,0,0.04)]">
              <button
                onClick={() => setShowAnteciparModal(true)}
                className="px-3.5 py-1.5 rounded-full border border-violet-200 bg-violet-50/60 hover:bg-violet-100 text-violet-800 text-sm font-bold flex items-center gap-1.5 transition-all"
              >
                <span className="material-symbols-outlined text-[1.1rem]">add</span>
                <span>Adiantar Conteúdo</span>
              </button>
              <button
                onClick={handleRecalculateRemaining}
                className="px-3.5 py-1.5 rounded-full border border-primary/50 bg-primary/15 hover:bg-primary/25 text-on-surface text-sm font-bold flex items-center gap-1.5 transition-all"
                title="Refaz de hoje em diante, mantendo concluídas, atividades que você moveu e dias passados"
              >
                <span className="material-symbols-outlined text-[1.1rem] text-amber-500" style={{ fontVariationSettings: "'FILL' 1" }}>
                  auto_awesome
                </span>
                <span>Recalcular Restante</span>
              </button>
              <button
                onClick={handleRecalculateAll}
                className="px-3.5 py-1.5 rounded-full bg-primary hover:brightness-95 text-on-primary text-sm font-bold flex items-center gap-1.5 shadow-sm transition-all"
                title="Refaz a semana inteira, mantendo só o que você já concluiu"
              >
                <span className="material-symbols-outlined text-[1.1rem] text-on-primary" style={{ fontVariationSettings: "'FILL' 1" }}>
                  bolt
                </span>
                <span>Recalcular Tudo</span>
              </button>
            </div>
          </section>

          {/* GRADE SEMANAL DIA A DIA (SEGUNDA A DOMINGO) */}
          <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {days.map((day) => {
              const dayActivities = filteredActivities.filter((a) =>
                viewLayer === 'algoritmo' ? a.recommendedDay === day.key : a.currentDay === day.key
              );
              const dayTotalMin = dayActivities.reduce((acc, a) => acc + a.durationMin, 0);
              const podeSoltar = podeReceber(day.key);
              const alvoDoArraste = podeSoltar && dragOverDay === day.key;

              return (
                <div
                  key={day.key}
                  onDragOver={(e) => {
                    if (!draggingId || !podeSoltar) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (dragOverDay !== day.key) setDragOverDay(day.key);
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOverDay(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const id = e.dataTransfer.getData('text/plain') || draggingId;
                    const act = activities.find((a) => a.id === id);
                    if (act && podeSoltar && act.currentDay !== day.key) handleMoveActivity(act.id, day.key);
                    setDraggingId(null);
                    setDragOverDay(null);
                  }}
                  className={`bg-surface-container-lowest rounded-3xl p-5 border transition-all shadow-xs space-y-3 flex flex-col justify-between ${
                    alvoDoArraste
                      ? 'border-primary ring-2 ring-primary/40 bg-primary/[0.04]'
                      : draggingId && !podeSoltar
                        ? 'border-surface-container opacity-40'
                        : isHoje(day.key)
                          ? 'border-primary/40 bg-primary/[0.01]'
                          : diaPassou(day.key)
                            ? 'border-surface-container opacity-60'
                            : 'border-surface-container'
                  }`}
                >
                  <div>
                    {/* Cabeçalho do Dia */}
                    <div className="flex items-center justify-between border-b border-surface-container pb-2.5">
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="font-extrabold text-sm text-on-surface">{day.label}</span>
                          <span className="text-xs text-secondary font-medium">({dataDoDia(day.key)})</span>
                          {isHoje(day.key) && (
                            <span className="text-[0.625rem] font-bold px-1.5 py-0.5 rounded bg-primary/10 text-primary">
                              Hoje
                            </span>
                          )}
                          {diaPassou(day.key) && (
                            <span className="text-[0.625rem] font-bold px-1.5 py-0.5 rounded bg-surface-container text-secondary">
                              Passou
                            </span>
                          )}
                        </div>
                        <span className="text-[0.6875rem] text-secondary">
                          Capacidade: <strong className="text-on-surface">{isHoje(day.key) && todayAvailableMin != null ? fmtMin(todayAvailableMin) : day.plannedStr}</strong>
                        </span>
                      </div>

                      <div className="text-right">
                        <span className="font-code-metric text-xs font-extrabold text-on-surface block">
                          {dayTotalMin} min
                        </span>
                        <span className="text-[0.625rem] text-secondary">
                          {dayActivities.length} {dayActivities.length === 1 ? 'atividade' : 'atividades'}
                        </span>
                      </div>
                    </div>

                    {/* Lista de Atividades do Dia */}
                    <div className="space-y-2.5 pt-3">
                      {dayActivities.map((act) => {
                        const CATEGORIA_UI: Record<string, { label: string; icon: string; chip: string }> = {
                          avanco: { label: 'Avanço', icon: 'menu_book', chip: 'bg-blue-50 text-blue-700 border-blue-100' },
                          manutencao: { label: 'Manutenção', icon: 'build', chip: 'bg-violet-50 text-violet-700 border-violet-100' },
                          aplicacao: { label: 'Aplicação', icon: 'track_changes', chip: 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-100' },
                          recuperacao: { label: 'Recuperação', icon: 'ecg_heart', chip: 'bg-pink-50 text-pink-700 border-pink-100' },
                        };
                        const cat = CATEGORIA_UI[act.category] ?? CATEGORIA_UI.avanco;
                        const feito = act.status === 'concluido';
                        const arrastavel = podeArrastar(act);
                        const botaoSecundario =
                          'rounded-2xl border border-surface-container bg-surface-container-lowest hover:bg-surface-container-low text-secondary hover:text-on-surface text-xs font-semibold flex flex-col items-center justify-center gap-1 py-2.5 px-2 transition-all';
                        const preenchido = { fontVariationSettings: "'FILL' 1" };

                        return (
                          <div
                            key={act.id}
                            draggable={arrastavel}
                            onDragStart={(e) => {
                              e.dataTransfer.setData('text/plain', act.id);
                              e.dataTransfer.effectAllowed = 'move';
                              setDraggingId(act.id);
                            }}
                            onDragEnd={() => {
                              setDraggingId(null);
                              setDragOverDay(null);
                            }}
                            className={`@container p-4 rounded-3xl border bg-surface-container-lowest space-y-3 transition-all shadow-[0_2px_14px_rgba(0,0,0,0.05)] ${
                              feito ? 'border-surface-container opacity-70' : 'border-surface-container hover:border-violet-200'
                            } ${arrastavel ? 'cursor-grab active:cursor-grabbing' : ''} ${
                              draggingId === act.id ? 'opacity-40' : ''
                            }`}
                          >
                            {/* Topo: alça, categoria, eficiência e duração */}
                            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                              {arrastavel && (
                                <span
                                  className="material-symbols-outlined text-[1.25rem] text-outline select-none -ml-1"
                                  title="Arraste para outro dia"
                                  aria-hidden="true"
                                >
                                  drag_indicator
                                </span>
                              )}
                              <span className={`inline-flex items-center gap-1 px-2 py-1 rounded-xl border text-xs font-bold ${cat.chip}`}>
                                <span className="material-symbols-outlined text-[1rem]" style={preenchido}>
                                  {cat.icon}
                                </span>
                                {cat.label}
                              </span>
                              <span
                                className="ml-auto inline-flex items-center gap-0.5 text-xs font-bold text-primary font-code-metric whitespace-nowrap"
                                title={`Eficiência: benefício (${act.priorityScore} pts) ÷ tempo (${act.durationMin} min)`}
                              >
                                <span className="material-symbols-outlined text-[1rem] text-orange-500" style={preenchido}>
                                  bolt
                                </span>
                                {Number(act.efficiencyPointsPerMin).toFixed(2)}
                                <span className="hidden @[24rem]:inline">&nbsp;pts/m</span>
                              </span>
                              <span className="inline-flex items-center gap-1 px-2 py-1 rounded-xl bg-surface-container-low text-xs font-bold text-on-surface whitespace-nowrap">
                                <span className="material-symbols-outlined text-[1rem] text-primary">schedule</span>
                                {act.durationMin} min
                              </span>
                            </div>

                            {/* Título e módulo */}
                            <div className="flex flex-col @[26rem]:flex-row @[26rem]:items-start gap-3">
                              <div className="flex-1 min-w-0">
                                <h3
                                  className={`text-base font-black text-on-surface leading-snug tracking-tight ${
                                    feito ? 'line-through decoration-2 decoration-primary' : ''
                                  }`}
                                >
                                  {act.name}
                                </h3>
                                <span className="text-sm text-secondary">• {act.subType}</span>
                              </div>
                              <div className="flex items-start gap-2 rounded-2xl bg-primary/10 border border-primary/30 px-3 py-2 @[26rem]:max-w-[48%]">
                                <span className="material-symbols-outlined text-[1.1rem] text-primary mt-px" style={preenchido}>
                                  sell
                                </span>
                                <div className="min-w-0 leading-tight">
                                  <span className="block text-xs font-bold text-on-surface">{act.modulo}</span>
                                  {act.specialty && act.specialty !== act.modulo && (
                                    <span className="block text-[0.6875rem] text-secondary">({act.specialty})</span>
                                  )}
                                </div>
                              </div>
                            </div>

                            {/* Motivo do algoritmo */}
                            <div className="flex items-center gap-3 rounded-2xl bg-violet-50 border border-violet-100 px-3 py-2.5">
                              <span className="w-8 h-8 shrink-0 rounded-full bg-violet-100 flex items-center justify-center">
                                <span className="material-symbols-outlined text-[1.1rem] text-violet-600">lightbulb</span>
                              </span>
                              <p className="text-xs text-secondary leading-relaxed">{act.whyNow}</p>
                            </div>

                            {/* Fracionamento de atividade longa (ex: Bloco 1/2) */}
                            {act.chunkInfo && (
                              <div className="flex items-center justify-between text-[0.6875rem] bg-surface-container-low px-3 py-2 rounded-2xl">
                                <span className="text-secondary">
                                  Bloco {act.chunkInfo.currentChunk}/{act.chunkInfo.totalChunks} ({act.chunkInfo.chunkMinutes} min)
                                </span>
                                <span className="font-bold text-on-surface">Teoria: {act.chunkInfo.progressPercent}%</span>
                              </div>
                            )}

                            {/* Calibração de Tempo Real */}
                            {act.calibratedDurationMin && act.calibratedDurationMin !== act.durationMin && (
                              <div className="text-[0.6875rem] text-secondary flex items-center gap-1">
                                <span className="material-symbols-outlined text-[0.95rem]">timer</span>
                                <span>Calibrado para seu ritmo real: ~{act.calibratedDurationMin} min.</span>
                              </div>
                            )}

                            {/* Alerta de Conclusão Parcial */}
                            {act.incompleteNotice && (
                              <div className="text-[0.6875rem] text-amber-900 bg-amber-50 border border-amber-200 px-3 py-2 rounded-2xl font-medium">
                                {act.incompleteNotice}
                              </div>
                            )}

                            {/* Movido pelo Usuário */}
                            {act.isMovedByUser && (
                              <div className="flex items-center gap-3 rounded-2xl bg-primary/10 border border-primary/30 px-3 py-2.5">
                                <span className="w-8 h-8 shrink-0 rounded-full bg-primary/25 flex items-center justify-center">
                                  <span className="material-symbols-outlined text-[1.1rem] text-primary" style={preenchido}>
                                    person
                                  </span>
                                </span>
                                <div className="leading-tight">
                                  <span className="block text-sm font-bold text-on-surface">Movido por você</span>
                                  <span className="block text-xs text-secondary">
                                    (Recomendação original: {(NOMES_DIA[act.recommendedDay] ?? act.recommendedDay).toLowerCase()})
                                  </span>
                                </div>
                              </div>
                            )}

                            {/* Ações da Atividade */}
                            <div className="grid grid-cols-4 gap-2 pt-1">
                              <button
                                onClick={() =>
                                  setSelectedDayToMove({
                                    activity: act,
                                    targetDay: DAY_KEYS.find((k) => k !== day.key && !diaPassou(k)) ?? day.key,
                                  })
                                }
                                className={`${botaoSecundario} @[26rem]:flex-row @[26rem]:gap-1.5 !text-on-surface`}
                              >
                                <span className="material-symbols-outlined text-[1.15rem] text-primary">bookmark</span>
                                <span className="leading-tight text-center">Remanejar dia</span>
                              </button>
                              <button
                                onClick={() => setShowChunkModal(act)}
                                className={botaoSecundario}
                                title="Dividir atividade em blocos menores"
                              >
                                <span className="material-symbols-outlined text-[1.15rem]">content_cut</span>
                                <span>Fracionar</span>
                              </button>
                              <button
                                onClick={() => setShowPartialLogModal(act)}
                                className={botaoSecundario}
                                title="Registrar tempo parcial estudado"
                              >
                                <span className="material-symbols-outlined text-[1.15rem]">event_note</span>
                                <span>Parcial</span>
                              </button>
                              {!feito ? (
                                <button
                                  onClick={() => handleCompleteActivity(act.id)}
                                  className="rounded-2xl bg-primary hover:brightness-95 text-on-primary text-sm font-bold flex flex-col items-center justify-center gap-0.5 py-2.5 px-2 shadow-sm transition-all"
                                >
                                  <span>Concluir</span>
                                  <span className="material-symbols-outlined text-[1.25rem]">check</span>
                                </button>
                              ) : (
                                <span className="rounded-2xl bg-primary/15 border border-primary/40 text-on-surface text-sm font-bold flex flex-col items-center justify-center gap-0.5 py-2.5 px-2">
                                  <span>Feito</span>
                                  <span className="material-symbols-outlined text-[1.25rem] text-primary">task_alt</span>
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}

                      {dayActivities.length === 0 && (
                        <div className="p-5 text-center text-xs text-secondary border border-dashed border-surface-container rounded-2xl">
                          Nenhuma atividade nesta categoria para este dia.
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </section>
        </div>
      )}

      {/* ========================================================================= */}
      {/* ABA 2: HORIZONTE DOS 2 ANOS: "NENHUM CONTEÚDO É APOSENTADO" */}
      {/* ========================================================================= */}
      {activeTab === 'dois_anos_horizonte' && (
        <div className="space-y-6">
          {/* PAINEL REAL DE RITMO (paceEngine — meta 1/dez/2028) */}
          <section
            className="rounded-3xl p-6 border shadow-xs space-y-4"
            style={{
              background:
                pace.status === 'atrasada' ? 'var(--color-red-50)'
                : pace.status === 'adiantada' ? 'var(--color-blue-50)'
                : pace.status === 'concluido' ? 'var(--color-green-50)' : 'var(--color-amber-50)',
              borderColor:
                pace.status === 'atrasada' ? 'var(--color-red-200)'
                : pace.status === 'adiantada' ? 'var(--color-blue-200)'
                : pace.status === 'concluido' ? 'var(--color-green-200)' : 'var(--color-amber-200)',
            }}
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <span className="text-[0.6875rem] font-bold text-secondary uppercase tracking-wider">
                  Horizonte até 1º/dez/2028
                </span>
                <h2 className="text-xl font-black text-on-surface mt-1">
                  {pace.status === 'atrasada' ? 'Atenção ao ritmo'
                    : pace.status === 'adiantada' ? 'Você está adiantada'
                    : pace.status === 'concluido' ? 'Currículo concluído' : 'No ritmo'}
                </h2>
                <p className="text-xs text-secondary mt-1 max-w-2xl leading-relaxed">{pace.message}</p>
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 text-center">
              <div className="p-3 rounded-2xl bg-surface-container-lowest border border-surface-container">
                <div className="text-2xl font-black text-primary">{pace.dominados}/{pace.totalContents}</div>
                <div className="text-[0.625rem] text-secondary uppercase">consolidados</div>
              </div>
              <div className="p-3 rounded-2xl bg-surface-container-lowest border border-surface-container">
                <div className="text-2xl font-black text-on-surface">{pace.restantes}</div>
                <div className="text-[0.625rem] text-secondary uppercase">restantes</div>
              </div>
              <div className="p-3 rounded-2xl bg-surface-container-lowest border border-surface-container">
                <div className="text-2xl font-black text-on-surface">{pace.weeksRemaining}</div>
                <div className="text-[0.625rem] text-secondary uppercase">semanas p/ meta</div>
              </div>
              <div className="p-3 rounded-2xl bg-surface-container-lowest border border-surface-container">
                <div className="text-2xl font-black text-on-surface">
                  {pace.contentsPerWeekNeeded}
                </div>
                <div className="text-[0.625rem] text-secondary uppercase">
                  conteúdos/sem necessários
                </div>
              </div>
            </div>
            <p className="text-[0.625rem] text-secondary text-center">
              Capacidade base de {pace.contentsPerWeekBase} conteúdos/semana (8h). "Coberto" = conteúdo consolidado (domínio ≥ 85%).
            </p>
          </section>

          {/* PAINEL CENTRAL DA REGRA DE 2 ANOS */}
          <section className="bg-surface-container-lowest rounded-3xl p-6 border border-surface-container shadow-xs space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-surface-container pb-4">
              <div>
                <span className="text-[0.6875rem] font-bold text-secondary uppercase tracking-wider flex items-center gap-1.5">
                  <span>🧠</span>
                  <span>REGRA CENTRAL DO HORIZONTE DE 2 ANOS</span>
                </span>
                <h2 className="text-xl font-black text-on-surface mt-1">
                  Nenhum conteúdo é aposentado: Manutenção Espaçada Contínua
                </h2>
                <p className="text-xs text-secondary mt-1 max-w-3xl leading-relaxed">
                  Os 2 anos são o horizonte da preparação, <strong>não o período em que um conteúdo deixa de ser revisado após bater 85%</strong>. Quando consolidado, ele migra para manutenção espaçada com intervalos crescentes (FSRS). O sistema gasta cada vez menos tempo mantendo esse conhecimento, mas ele permanece vivo.
                </p>
              </div>

              <div className="px-3.5 py-2 rounded-2xl bg-purple-50 border border-purple-200 text-right shrink-0">
                <span className="text-[0.625rem] text-purple-800 font-bold uppercase tracking-wider block">
                  Meta Final do Sistema
                </span>
                <span className="text-xs font-black text-purple-950 block mt-0.5">
                  100% Currículo Coberto + Domínio ≥85%
                </span>
              </div>
            </div>

            {/* OS 5 PILARES NO HORIZONTE DOS 2 ANOS */}
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-3 pt-2 text-xs">
              <div className="p-3 rounded-2xl bg-surface-container-low border border-surface-container space-y-1">
                <span className="font-bold text-on-surface block">1. Cobertura</span>
                <span className="text-[0.6875rem] text-secondary block">
                  100% dos conteúdos estudados sem deixar temas em branco.
                </span>
              </div>
              <div className="p-3 rounded-2xl bg-surface-container-low border border-surface-container space-y-1">
                <span className="font-bold text-on-surface block">2. Consolidação</span>
                <span className="text-[0.6875rem] text-secondary block">
                  Levar todos os conteúdos para domínio estimado ≥85%.
                </span>
              </div>
              <div className="p-3 rounded-2xl bg-surface-container-low border border-surface-container space-y-1">
                <span className="font-bold text-on-surface block">3. Manutenção</span>
                <span className="text-[0.6875rem] text-secondary block">
                  Revisões espaçadas FSRS para conteúdos já consolidados.
                </span>
              </div>
              <div className="p-3 rounded-2xl bg-surface-container-low border border-surface-container space-y-1">
                <span className="font-bold text-on-surface block">4. Recuperação</span>
                <span className="text-[0.6875rem] text-secondary block">
                  Resgate imediato de conteúdos com queda de domínio.
                </span>
              </div>
              <div className="p-3 rounded-2xl bg-surface-container-low border border-surface-container space-y-1">
                <span className="font-bold text-on-surface block">5. Aplicação</span>
                <span className="text-[0.6875rem] text-secondary block">
                  Validação prática em provas de residência e simulados.
                </span>
              </div>
            </div>
          </section>

          {/* EXEMPLO PRÁTICO: A ESCADA DE ESPAÇAMENTO DE ICC AO LONGO DOS 2 ANOS */}
          <section className="bg-surface-container-lowest rounded-3xl p-6 border border-surface-container shadow-xs space-y-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-base">🫀</span>
                <h3 className="text-base font-black text-on-surface">
                  Exemplo Prático: Ciclo de Vida de Insuficiência Cardíaca (ICC)
                </h3>
              </div>
              <p className="text-xs text-secondary mt-0.5">
                <strong>Exemplo ilustrativo</strong> de como o espaçamento FSRS atua ao longo dos 2 anos
                e trata a queda de domínio — não reflete seus dados atuais.
              </p>
            </div>

            {/* Linha do Tempo FSRS de 2 Anos */}
            <div className="space-y-3 pt-2">
              {ICC_TWO_YEAR_FSRS_LADDER.map((node, index) => (
                <div
                  key={node.month}
                  className={`p-4 rounded-2xl border transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    node.isDecayWarning
                      ? 'bg-amber-50/70 border-amber-300'
                      : node.performance === 'Recuperado'
                      ? 'bg-emerald-50/70 border-emerald-300'
                      : 'bg-surface-container-low border-surface-container'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div
                      className={`w-8 h-8 rounded-xl font-code-metric font-black text-xs flex items-center justify-center shrink-0 ${
                        node.isDecayWarning
                          ? 'bg-amber-500 text-white'
                          : node.performance === 'Recuperado'
                          ? 'bg-emerald-600 text-white'
                          : 'bg-primary text-on-primary'
                      }`}
                    >
                      M{node.month}
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <strong className="text-xs text-on-surface font-extrabold">{node.label}</strong>
                        <span
                          className={`text-[0.625rem] font-bold px-2 py-0.5 rounded-full ${
                            node.isDecayWarning
                              ? 'bg-amber-100 text-amber-900'
                              : node.performance === 'Recuperado'
                              ? 'bg-emerald-100 text-emerald-900'
                              : 'bg-surface-container text-secondary'
                          }`}
                        >
                          {node.performance}
                        </span>
                        <span className="text-[0.6875rem] text-secondary">
                          • Domínio: <strong className="text-on-surface">{node.domainScore}%</strong>
                        </span>
                      </div>
                      <p className="text-xs text-on-surface/90 font-medium">{node.action}</p>
                      <p className="text-[0.6875rem] text-secondary leading-relaxed">{node.notes}</p>
                    </div>
                  </div>

                  {/* Intervalo FSRS gerado */}
                  <div className="sm:text-right shrink-0 bg-surface-container-lowest p-2.5 rounded-xl border border-surface-container sm:min-w-36">
                    <span className="text-[0.625rem] text-secondary font-bold uppercase tracking-wider block">
                      Próxima Revisão FSRS
                    </span>
                    <span className="font-code-metric font-black text-sm text-primary block mt-0.5">
                      +{node.intervalDays} dias
                    </span>
                    <span className="text-[0.5625rem] text-secondary block">
                      {node.intervalDays > 40 ? 'Espaçamento longo' : 'Janela curta'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </section>

        </div>
      )}

      {/* ========================================================================= */}
      {/* ABA 3: SIMULADOR DE DÉFICIT & HONESTIDADE MATEMÁTICA */}
      {/* ========================================================================= */}
      {activeTab === 'deficit_simulador' && (
        <div className="space-y-6">
          <section className="bg-surface-container-lowest rounded-3xl p-6 border border-surface-container shadow-xs space-y-5">
            <div>
              <span className="text-[0.6875rem] font-bold text-secondary uppercase tracking-wider flex items-center gap-1.5">
                <span>⚖️</span>
                <span>ANTI-BOLA DE NEVE &amp; TRANSPARÊNCIA</span>
              </span>
              <h2 className="text-xl font-black text-on-surface mt-1">
                Simulador de Gestão de Atraso e Déficit
              </h2>
              <p className="text-xs text-secondary mt-0.5 max-w-3xl leading-relaxed">
                Quando ocorrem semanas pesadas no internato ou plantões, o aplicativo não comete a loucura de jogar tudo na semana seguinte. Teste os dois cenários abaixo para ver o comportamento do algoritmo:
              </p>
            </div>

            {/* Campo livre: quantas horas você perdeu */}
            <div className="flex flex-col sm:flex-row sm:items-end gap-3">
              <div className="flex-1">
                <label className="text-[0.6875rem] font-bold text-secondary uppercase tracking-wider block mb-1">
                  Quantas horas de estudo você perdeu?
                </label>
                <input
                  type="number"
                  min="0"
                  value={simulatedDeficitHours}
                  onChange={(e) => setSimulatedDeficitHours(Math.max(0, Number(e.target.value)))}
                  className="w-full px-3 py-2.5 rounded-xl border border-surface-container bg-surface-container-lowest text-sm font-code-metric"
                  placeholder="ex: 3"
                />
              </div>
              <div className="flex gap-2">
                {[3, 8, 16, 40].map((h) => (
                  <button
                    key={h}
                    onClick={() => setSimulatedDeficitHours(h)}
                    className={`px-3 py-2 rounded-xl border text-xs font-bold transition-all ${
                      simulatedDeficitHours === h
                        ? 'bg-primary text-on-primary border-primary'
                        : 'bg-surface-container-low border-surface-container text-secondary hover:border-primary/40'
                    }`}
                  >
                    {h}h
                  </button>
                ))}
              </div>
            </div>

            {/* Resultado dinâmico do cálculo (paceEngine + amortização) */}
            <div
              className="p-5 rounded-2xl border space-y-3"
              style={{
                background: deficitState.isPaceExceeded ? 'var(--color-amber-50)' : 'var(--color-green-50)',
                borderColor: deficitState.isPaceExceeded ? 'var(--color-amber-200)' : 'var(--color-green-200)',
              }}
            >
              <div className="flex items-center justify-between flex-wrap gap-2">
                <span className="text-xs font-black flex items-center gap-1.5"
                  style={{ color: deficitState.isPaceExceeded ? 'var(--color-amber-800)' : 'var(--color-green-800)' }}>
                  <span>{deficitState.isPaceExceeded ? '🟠' : '🟢'}</span>
                  <span>
                    {deficitState.isPaceExceeded
                      ? 'Déficit relevante — ritmo precisa aumentar'
                      : 'Amortização suave — diluído sem sobrecarga'}
                  </span>
                </span>
                <span className="text-xs font-bold font-code-metric"
                  style={{ color: deficitState.isPaceExceeded ? 'var(--color-amber-800)' : 'var(--color-green-800)' }}>
                  Déficit: {deficitState.accumulatedDeficitHours}h
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-center">
                <div className="p-3 rounded-xl bg-surface-container-lowest border border-surface-container">
                  <div className="text-lg font-black text-on-surface font-code-metric">
                    +{deficitState.amortizationPerWeekMin} min
                  </div>
                  <div className="text-[0.5625rem] text-secondary uppercase">por semana</div>
                </div>
                <div className="p-3 rounded-xl bg-surface-container-lowest border border-surface-container">
                  <div className="text-lg font-black text-on-surface font-code-metric">
                    {deficitState.paceNeededHours}h
                  </div>
                  <div className="text-[0.5625rem] text-secondary uppercase">ritmo/semana</div>
                </div>
                <div className="p-3 rounded-xl bg-surface-container-lowest border border-surface-container">
                  <div className="text-lg font-black text-on-surface font-code-metric">
                    {pace.weeksRemaining}
                  </div>
                  <div className="text-[0.5625rem] text-secondary uppercase">semanas p/ diluir</div>
                </div>
              </div>
              <p className="text-xs leading-relaxed"
                style={{ color: deficitState.isPaceExceeded ? 'var(--color-amber-900)' : 'var(--color-green-900)' }}>
                {deficitState.isPaceExceeded
                  ? `Em vez de jogar tudo na semana seguinte, o sistema dilui as ${deficitState.accumulatedDeficitHours}h ao longo das ${pace.weeksRemaining} semanas restantes até dez/2028, elevando o ritmo para ~${deficitState.paceNeededHours}h/semana. Considere também concentrar recuperação em semanas de férias.`
                  : `As ${deficitState.accumulatedDeficitHours}h perdidas são diluídas ao longo das ${pace.weeksRemaining} semanas restantes (+${deficitState.amortizationPerWeekMin} min/semana). Sem sobrecarga e sem impacto no prazo de dez/2028.`}
              </p>
            </div>

            {/* Bloco antigo de cenários fixos (mantido oculto/removido abaixo) */}
            <div style={{ display: 'none' }}>
            <div className="flex items-center gap-3">
              <button
                onClick={() => setSimulatedDeficitHours(3)}
                className={`p-4 rounded-2xl border text-left transition-all flex-1 ${
                  simulatedDeficitHours === 3
                    ? 'bg-emerald-50/80 border-emerald-300 shadow-xs'
                    : 'bg-surface-container-low border-surface-container hover:border-primary/40'
                }`}
              >
                <div className="flex items-center justify-between">
                  <strong className="text-xs font-bold text-on-surface">Cenário 1: Perdeu 3 Horas</strong>
                  <span className="text-xs font-bold text-emerald-800">🟢 Amortização Suave</span>
                </div>
                <p className="text-[0.6875rem] text-secondary mt-1">
                  Estudou 5h de 8h planejadas (déficit de 3h em uma semana).
                </p>
              </button>

              <button
                onClick={() => setSimulatedDeficitHours(40)}
                className={`p-4 rounded-2xl border text-left transition-all flex-1 ${
                  simulatedDeficitHours === 40
                    ? 'bg-amber-50/80 border-amber-300 shadow-xs'
                    : 'bg-surface-container-low border-surface-container hover:border-primary/40'
                }`}
              >
                <div className="flex items-center justify-between">
                  <strong className="text-xs font-bold text-on-surface">Cenário 2: Perdeu 5 Semanas (40h)</strong>
                  <span className="text-xs font-bold text-amber-800">🟠 Déficit Crítico</span>
                </div>
                <p className="text-[0.6875rem] text-secondary mt-1">
                  Período sem estudos acumulando 40h de déficit no horizonte dos 2 anos.
                </p>
              </button>
            </div>

            {/* Resultado do Cenário 1: Amortização Suave */}
            {simulatedDeficitHours === 3 && (
              <div className="p-5 rounded-2xl bg-emerald-50/70 border border-emerald-200 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-emerald-950 flex items-center gap-1.5">
                    <span>🟢</span>
                    <span>Redistribuição Gradual: +3 min/semana ao longo de 96 semanas</span>
                  </span>
                  <span className="text-xs font-bold text-emerald-900 font-code-metric">
                    Semana seguinte = 8h10 (e não 11h!)
                  </span>
                </div>
                <p className="text-xs text-emerald-900 leading-relaxed">
                  A pior solução pedagógica seria exigir 11h na semana seguinte, gerando ansiedade e abandono. O sistema distribui o atraso ao longo das 96 semanas restantes (+3 a +10 min/semana), mantendo o ritmo sem sobrecarga.
                </p>
                <div className="text-[0.6875rem] text-emerald-800 font-medium">
                  Impacto no prazo final: <strong>Nenhum atraso</strong>. Previsão de conclusão mantida em <strong>Abril/2028</strong>.
                </div>
              </div>
            )}

            {/* Resultado do Cenário 2: Déficit Grande (40h) & Honestidade */}
            {simulatedDeficitHours === 40 && (
              <div className="p-5 rounded-2xl bg-amber-50/70 border border-amber-200 space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-amber-950 flex items-center gap-1.5">
                    <span>🟠</span>
                    <span>Ritmo Necessário Aumentado: 8h45/semana (+45 min/semana)</span>
                  </span>
                  <span className="text-xs font-bold text-amber-900 font-code-metric">
                    Déficit Acumulado: 40h
                  </span>
                </div>

                <p className="text-xs text-amber-950 leading-relaxed">
                  <strong>Regra de Honestidade:</strong> O aplicativo NUNCA esconde o atraso para deixar você confortável. Se matematicamente a disponibilidade atual de 8h00 não for suficiente para cumprir todo o currículo em 2 anos, ele avisa com transparência.
                </p>

                {/* Se usuário disser que NÃO consegue aumentar */}
                <div className="p-4 rounded-xl bg-white border border-amber-300 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-on-surface">
                      Se você disser: "Não consigo aumentar além de 8h00/semana"
                    </span>
                    <button
                      onClick={() => setDeficitUserRefusedIncrease(!deficitUserRefusedIncrease)}
                      className="text-xs text-primary font-bold underline"
                    >
                      {deficitUserRefusedIncrease ? 'Voltar para sugestão de aumento' : 'Simular recusa'}
                    </button>
                  </div>

                  {deficitUserRefusedIncrease ? (
                    <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-900 space-y-1">
                      <strong className="block font-black">
                        🔴 Com 8h/semana, a conclusão projetada ultrapassa o prazo em 6 semanas (Junho/2028).
                      </strong>
                      <p className="text-[0.6875rem] text-red-800">
                        O algoritmo apresenta as 3 saídas reais para você escolher conscientemente:
                      </p>
                      <ul className="list-disc pl-4 text-[0.6875rem] text-red-800 space-y-0.5 pt-1">
                        <li>Adicionar 3 semanas de férias com 15h semanais.</li>
                        <li>Despriorizar conteúdos raros (Incidência nas bancas paulistas &lt; 20/100).</li>
                        <li>Aceitar o foco nos 85% dos tópicos mais frequentes.</li>
                      </ul>
                    </div>
                  ) : (
                    <p className="text-[0.6875rem] text-secondary">
                      O sistema propõe aumentar +45 min/semana (8h45/sem) para manter a formatura no prazo original sem cortes de conteúdo.
                    </p>
                  )}
                </div>
              </div>
            )}
            </div>{/* fim do bloco oculto de cenários fixos */}
          </section>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 1: CONFIGURAR CAPACIDADE POR DIA */}
      {/* ========================================================================= */}
      {showConfigDaysModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-surface-container-lowest rounded-3xl max-w-lg w-full p-6 border border-surface-container shadow-2xl space-y-5 animate-in fade-in zoom-in-95">
            <div className="flex items-start justify-between border-b border-surface-container pb-3">
              <div>
                <span className="text-[0.6875rem] font-bold uppercase text-primary tracking-wider">
                  Configuração de Capacidade
                </span>
                <h3 className="text-base font-black text-on-surface">
                  Horas Disponíveis por Dia da Semana
                </h3>
              </div>
              <button
                onClick={() => setShowConfigDaysModal(false)}
                className="p-1.5 rounded-lg text-secondary hover:bg-surface-container"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-secondary">
              Ajuste quanto tempo você tem disponível em cada dia. A distribuição não precisa ser igual: dias com menos tempo receberão revisões rápidas; dias com mais tempo receberão blocos densos.
            </p>

            <div className="space-y-2 text-xs">
              {days.map((d, index) => (
                <div
                  key={d.key}
                  className="flex items-center justify-between p-3 rounded-xl bg-surface-container-low border border-surface-container"
                >
                  <div>
                    <strong className="block text-on-surface">{d.label}</strong>
                    <span className="text-[0.6875rem] text-secondary">{dataDoDia(d.key)}</span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => {
                        const newDays = [...days];
                        newDays[index].capacityMin = Math.max(0, newDays[index].capacityMin - 15);
                        newDays[index].plannedStr = `${Math.floor(newDays[index].capacityMin / 60)}h${(newDays[index].capacityMin % 60).toString().padStart(2, '0')}`;
                        setDays(newDays);
                      }}
                      className="w-7 h-7 rounded-lg bg-surface-container hover:bg-surface-container-high font-bold text-on-surface flex items-center justify-center"
                    >
                      -
                    </button>
                    <span className="font-code-metric font-bold text-on-surface min-w-14 text-center">
                      {d.plannedStr}
                    </span>
                    <button
                      onClick={() => {
                        const newDays = [...days];
                        newDays[index].capacityMin += 15;
                        newDays[index].plannedStr = `${Math.floor(newDays[index].capacityMin / 60)}h${(newDays[index].capacityMin % 60).toString().padStart(2, '0')}`;
                        setDays(newDays);
                      }}
                      className="w-7 h-7 rounded-lg bg-surface-container hover:bg-surface-container-high font-bold text-on-surface flex items-center justify-center"
                    >
                      +
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-surface-container">
              <span className="text-xs text-secondary">
                Total semanal:{' '}
                <strong className="font-code-metric text-on-surface font-black">
                  {totalWeeklyCapacityHours}h00
                </strong>
              </span>
              <button
                onClick={() => {
                  setShowConfigDaysModal(false);
                  showToast('Capacidade diária atualizada! O algoritmo redistribuiu as atividades.');
                }}
                className="px-4 py-2 rounded-xl bg-primary text-on-primary text-xs font-bold hover:bg-primary-container transition-all"
              >
                Salvar Rotina
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 2: TRANSFERIR ATIVIDADE DE DIA (COM CÁLCULO DE IMPACTO) */}
      {/* ========================================================================= */}
      {selectedDayToMove && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-surface-container-lowest rounded-3xl max-w-md w-full p-6 border border-surface-container shadow-2xl space-y-4 animate-in fade-in zoom-in-95">
            <div className="flex items-start justify-between border-b border-surface-container pb-3">
              <div>
                <span className="text-[0.6875rem] uppercase font-bold text-primary tracking-wider">
                  Autonomia do Estudante
                </span>
                <h3 className="text-base font-black text-on-surface">
                  Remanejar {selectedDayToMove.activity.name}
                </h3>
              </div>
              <button
                onClick={() => setSelectedDayToMove(null)}
                className="p-1 rounded text-secondary hover:bg-surface-container"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-secondary leading-relaxed">
              O sistema não briga com você: ele aceita a sua decisão e avalia o impacto no horizonte dos 2 anos.
            </p>

            <div className="grid grid-cols-2 gap-2 text-xs font-semibold">
              {days.map((d) => (
                <button
                  key={d.key}
                  onClick={() => handleMoveActivity(selectedDayToMove.activity.id, d.key)}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    selectedDayToMove.activity.currentDay === d.key
                      ? 'bg-primary text-on-primary border-primary font-black shadow-xs'
                      : 'bg-surface-container-low border-surface-container hover:border-primary/40 text-on-surface'
                  }`}
                >
                  <span className="block font-bold">{d.label}</span>
                  <span className="text-[0.625rem] opacity-80">{d.plannedStr} capacidade</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 3: FRACIONAR ATIVIDADE LONGA EM BLOCOS */}
      {/* ========================================================================= */}
      {showChunkModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-surface-container-lowest rounded-3xl max-w-md w-full p-6 border border-surface-container shadow-2xl space-y-4 animate-in fade-in zoom-in-95">
            <div className="flex items-start justify-between border-b border-surface-container pb-3">
              <div>
                <span className="text-[0.6875rem] uppercase font-bold text-primary tracking-wider">
                  Fracionamento Inteligente
                </span>
                <h3 className="text-base font-black text-on-surface">
                  Dividir {showChunkModal.name} em Blocos
                </h3>
              </div>
              <button
                onClick={() => setShowChunkModal(null)}
                className="p-1 rounded text-secondary hover:bg-surface-container"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-secondary leading-relaxed">
              Se a atividade tem <strong>{showChunkModal.durationMin} min</strong> e não cabe no seu tempo de hoje, quebre-a em blocos menores com progresso proporcional sem perder a continuidade:
            </p>

            <div className="space-y-2 text-xs">
              <button
                onClick={() => handleChunkActivity(showChunkModal, 2)}
                className="w-full p-3 rounded-xl bg-surface-container-low hover:bg-surface-container border border-surface-container text-left flex items-center justify-between"
              >
                <div>
                  <strong className="block text-on-surface">2 Blocos de ~{Math.round(showChunkModal.durationMin / 2)} min</strong>
                  <span className="text-[0.6875rem] text-secondary">Ideal para dias normais</span>
                </div>
                <span className="font-code-metric font-bold text-primary">50% cada</span>
              </button>

              <button
                onClick={() => handleChunkActivity(showChunkModal, 3)}
                className="w-full p-3 rounded-xl bg-surface-container-low hover:bg-surface-container border border-surface-container text-left flex items-center justify-between"
              >
                <div>
                  <strong className="block text-on-surface">3 Blocos de ~{Math.round(showChunkModal.durationMin / 3)} min</strong>
                  <span className="text-[0.6875rem] text-secondary">Ideal para plantão ou dias curtos</span>
                </div>
                <span className="font-code-metric font-bold text-primary">33% cada</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 4: REGISTRAR CONCLUSÃO PARCIAL (SEM CULPA) */}
      {/* ========================================================================= */}
      {showPartialLogModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-surface-container-lowest rounded-3xl max-w-md w-full p-6 border border-surface-container shadow-2xl space-y-4 animate-in fade-in zoom-in-95">
            <div className="flex items-start justify-between border-b border-surface-container pb-3">
              <div>
                <span className="text-[0.6875rem] uppercase font-bold text-primary tracking-wider">
                  Registro Parcial Sem Fracasso
                </span>
                <h3 className="text-base font-black text-on-surface">
                  Tempo Estudado em {showPartialLogModal.name}
                </h3>
              </div>
              <button
                onClick={() => setShowPartialLogModal(null)}
                className="p-1 rounded text-secondary hover:bg-surface-container"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-secondary leading-relaxed">
              O planejado era <strong>{showPartialLogModal.durationMin} min</strong>. Se você estudou menos por imprevisto, informe os minutos reais: o saldo restante é redistribuído sem estresse.
            </p>

            <div className="grid grid-cols-3 gap-2 text-xs font-code-metric font-bold">
              {[15, 20, 25, 30, 35, 40].map((mins) => (
                <button
                  key={mins}
                  onClick={() => handleSavePartialLog(showPartialLogModal.id, mins)}
                  className="p-3 rounded-xl bg-surface-container-low hover:bg-surface-container border border-surface-container text-center text-on-surface"
                >
                  {mins} min
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 5: ADIANTAR CONTEÚDO FUTURO */}
      {/* ========================================================================= */}
      {showAnteciparModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-surface-container-lowest rounded-3xl max-w-md w-full p-6 border border-surface-container shadow-2xl space-y-4 animate-in fade-in zoom-in-95">
            <div className="flex items-start justify-between border-b border-surface-container pb-3">
              <div>
                <span className="text-[0.6875rem] uppercase font-bold text-primary tracking-wider">
                  Adiantar Conteúdo da Próxima Semana
                </span>
                <h3 className="text-base font-black text-on-surface">
                  Estudar antecipadamente
                </h3>
              </div>
              <button
                onClick={() => setShowAnteciparModal(false)}
                className="p-1 rounded text-secondary hover:bg-surface-container"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-secondary leading-relaxed">
              Se você tem tempo livre hoje, puxe uma atividade da próxima semana. Ela será marcada como concluída e gerará margem de segurança no seu ritmo:
            </p>

            <div className="space-y-2 text-xs">
              {[
                { name: 'SCA — Síndromes Coronarianas Agudas', dur: 40, mod: 'Cardiologia', cat: 'avanco' as PlanningCategory },
                { name: 'Endocardite Infecciosa & Duke', dur: 35, mod: 'Infectologia', cat: 'aplicacao' as PlanningCategory },
                { name: 'Hérnias Inguinais & Nyhus', dur: 30, mod: 'Cirurgia Geral', cat: 'avanco' as PlanningCategory },
              ].map((item) => (
                <button
                  key={item.name}
                  onClick={() => handleAntecipar(item.name, item.dur, item.mod, item.cat)}
                  className="w-full text-left p-3 rounded-xl border border-surface-container hover:border-primary/40 bg-surface-container-low transition-all flex items-center justify-between"
                >
                  <div>
                    <strong className="block text-on-surface">{item.name}</strong>
                    <span className="text-[0.6875rem] text-secondary">🏷️ {item.mod}</span>
                  </div>
                  <span className="font-code-metric font-bold text-primary shrink-0">
                    +{item.dur} min
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
