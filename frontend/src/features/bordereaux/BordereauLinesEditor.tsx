import { Plus, Trash2, CalendarPlus, Sigma } from 'lucide-react';
import { Button } from '../../components/ui/button';
import DecimalInput from '../../components/ui/DecimalInput';
import { familyOf, computeDocumentTotals, computeLineFigure, formatMillimes, formatAmount, millimesToDecimalString, toMillimes } from '../../lib/bordereau-money';
import {
  LineForm, InstallmentForm, NumKey, MAX_LINES, MAX_INSTALLMENTS, calcLineOf, emptyInstallment, emptyLineForm,
  installmentNet, numLabel, submittableLines, validateLines,
} from './bordereau-lines';
import type { BordereauType } from '../../types/bordereau.types';

interface Props {
  type: BordereauType;
  currency: string;
  lines: LineForm[];
  onChange: (lines: LineForm[]) => void;
  disabled?: boolean;
  /** show the validation list (the parent also blocks submit with the same list) */
  showErrors?: boolean;
}

const inputCls = 'w-full rounded-2xl border border-border bg-background px-2 py-1 text-sm disabled:opacity-60';
const labelCls = 'mb-0.5 block text-xs text-muted-foreground';

function Money({ label, value, onChange, disabled, hint }: {
  label: string; value: number | string | undefined; onChange: (v: number | string | undefined) => void; disabled?: boolean; hint?: string;
}) {
  return (
    <div>
      <label className={labelCls}>{label}</label>
      <DecimalInput value={value} exact onExactChange={onChange} disabled={disabled} className={`${inputCls} text-right tabular-nums`} placeholder={hint} />
    </div>
  );
}

function ReadOnly({ label, value, emphasise }: { label: string; value: string; emphasise?: boolean }) {
  return (
    <div>
      <label className={labelCls}>{label}</label>
      <div className={`rounded-xl border border-dashed border-border bg-muted/40 px-2 py-1 text-right text-sm tabular-nums ${emphasise ? 'font-semibold' : ''}`}>{value}</div>
    </div>
  );
}

