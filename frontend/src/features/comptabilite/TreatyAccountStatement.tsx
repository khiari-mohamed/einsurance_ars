import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ChevronLeft, ChevronRight, Search } from 'lucide-react';
import comptabiliteApi from '@/api/comptabilite.api';
import traitesApi from '@/api/traites.api';
import { FiscalPeriod, TreatyStatementResponse } from '@/types/comptabilite.types';
import { formatDate } from '@/lib/currency';
import { formatExactCurrency } from './money';

interface StatementPeriod {
  key: string;
  label: string;
  dateFrom: string;
  dateTo: string;
}

function calendarDate(value: string) {
  return value.slice(0, 10);
}

function buildPeriods(year: number, periodicity: string, allPeriods: FiscalPeriod[]): StatementPeriod[] {
  const fiscalPeriods = allPeriods.filter((period) => period.annee === year);
  const annual = fiscalPeriods.find((period) => period.mois === null);

  if (periodicity === 'ANNUELLE') {
    return annual ? [{
      key: `${calendarDate(annual.dateDebut)}:${calendarDate(annual.dateFin)}`,
      label: `Exercice ${year}`,
      dateFrom: calendarDate(annual.dateDebut),
      dateTo: calendarDate(annual.dateFin),
    }] : [];
  }

  const groupSize = periodicity === 'SEMESTRIELLE' ? 6 : periodicity === 'TRIMESTRIELLE' ? 3 : 0;
  if (!groupSize) return [];

  const annualStart = annual ? calendarDate(annual.dateDebut) : '';
  const annualEnd = annual ? calendarDate(annual.dateFin) : '';
  const monthly = fiscalPeriods
    .filter((period) =>
      period.mois !== null
      && (!annualStart || calendarDate(period.dateDebut) >= annualStart)
      && (!annualEnd || calendarDate(period.dateFin) <= annualEnd))
    .sort((left, right) => calendarDate(left.dateDebut).localeCompare(calendarDate(right.dateDebut)));
  const results: StatementPeriod[] = [];

  for (let start = 0; start + groupSize <= monthly.length; start += groupSize) {
    const completeGroup = monthly.slice(start, start + groupSize);
    let contiguous = completeGroup.length === groupSize;
    for (let index = 1; index < completeGroup.length; index += 1) {
      const previousEnd = new Date(`${calendarDate(completeGroup[index - 1].dateFin)}T00:00:00Z`);
      previousEnd.setUTCDate(previousEnd.getUTCDate() + 1);
      const expectedStart = previousEnd.toISOString().slice(0, 10);
      if (calendarDate(completeGroup[index].dateDebut) !== expectedStart) {
        contiguous = false;
        break;
      }
    }
    if (!contiguous) continue;
    const dateFrom = calendarDate(completeGroup[0].dateDebut);
    const dateTo = calendarDate(completeGroup[completeGroup.length - 1].dateFin);
    const periodNumber = results.length + 1;
    const label = groupSize === 3 ? `${periodNumber}e trimestre ${year}` : `${periodNumber}e semestre ${year}`;
    results.push({ key: `${dateFrom}:${dateTo}`, label, dateFrom, dateTo });
  }

  return results;
}

const periodicityLabels: Record<string, string> = {
  TRIMESTRIELLE: 'Trimestrielle',
  SEMESTRIELLE: 'Semestrielle',
  ANNUELLE: 'Annuelle',
};

