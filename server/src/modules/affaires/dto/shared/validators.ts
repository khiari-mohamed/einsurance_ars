import {
  registerDecorator,
  ValidationArguments,
  ValidationOptions,
} from 'class-validator';
import { FormeCouverture, ReassuranceType } from '@prisma/client';
import { duplicates, isNil } from './dto-helpers';
import { isCalendarDate } from '../../../../utils/calendar-date.util';

export function IsCalendarDate(options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isCalendarDate',
      target: object.constructor,
      propertyName,
      options: {
        message: `${propertyName} doit être une date calendaire valide au format AAAA-MM-JJ`,
        ...options,
      },
      validator: {
        validate(value: unknown) {
          return isCalendarDate(value);
        },
      },
    });
}

/**
 * `dateEcheance >= dateEffet`.
 * These are separate contractual dates, independent of Affaire.createdAt. The confirmed rule
 * allows any expiry on or after the effective date; no fixed duration or anniversary is inferred.
 * Skipped when either value is missing/invalid: the date validator already reports that.
 */
export function IsNotBefore(other: string, options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isNotBefore',
      target: object.constructor,
      propertyName,
      constraints: [other],
      options: {
        message: (a: ValidationArguments) =>
          `${a.property} ne peut pas être antérieure à ${a.constraints[0]}`,
        ...options,
      },
      validator: {
        validate(value: unknown, args: ValidationArguments) {
          const base = (args.object as any)[args.constraints[0]];
          if (isNil(value) || isNil(base)) return true;
          const a = Date.parse(String(value));
          const b = Date.parse(String(base));
          if (Number.isNaN(a) || Number.isNaN(b)) return true;
          return a >= b;
        },
      },
    });
}

/**
 * Object-level business rule attached to one anchor property.
 * `check(obj)` returns the list of violated rules (empty = valid); all of them are reported in one message.
 * Used for rules that depend on several properties (type <-> detail, proportional <-> lines, ...).
 */
export function ShapeCheck(
  check: (obj: any) => string[],
  options?: ValidationOptions,
) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'shapeCheck',
      target: object.constructor,
      propertyName,
      options,
      validator: {
        validate(_value: unknown, args: ValidationArguments) {
          return check(args.object).length === 0;
        },
        defaultMessage(args: ValidationArguments) {
          return check(args.object).join(' | ');
        },
      },
    });
}

// ── Reusable rule fragments ──────────────────────────────────────

/** Reinsurer lists: no duplicate reinsurer (DB unique) and at most one leader (DB partial unique index). */
export function reinsurerListIssues(
  list: Array<{ reassureurId?: string; isLeader?: boolean }> | undefined,
  label: string,
): string[] {
  if (!Array.isArray(list) || list.length === 0) return [];
  const issues: string[] = [];
  const dup = duplicates(list.map((l) => l?.reassureurId).filter(Boolean) as string[]);
  if (dup.length) issues.push(`${label}: réassureur en double (${dup.join(', ')})`);
  if (list.filter((l) => l?.isLeader === true).length > 1)
    issues.push(`${label}: un seul leader est autorisé`);
  return issues;
}

/**
 * CDC p.2 classification tree: proportional = quote-part / excédent de plein,
 * non-proportional = excédent de sinistre (XOL) / stop loss.
 */
export function formeMatchesType(
  forme: FormeCouverture | null | undefined,
  type: ReassuranceType | undefined,
  label: string,
): string[] {
  if (isNil(forme) || isNil(type)) return [];
  const proportional =
    forme === FormeCouverture.QUOTA_PART || forme === FormeCouverture.EXCES_DE_PLEIN;
  if (type === ReassuranceType.PROPORTIONNEL && !proportional)
    return [`${label}: la forme ${forme} n'est pas proportionnelle`];
  if (type === ReassuranceType.NON_PROPORTIONNEL && proportional)
    return [`${label}: la forme ${forme} n'est pas non proportionnelle`];
  return [];
}

/**
 * Net = prime cédée − commission cédante − commission de courtage (meeting 04/12/2026).
 * Both rates apply to the same base (prime cédée / brute), so their sum must not exceed 100 %.
 */
export function commissionRatesIssues(
  cedante: number | null | undefined,
  courtage: number | null | undefined,
  label: string,
): string[] {
  const c = typeof cedante === 'number' ? cedante : 0;
  const b = typeof courtage === 'number' ? courtage : 0;
  return c + b > 100
    ? [`${label}: commission cédante + commission de courtage > 100 % (net négatif)`]
    : [];
}