export default function BordereauLinesEditor({ type, currency, lines, onChange, disabled, showErrors = true }: Props) {
  const family = familyOf(type);
  const courtage = type !== 'CESSION_CEDANTE'; // ARS brokerage is only deducted on non-cédante documents

  const patch = (index: number, change: Partial<LineForm>) =>
    onChange(lines.map((l, i) => (i === index ? { ...l, ...change } : l)));
  const setNum = (index: number, key: NumKey, value: number | string | undefined) =>
    onChange(lines.map((l, i) => (i === index ? { ...l, num: { ...l.num, [key]: value } } : l)));
  const addLine = () => { if (lines.length < MAX_LINES) onChange([...lines, emptyLineForm()]); };
  const removeLine = (index: number) => onChange(lines.length > 1 ? lines.filter((_, i) => i !== index) : [emptyLineForm()]);

  const patchInstallment = (li: number, ii: number, change: Partial<InstallmentForm>) =>
    patch(li, { installments: lines[li].installments.map((x, n) => (n === ii ? { ...x, ...change } : x)) });
  const addInstallment = (li: number) => {
    if (lines[li].installments.length < MAX_INSTALLMENTS) patch(li, { installments: [...lines[li].installments, emptyInstallment()] });
  };
  const removeInstallment = (li: number, ii: number) =>
    patch(li, { installments: lines[li].installments.filter((_, n) => n !== ii) });
  /** line gross / commissions := sum of its instalments */
  const sumFromInstallments = (li: number) => {
    const rows = lines[li].installments;
    const total = (pick: (i: InstallmentForm) => number | string | undefined) =>
      millimesToDecimalString(rows.reduce((s, i) => s + (toMillimes(pick(i)) ?? BigInt(0)), BigInt(0)));
    onChange(lines.map((l, i) => (i === li ? {
      ...l,
      num: {
        ...l.num,
        primeBrute: total((x) => x.primeBrute),
        commissionCedante: total((x) => x.commissionCedante),
        commissionCourtage: total((x) => x.commissionCourtage),
      },
    } : l)));
  };

  const rows = submittableLines(type, lines);
  const totals = computeDocumentTotals(type, rows.map((l) => calcLineOf(type, l)));
  const errors = showErrors ? validateLines(type, lines) : [];

  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <label className="text-sm font-medium">Lignes du bordereau</label>
        <Button type="button" size="sm" variant="outline" onClick={addLine} disabled={disabled || lines.length >= MAX_LINES} className="gap-1">
          <Plus size={14} /> Ajouter une ligne
        </Button>
      </div>

      <div className="divide-y rounded-2xl border border-border">
        {lines.map((line, i) => {
          const calc = calcLineOf(type, line);
          const figure = computeLineFigure(type, calc);
          const netText = figure.net === undefined ? '—' : formatMillimes(figure.net);
          const hasBrute = line.num.primeBrute !== undefined;
          return (
            <div key={line.key} className="space-y-3 p-3">
              <div className="grid grid-cols-12 items-end gap-2">
                <div className="col-span-1 pb-1 text-xs font-semibold text-muted-foreground">#{i + 1}</div>
                <div className={family === 'claim' ? 'col-span-10' : 'col-span-5'}>
                  <label className={labelCls}>Libellé {family === 'claim' ? '(sinon n° sinistre — assuré)' : ''}</label>
                  <input value={line.libelle} maxLength={500} disabled={disabled} onChange={(e) => patch(i, { libelle: e.target.value })} className={inputCls} />
                </div>
                {family !== 'claim' && (
                  <div className="col-span-5">
                    <label className={labelCls}>Couverture</label>
                    <input value={line.couverture} maxLength={500} disabled={disabled} onChange={(e) => patch(i, { couverture: e.target.value })} className={inputCls} />
                  </div>
                )}
                <div className="col-span-1 flex justify-end">
                  <Button type="button" size="sm" variant="ghost" onClick={() => removeLine(i)} disabled={disabled} aria-label={`Supprimer la ligne ${i + 1}`}>
                    <Trash2 size={14} className="text-destructive" />
                  </Button>
                </div>
              </div>

              {family === 'claim' && (
                <>
                  <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                    <div><label className={labelCls}>N° sinistre</label><input value={line.numeroSinistre} maxLength={100} disabled={disabled} onChange={(e) => patch(i, { numeroSinistre: e.target.value })} className={inputCls} /></div>
                    <div><label className={labelCls}>Assuré</label><input value={line.assure} maxLength={200} disabled={disabled} onChange={(e) => patch(i, { assure: e.target.value })} className={inputCls} /></div>
                    <div><label className={labelCls}>Branche</label><input value={line.branche} maxLength={100} disabled={disabled} onChange={(e) => patch(i, { branche: e.target.value })} className={inputCls} /></div>
                    <div><label className={labelCls}>Date du sinistre</label><input type="date" value={line.dateSinistre} disabled={disabled} onChange={(e) => patch(i, { dateSinistre: e.target.value })} className={inputCls} /></div>
                  </div>
                  <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                    <Money label="Montant payé 100 %" value={line.num.montantPaye100} onChange={(v) => setNum(i, 'montantPaye100', v)} disabled={disabled} />
                    <Money label="Part du réassureur (%)" value={line.num.partPct} onChange={(v) => setNum(i, 'partPct', v)} disabled={disabled} />
                    <Money label="Part (montant) — optionnel" value={line.num.montantPart} onChange={(v) => setNum(i, 'montantPart', v)} disabled={disabled} hint="calculé" />
                    <ReadOnly label="Part retenue" value={netText} emphasise />
                  </div>
                </>
              )}

              {family === 'cession' && (
                <>
                  <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                    <div><label className={labelCls}>Période début</label><input type="date" value={line.periodeDebut} disabled={disabled} onChange={(e) => patch(i, { periodeDebut: e.target.value })} className={inputCls} /></div>
                    <div><label className={labelCls}>Période fin</label><input type="date" min={line.periodeDebut || undefined} value={line.periodeFin} disabled={disabled} onChange={(e) => patch(i, { periodeFin: e.target.value })} className={inputCls} /></div>
                    <Money label="Capitaux assurés 100 %" value={line.num.capitaux100} onChange={(v) => setNum(i, 'capitaux100', v)} disabled={disabled} />
                    <Money label="Prime 100 %" value={line.num.prime100} onChange={(v) => setNum(i, 'prime100', v)} disabled={disabled} />
                  </div>
                  <div className="grid grid-cols-2 gap-2 md:grid-cols-6">
                    <Money label="Taux de cession (%)" value={line.num.tauxCession} onChange={(v) => setNum(i, 'tauxCession', v)} disabled={disabled} />
                    <Money label="Prime due (brute)" value={line.num.primeBrute} onChange={(v) => setNum(i, 'primeBrute', v)} disabled={disabled} />
                    <Money label="Commission cédante" value={line.num.commissionCedante} onChange={(v) => setNum(i, 'commissionCedante', v)} disabled={disabled} />
                    {courtage ? (
                      <Money label="Commission courtage ARS" value={line.num.commissionCourtage} onChange={(v) => setNum(i, 'commissionCourtage', v)} disabled={disabled} />
                    ) : <div />}
                    {hasBrute
                      ? <ReadOnly label="Prime nette" value={netText} emphasise />
                      : <Money label="Prime nette (sans prime brute)" value={line.num.primeNette} onChange={(v) => setNum(i, 'primeNette', v)} disabled={disabled} />}
                  </div>
                </>
              )}

              {family === 'invoice' && (
                <>
                  <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                    <div><label className={labelCls}>Période début</label><input type="date" value={line.periodeDebut} disabled={disabled} onChange={(e) => patch(i, { periodeDebut: e.target.value })} className={inputCls} /></div>
                    <div><label className={labelCls}>Période fin</label><input type="date" min={line.periodeDebut || undefined} value={line.periodeFin} disabled={disabled} onChange={(e) => patch(i, { periodeFin: e.target.value })} className={inputCls} /></div>
                    <Money label="Priorité" value={line.num.priorite} onChange={(v) => setNum(i, 'priorite', v)} disabled={disabled} />
                    <Money label="Portée" value={line.num.portee} onChange={(v) => setNum(i, 'portee', v)} disabled={disabled} />
                  </div>
                  <div className="grid grid-cols-2 gap-2 md:grid-cols-6">
                    <Money label="Prime 100 %" value={line.num.prime100} onChange={(v) => setNum(i, 'prime100', v)} disabled={disabled} />
                    <Money label="Part (%)" value={line.num.partPct} onChange={(v) => setNum(i, 'partPct', v)} disabled={disabled} />
                    <Money label="Prime brute" value={line.num.primeBrute} onChange={(v) => setNum(i, 'primeBrute', v)} disabled={disabled} />
                    <Money label="Commission cédante" value={line.num.commissionCedante} onChange={(v) => setNum(i, 'commissionCedante', v)} disabled={disabled} />
                    <Money label="Commission courtage" value={line.num.commissionCourtage} onChange={(v) => setNum(i, 'commissionCourtage', v)} disabled={disabled} />
                    {hasBrute
                      ? <ReadOnly label="Prime nette" value={netText} emphasise />
                      : <Money label="Prime nette (sans prime brute)" value={line.num.primeNette} onChange={(v) => setNum(i, 'primeNette', v)} disabled={disabled} />}
                  </div>

                  <div className="rounded-2xl border border-border/70 bg-muted/20 p-2">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold uppercase text-muted-foreground">Calendrier de paiement (tranches)</span>
                      <div className="flex gap-2">
                        {line.installments.length > 0 && (
                          <Button type="button" size="sm" variant="outline" className="gap-1" disabled={disabled} onClick={() => sumFromInstallments(i)}>
                            <Sigma size={14} /> Totaux ligne = somme des tranches
                          </Button>
                        )}
                        <Button type="button" size="sm" variant="outline" className="gap-1" disabled={disabled || line.installments.length >= MAX_INSTALLMENTS} onClick={() => addInstallment(i)}>
                          <CalendarPlus size={14} /> Ajouter une tranche
                        </Button>
                      </div>
                    </div>
                    {line.installments.length === 0 && <p className="text-xs text-muted-foreground">Aucune tranche : le montant est payable en une seule fois.</p>}
                    {line.installments.map((inst, n) => {
                      const net = installmentNet(type, inst);
                      return (
                        <div key={inst.key} className="mb-2 grid grid-cols-12 items-end gap-2">
                          <div className="col-span-1 pb-1 text-xs font-semibold text-muted-foreground">T{n + 1}</div>
                          <div className="col-span-3"><label className={labelCls}>Échéance</label><input type="date" value={inst.dateEcheance} disabled={disabled} onChange={(e) => patchInstallment(i, n, { dateEcheance: e.target.value })} className={inputCls} /></div>
                          <div className="col-span-2"><Money label="Prime brute" value={inst.primeBrute} onChange={(v) => patchInstallment(i, n, { primeBrute: v })} disabled={disabled} /></div>
                          <div className="col-span-2"><Money label="Comm. cédante" value={inst.commissionCedante} onChange={(v) => patchInstallment(i, n, { commissionCedante: v })} disabled={disabled} /></div>
                          <div className="col-span-2"><Money label="Comm. courtage" value={inst.commissionCourtage} onChange={(v) => patchInstallment(i, n, { commissionCourtage: v })} disabled={disabled} /></div>
                          <div className="col-span-1"><ReadOnly label="Net" value={net === undefined ? '—' : formatMillimes(net)} /></div>
                          <div className="col-span-1 flex justify-end">
                            <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => removeInstallment(i, n)} aria-label={`Supprimer la tranche ${n + 1}`}>
                              <Trash2 size={14} className="text-destructive" />
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}

              {family === 'statement' && (
                <>
                  <div>
                    <div className="mb-1 text-xs font-semibold text-destructive">Débit</div>
                    <div className="grid grid-cols-2 gap-2 md:grid-cols-4 lg:grid-cols-7">
                      <Money label="Commission" value={line.num.commissionCedante} onChange={(v) => setNum(i, 'commissionCedante', v)} disabled={disabled} />
                      <Money label="Sinistres payés" value={line.num.sinistresPayes} onChange={(v) => setNum(i, 'sinistresPayes', v)} disabled={disabled} />
                      <Money label={numLabel('recConstitues')} value={line.num.recConstitues} onChange={(v) => setNum(i, 'recConstitues', v)} disabled={disabled} />
                      <Money label={numLabel('sapConstitues')} value={line.num.sapConstitues} onChange={(v) => setNum(i, 'sapConstitues', v)} disabled={disabled} />
                      <Money label={numLabel('participationsBenef')} value={line.num.participationsBenef} onChange={(v) => setNum(i, 'participationsBenef', v)} disabled={disabled} />
                      <Money label="Taxes" value={line.num.taxes} onChange={(v) => setNum(i, 'taxes', v)} disabled={disabled} />
                      <Money label="Courtage" value={line.num.brokerage} onChange={(v) => setNum(i, 'brokerage', v)} disabled={disabled} />
                    </div>
                  </div>
                  <div>
                    <div className="mb-1 text-xs font-semibold text-success">Crédit</div>
                    <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                      <Money label="Primes cédées" value={line.num.primesCedees} onChange={(v) => setNum(i, 'primesCedees', v)} disabled={disabled} />
                      <Money label="REC libérés" value={line.num.recLiberes} onChange={(v) => setNum(i, 'recLiberes', v)} disabled={disabled} />
                      <Money label="SAP libérés" value={line.num.sapLiberes} onChange={(v) => setNum(i, 'sapLiberes', v)} disabled={disabled} />
                      <Money label="Intérêts" value={line.num.interets} onChange={(v) => setNum(i, 'interets', v)} disabled={disabled} />
                    </div>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-2 space-y-0.5 text-right text-sm">
        {family === 'statement' && totals.credit !== undefined && totals.debit !== undefined && (
          <p className="text-muted-foreground">
            Crédit {formatAmount(millimesToDecimalString(totals.credit), currency)} − Débit {formatAmount(millimesToDecimalString(totals.debit), currency)}
          </p>
        )}
        <p>
          <span className="text-muted-foreground">
            Total {family === 'statement' ? '(solde net, |crédit − débit|)' : family === 'claim' ? '(parts des réassureurs)' : '(primes nettes)'} :{' '}
          </span>
          <span className="font-semibold tabular-nums">{totals.error ? '—' : formatAmount(millimesToDecimalString(totals.total), currency)}</span>
        </p>
        {totals.direction && totals.direction !== 'EQUILIBRE' && (
          <p className="text-xs text-muted-foreground">
            {totals.direction === 'CEDANTE_DOIT' ? 'La contrepartie doit ce solde à ARS' : 'ARS doit ce solde à la contrepartie'}
          </p>
        )}
        <p className="text-xs text-muted-foreground">Aperçu indicatif — le serveur recalcule et fait foi.</p>
      </div>

      {errors.length > 0 && (
        <ul role="alert" className="mt-3 list-disc space-y-0.5 rounded-2xl border border-warning/30 bg-warning/10 p-3 pl-7 text-xs text-foreground">
          {errors.map((e, n) => <li key={n}>{e}</li>)}
        </ul>
      )}
    </div>
  );
}