function StatementWarnings({ statement }: { statement: TreatyStatementResponse }) {
  return (
    <>
      {!statement.complete && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          <div className="mb-2 flex items-center gap-2 font-semibold"><AlertTriangle size={17} /> Compilation incomplète — aucun solde n'est calculé</div>
          <ul className="list-disc space-y-1 pl-5">
            {statement.configurationIssues.map((issue) => <li key={issue}>{issue}</li>)}
          </ul>
        </div>
      )}
      {statement.hasSectionPlacements && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          <div className="flex items-start gap-2">
            <AlertTriangle size={17} className="mt-0.5 shrink-0" />
            <span>Les placements par section sont affichés à titre contractuel. Les montants ne sont pas répartis selon les parts; seules les affectations présentes sur les lignes comptables validées sont reportées.</span>
          </div>
        </div>
      )}
      <div className="rounded-2xl border border-border bg-muted/40 p-4 text-sm text-muted-foreground">
        Les écritures sont regroupées par référence de compte configurée, sans déduire les catégories du CDC (sinistres payés, REC/SAP constitués ou libérés, primes cédées, taxes, intérêts). Toute correspondance métier absente reste à confirmer.
      </div>
    </>
  );
}

export default function TreatyAccountStatement() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [affaireId, setAffaireId] = useState('');
  const [requestedYear, setRequestedYear] = useState(String(new Date().getFullYear()));
  const [requestedPeriod, setRequestedPeriod] = useState('');

  const treatyQuery = useQuery({
    queryKey: ['treaty-account-statement-treaties', search, page],
    queryFn: async () => (await traitesApi.getAll({ search: search || undefined, page, limit: 50 })).data,
  });
  const fiscalPeriodsQuery = useQuery({
    queryKey: ['treaty-account-statement-fiscal-periods'],
    queryFn: async () => (await comptabiliteApi.getFiscalPeriods()).data,
  });

  const treaties = treatyQuery.data?.data ?? [];
  const selectedTreaty = treaties.find((treaty) => treaty.affaireId === affaireId);
  const fiscalPeriods = fiscalPeriodsQuery.data ?? [];
  const years = useMemo(
    () => [...new Set(fiscalPeriods.filter((period) => period.mois === null).map((period) => period.annee))].sort((a, b) => b - a),
    [fiscalPeriods],
  );
  const selectedYear = years.includes(Number(requestedYear)) ? Number(requestedYear) : years[0];
  const statementPeriods = useMemo(
    () => selectedTreaty && selectedYear
      ? buildPeriods(selectedYear, selectedTreaty.periodicite, fiscalPeriods)
      : [],
    [selectedTreaty, selectedYear, fiscalPeriods],
  );
  const selectedPeriod = statementPeriods.find((period) => period.key === requestedPeriod) ?? statementPeriods[0];

  const statementQuery = useQuery({
    queryKey: ['treaty-account-statement', affaireId, selectedPeriod?.dateFrom, selectedPeriod?.dateTo],
    queryFn: async () => {
      if (!selectedPeriod) throw new Error('Aucune période de compilation sélectionnée');
      return (await comptabiliteApi.getTreatyStatement({
        affaireId,
        dateFrom: selectedPeriod.dateFrom,
        dateTo: selectedPeriod.dateTo,
      })).data;
    },
    enabled: Boolean(affaireId && selectedPeriod),
  });
  const statement = statementQuery.data;

  return (
    <div className="space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground">État des comptes traités</h1>
        <p className="mt-1 text-sm text-muted-foreground">Compilation en lecture seule des écritures comptables validées, selon les rubriques configurées au traité.</p>
      </div>

      <section className="grid gap-4 rounded-2xl border border-border bg-card p-4 md:grid-cols-3">
        <div className="md:col-span-3">
          <label htmlFor="treaty-search" className="mb-1 block text-sm font-medium">Rechercher un traité</label>
          <div className="relative">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input id="treaty-search" value={search} onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
              setAffaireId('');
            }} className="w-full rounded-xl border border-border bg-background py-2 pl-9 pr-3 text-sm" placeholder="Référence, cédante ou affaire" />
          </div>
        </div>
        <div>
          <label htmlFor="treaty-select" className="mb-1 block text-sm font-medium">Traité</label>
          <select id="treaty-select" value={affaireId} onChange={(event) => setAffaireId(event.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm">
            <option value="">Sélectionner un traité</option>
            {treaties.map((treaty) => (
              <option key={treaty.affaireId} value={treaty.affaireId}>
                {treaty.referenceTraite || treaty.affaire.numero} — {treaty.affaire.cedante.raisonSociale}
              </option>
            ))}
          </select>
          {treatyQuery.isLoading && <p className="mt-1 text-xs text-muted-foreground">Chargement des traités…</p>}
          {treatyQuery.isError && <p className="mt-1 text-xs text-destructive">Impossible de charger les traités.</p>}
        </div>
        <div>
          <label htmlFor="statement-year" className="mb-1 block text-sm font-medium">Exercice comptable</label>
          <select id="statement-year" value={selectedYear ?? ''} onChange={(event) => {
            setRequestedYear(event.target.value);
            setRequestedPeriod('');
          }} disabled={years.length === 0} className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm disabled:opacity-60">
            {years.map((year) => <option key={year} value={year}>{year}</option>)}
          </select>
          {fiscalPeriodsQuery.isError && <p className="mt-1 text-xs text-destructive">Impossible de charger les exercices comptables.</p>}
        </div>
        <div>
          <label htmlFor="statement-period" className="mb-1 block text-sm font-medium">Période de compilation</label>
          <select id="statement-period" value={selectedPeriod?.key ?? ''} onChange={(event) => setRequestedPeriod(event.target.value)} disabled={!selectedTreaty || statementPeriods.length === 0} className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm disabled:opacity-60">
            {statementPeriods.map((period) => <option key={period.key} value={period.key}>{period.label}</option>)}
          </select>
          {selectedTreaty && statementPeriods.length === 0 && (
            <p className="mt-1 text-xs text-amber-700">Les périodes nécessaires à la périodicité {periodicityLabels[selectedTreaty.periodicite] ?? selectedTreaty.periodicite} ne sont pas entièrement configurées pour cet exercice.</p>
          )}
        </div>
        <div className="flex items-center justify-between border-t border-border pt-3 md:col-span-3">
          <span className="text-xs text-muted-foreground">
            {treatyQuery.data ? `${treatyQuery.data.total} traité(s)` : ''}
          </span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => { setPage((current) => Math.max(1, current - 1)); setAffaireId(''); }} disabled={page <= 1} className="rounded-full border border-border p-2 disabled:opacity-40" aria-label="Page précédente"><ChevronLeft size={16} /></button>
            <span className="text-xs text-muted-foreground">{page} / {treatyQuery.data?.totalPages ?? 1}</span>
            <button type="button" onClick={() => { setPage((current) => current + 1); setAffaireId(''); }} disabled={page >= (treatyQuery.data?.totalPages ?? 1)} className="rounded-full border border-border p-2 disabled:opacity-40" aria-label="Page suivante"><ChevronRight size={16} /></button>
          </div>
        </div>
      </section>

      {!affaireId && (
        <div className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Sélectionnez un traité, un exercice et une période.</div>
      )}

      {affaireId && !selectedPeriod && (
        <div className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Aucune période comptable complète ne correspond à la périodicité de ce traité.</div>
      )}

      {statementQuery.isLoading && (
        <div className="rounded-2xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">Chargement des écritures comptables validées…</div>
      )}
      {statementQuery.isError && (
        <div role="alert" className="rounded-2xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">Impossible de charger l'état des comptes traité.</div>
      )}

      {statement && (
        <>
          <section className="grid gap-4 rounded-2xl border border-border bg-card p-4 sm:grid-cols-2 xl:grid-cols-4">
            <div><p className="text-xs text-muted-foreground">Traité / Affaire</p><p className="font-semibold">{statement.treaty.referenceTraite} / {statement.treaty.affaireNumero}</p></div>
            <div><p className="text-xs text-muted-foreground">Cédante</p><p className="font-semibold">{statement.treaty.cedante.raisonSociale} ({statement.treaty.cedante.code})</p></div>
            <div><p className="text-xs text-muted-foreground">Période sélectionnée</p><p className="font-semibold">{formatDate(statement.period.dateFrom)} — {formatDate(statement.period.dateTo)}</p></div>
            <div><p className="text-xs text-muted-foreground">Périodicité / devise</p><p className="font-semibold">{periodicityLabels[statement.treaty.periodicite]} / {statement.treaty.currency}</p></div>
            <div className="sm:col-span-2"><p className="text-xs text-muted-foreground">Commission de liquidation ARS configurée</p><p className="font-semibold">{statement.treaty.commissionLiquidationArs === null ? 'Non renseignée' : statement.treaty.commissionLiquidationArs}</p><p className="text-xs text-muted-foreground">Paramètre contractuel affiché sans recalcul et non ajouté aux totaux comptables. Sa devise n'est pas définie dans le contrat de données.</p></div>
            <div><p className="text-xs text-muted-foreground">Total débit TND (écritures validées)</p><p className="font-semibold">{formatExactCurrency(statement.totalDebit)}</p></div>
            <div><p className="text-xs text-muted-foreground">Total crédit TND (écritures validées)</p><p className="font-semibold">{formatExactCurrency(statement.totalCredit)}</p></div>
            <div className="sm:col-span-2 xl:col-span-4">
              <p className="text-xs text-muted-foreground">Solde cédante (Crédit − Débit, CDC §VI.b)</p>
              <p className="font-semibold">{statement.soldeCedante === null ? 'Non calculé — périmètre cédante non résolu' : formatExactCurrency(statement.soldeCedante)}</p>
              {statement.balanceReason && <p className="mt-1 text-xs text-muted-foreground">{statement.balanceReason}</p>}
            </div>
          </section>

          <StatementWarnings statement={statement} />

          <section className="rounded-2xl border border-border bg-card">
            <div className="border-b border-border p-4">
              <h2 className="font-semibold">Participations contractuelles</h2>
              <p className="text-xs text-muted-foreground">Les parts sont informatives; elles ne servent pas à répartir les montants comptabilisés.</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="bg-muted/60 text-left text-xs text-muted-foreground"><tr><th className="p-3">Réassureur</th><th className="p-3">Source</th><th className="p-3">Section</th><th className="p-3 text-right">Part configurée</th><th className="p-3">Leader</th></tr></thead>
                <tbody className="divide-y divide-border">
                  {statement.treaty.participations.map((placement, index) => (
                    <tr key={`${placement.source}-${placement.section ?? ''}-${placement.reassureurId}-${index}`}>
                      <td className="p-3">{placement.raisonSociale} ({placement.code})</td>
                      <td className="p-3">{placement.source === 'SECTION' ? 'Section' : 'En-tête'}</td>
                      <td className="p-3">{placement.section ?? '—'}</td>
                      <td className="p-3 text-right">{placement.partPct}%</td>
                      <td className="p-3">{placement.isLeader ? 'Oui' : 'Non'}</td>
                    </tr>
                  ))}
                  {statement.treaty.participations.length === 0 && <tr><td colSpan={5} className="p-4 text-center text-muted-foreground">Aucune participation de réassureur configurée.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>

          <section className="rounded-2xl border border-border bg-card">
            <div className="border-b border-border p-4">
              <h2 className="font-semibold">Rubriques comptables configurées</h2>
              <p className="text-xs text-muted-foreground">Montants agrégés par correspondance exacte du compte général; aucune règle de catégorie n'est inférée.</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[700px] text-sm">
                <thead className="bg-muted/60 text-left text-xs text-muted-foreground"><tr><th className="p-3">Rubrique</th><th className="p-3">Compte général</th><th className="p-3 text-right">Débit TND</th><th className="p-3 text-right">Crédit TND</th><th className="p-3">Correspondance</th></tr></thead>
                <tbody className="divide-y divide-border">
                  {statement.rubriques.map((rubrique) => (
                    <tr key={rubrique.id}>
                      <td className="p-3">{rubrique.rubrique}</td>
                      <td className="p-3 font-mono">{rubrique.compteReference || '—'}</td>
                      <td className="p-3 text-right">{formatExactCurrency(rubrique.debit)}</td>
                      <td className="p-3 text-right">{formatExactCurrency(rubrique.credit)}</td>
                      <td className="p-3">{rubrique.isResolved ? 'Compte configuré' : 'À vérifier'}</td>
                    </tr>
                  ))}
                  {statement.rubriques.length === 0 && <tr><td colSpan={5} className="p-4 text-center text-muted-foreground">Aucune rubrique comptable configurée.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>

          {statement.reinsurerTotals.length > 0 && (
            <section className="rounded-2xl border border-border bg-card">
              <div className="border-b border-border p-4">
                <h2 className="font-semibold">Montants explicitement affectés aux réassureurs</h2>
                <p className="text-xs text-muted-foreground">Agrégés depuis les identifiants réassureur portés par les lignes validées, sans répartition contractuelle.</p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[600px] text-sm">
                  <thead className="bg-muted/60 text-left text-xs text-muted-foreground"><tr><th className="p-3">Réassureur</th><th className="p-3 text-right">Débit TND</th><th className="p-3 text-right">Crédit TND</th></tr></thead>
                  <tbody className="divide-y divide-border">
                    {statement.reinsurerTotals.map((total) => (
                      <tr key={total.id}><td className="p-3">{total.raisonSociale} ({total.code})</td><td className="p-3 text-right">{formatExactCurrency(total.debit)}</td><td className="p-3 text-right">{formatExactCurrency(total.credit)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="rounded-2xl border border-border bg-card">
            <div className="border-b border-border p-4">
              <h2 className="font-semibold">Lignes comptables validées</h2>
              <p className="text-xs text-muted-foreground">{statement.lines.length} ligne(s) — les brouillons sont exclus.</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1250px] text-sm">
                <thead className="bg-muted/60 text-left text-xs text-muted-foreground">
                  <tr><th className="p-3">Date / écriture</th><th className="p-3">Pièce</th><th className="p-3">Rubrique / compte</th><th className="p-3">Auxiliaire / tiers</th><th className="p-3">Libellé</th><th className="p-3">Devise / montant</th><th className="p-3 text-right">Taux</th><th className="p-3 text-right">Débit TND</th><th className="p-3 text-right">Crédit TND</th></tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {statement.lines.map((line) => (
                    <tr key={line.id}>
                      <td className="p-3">{formatDate(line.dateEcriture)}<div className="font-mono text-xs text-muted-foreground">{line.numeroEcriture}</div></td>
                      <td className="p-3">{line.pieceComptable ?? '—'}</td>
                      <td className="p-3"><div>{line.compteLibelle}</div><div className="font-mono text-xs text-muted-foreground">{line.compte}</div></td>
                      <td className="p-3"><div>{line.compteAuxiliaire ?? '—'}</div><div className="text-xs text-muted-foreground">{line.cedante?.raisonSociale ?? line.reassureur?.raisonSociale ?? line.compteAuxiliaireLibelle ?? '—'}</div></td>
                      <td className="p-3">{line.libelle ?? '—'}</td>
                      <td className="p-3">{line.montantDevise === null ? '—' : formatExactCurrency(line.montantDevise, line.devise)}</td>
                      <td className="p-3 text-right">{line.tauxChange ?? '—'}</td>
                      <td className="p-3 text-right">{formatExactCurrency(line.debit)}</td>
                      <td className="p-3 text-right">{formatExactCurrency(line.credit)}</td>
                    </tr>
                  ))}
                  {statement.lines.length === 0 && <tr><td colSpan={9} className="p-6 text-center text-muted-foreground">Aucune écriture comptable validée pour cette période.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
