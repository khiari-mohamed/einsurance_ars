import { Fragment, ReactNode } from 'react';
import { Card } from '../../components/ui/card';
import { formatAmount, formatRate, familyOf } from '../../lib/bordereau-money';
import type { Bordereau, BordereauLine } from '../../types/bordereau.types';
import { formatDateFr } from './bordereau-helpers';

interface Column { label: string; align?: 'left' | 'right'; render: (line: BordereauLine, index: number) => ReactNode; strong?: boolean }

const money = (v: unknown) => formatAmount(v as string | number | null | undefined);
const FALLBACK_CAPITAL = 'AS PLACEMENT DETAILS';

function Table({ columns, lines, emptyLabel = 'Aucune ligne' }: { columns: Column[]; lines: BordereauLine[]; emptyLabel?: string }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full">
        <thead className="border-b bg-muted/40">
          <tr>
            {columns.map((c) => (
              <th key={c.label} className={`px-3 py-3 text-xs font-medium uppercase text-muted-foreground ${c.align === 'right' ? 'text-right' : 'text-left'}`}>{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {lines.map((line, i) => (
            <Fragment key={line.id ?? i}>
              <tr className={line.isGlobal ? 'bg-muted/30 font-semibold' : 'hover:bg-muted/20'}>
                {columns.map((c) => (
                  <td key={c.label} className={`px-3 py-3 text-sm ${c.align === 'right' ? 'text-right tabular-nums' : ''} ${c.strong ? 'font-semibold' : ''}`}>{c.render(line, i)}</td>
                ))}
              </tr>
              {Array.isArray(line.installments) && line.installments.length > 0 && (
                <tr>
                  <td colSpan={columns.length} className="bg-muted/10 px-3 pb-3">
                    <p className="pb-1 pt-2 text-xs font-semibold uppercase text-muted-foreground">Calendrier de paiement</p>
                    <table className="w-full text-xs">
                      <thead><tr className="text-muted-foreground">
                        <th className="py-1 text-left">Tranche</th><th className="py-1 text-left">Échéance</th>
                        <th className="py-1 text-right">Prime brute</th><th className="py-1 text-right">Comm. cédante</th>
                        <th className="py-1 text-right">Comm. courtage</th><th className="py-1 text-right">Prime nette</th>
                      </tr></thead>
                      <tbody>
                        {line.installments.map((t) => (
                          <tr key={t.numeroTranche} className="tabular-nums">
                            <td className="py-0.5">T{t.numeroTranche}</td><td className="py-0.5">{formatDateFr(t.dateEcheance)}</td>
                            <td className="py-0.5 text-right">{money(t.primeBrute)}</td><td className="py-0.5 text-right">{money(t.commissionCedante)}</td>
                            <td className="py-0.5 text-right">{money(t.commissionCourtage)}</td><td className="py-0.5 text-right font-medium">{money(t.primeNette)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
          {lines.length === 0 && <tr><td colSpan={columns.length} className="px-4 py-8 text-center text-muted-foreground">{emptyLabel}</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

const label = (l: BordereauLine) => (
  <>
    {l.isGlobal && <span className="mr-2 rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-primary">Global</span>}
    {l.libelle}{l.couverture ? ` — ${l.couverture}` : ''}
  </>
);
const period = (l: BordereauLine) =>
  l.periodeDebut || l.periodeFin ? `${formatDateFr(l.periodeDebut)} → ${formatDateFr(l.periodeFin)}` : '—';

export default function BordereauLinesTable({ bordereau }: { bordereau: Bordereau }) {
  const lines = bordereau.lines ?? [];
  const family = familyOf(bordereau.type);

  if (family === 'statement') {
    const debit: Column[] = [
      { label: 'Libellé', render: label },
      { label: 'Commission', align: 'right', render: (l) => money(l.commissionCedante) },
      { label: 'Sinistres payés', align: 'right', render: (l) => money(l.sinistresPayes) },
      { label: 'REC constituées', align: 'right', render: (l) => money(l.recConstitues) },
      { label: 'SAP constitués', align: 'right', render: (l) => money(l.sapConstitues) },
      { label: 'Part. bénéf.', align: 'right', render: (l) => money(l.participationsBenef) },
      { label: 'Taxes', align: 'right', render: (l) => money(l.taxes) },
      { label: 'Courtage', align: 'right', render: (l) => money(l.brokerage) },
    ];
    const credit: Column[] = [
      { label: 'Libellé', render: label },
      { label: 'Primes cédées', align: 'right', render: (l) => money(l.primesCedees) },
      { label: 'REC libérés', align: 'right', render: (l) => money(l.recLiberes) },
      { label: 'SAP libérés', align: 'right', render: (l) => money(l.sapLiberes) },
      { label: 'Intérêts', align: 'right', render: (l) => money(l.interets) },
    ];
    return (
      <div className="space-y-4">
        <Card className="overflow-hidden"><div className="border-b bg-destructive/10 px-4 py-2 text-xs font-semibold uppercase text-destructive">Débit</div><Table columns={debit} lines={lines} /></Card>
        <Card className="overflow-hidden"><div className="border-b bg-success/10 px-4 py-2 text-xs font-semibold uppercase text-success">Crédit</div><Table columns={credit} lines={lines} /></Card>
      </div>
    );
  }

  let columns: Column[];
  if (family === 'claim') {
    columns = [
      { label: 'N° sinistre', render: (l) => l.numeroSinistre ?? '—' },
      { label: 'Assuré', render: (l) => l.assure ?? l.libelle },
      { label: 'Branche', render: (l) => l.branche ?? '—' },
      { label: 'Date sinistre', render: (l) => formatDateFr(l.dateSinistre) },
      { label: 'Payé 100 %', align: 'right', render: (l) => money(l.montantPaye100) },
      { label: 'Part', align: 'right', render: (l) => formatRate(l.partPct) },
      { label: 'Part réassureur', align: 'right', strong: true, render: (l) => money(l.montantPart ?? l.sinistresPayes) },
    ];
  } else if (family === 'invoice') {
    columns = [
      { label: 'Libellé', render: label },
      { label: 'Priorité', align: 'right', render: (l) => money(l.priorite) },
      { label: 'Portée', align: 'right', render: (l) => money(l.portee) },
      { label: 'Prime 100 %', align: 'right', render: (l) => money(l.prime100) },
      { label: 'Part', align: 'right', render: (l) => formatRate(l.partPct) },
      { label: 'Prime brute', align: 'right', render: (l) => money(l.primeBrute) },
      { label: 'Comm. cédante', align: 'right', render: (l) => money(l.commissionCedante) },
      { label: 'Comm. courtage', align: 'right', render: (l) => money(l.commissionCourtage) },
      { label: 'Prime nette', align: 'right', strong: true, render: (l) => money(l.primeNette) },
    ];
  } else {
    const withCourtage = bordereau.type !== 'CESSION_CEDANTE';
    columns = [
      { label: '#', render: (l, i) => l.ordre ?? i + 1 },
      { label: 'Libellé / couverture', render: label },
      { label: 'Période', render: period },
      { label: 'Capitaux 100 %', align: 'right', render: (l) => (l.capitaux100 != null ? money(l.capitaux100) : FALLBACK_CAPITAL) },
      { label: 'Prime 100 %', align: 'right', render: (l) => money(l.prime100) },
      { label: 'Taux cession', align: 'right', render: (l) => formatRate(l.tauxCession) },
      { label: 'Prime due', align: 'right', render: (l) => money(l.primeBrute) },
      { label: 'Comm. cédante', align: 'right', render: (l) => money(l.commissionCedante) },
      ...(withCourtage ? [{ label: 'Comm. courtage', align: 'right' as const, render: (l: BordereauLine) => money(l.commissionCourtage) }] : []),
      { label: 'Prime nette', align: 'right', strong: true, render: (l) => money(l.primeNette) },
    ];
  }

  return (
    <Card className="overflow-hidden">
      <Table columns={columns} lines={lines} />
      {lines.some((l) => l.isGlobal) && (
        <p className="border-t px-4 py-2 text-xs text-muted-foreground">Les lignes « Global » récapitulent chaque réassureur et ne sont pas comptées une seconde fois dans le total.</p>
      )}
    </Card>
  );
}
