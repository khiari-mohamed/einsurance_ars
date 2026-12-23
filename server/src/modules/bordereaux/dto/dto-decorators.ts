import { applyDecorators } from '@nestjs/common';
import { IsOptional, registerDecorator, ValidationArguments, ValidationOptions } from 'class-validator';
import { Transform } from 'class-transformer';
import { MoneyError, toMillimes } from '../../../utils/money.util';

/** Trim strings; leave anything else untouched so validators can reject it. */
export const Trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

/** Optional monetary amount: finite, ≤ 3 decimals, |x| ≤ 999 999 999 999.999. */
const exactDecimal = (
  propertyName: string,
  scale: number,
  min: number,
  max: number,
  validationOptions?: ValidationOptions,
) =>
  (target: object, propertyKey: string) => {
    registerDecorator({
      name: `isExact${propertyName}`,
      target: target.constructor,
      propertyName: propertyKey,
      options: validationOptions,
      validator: {
        validate(value: unknown) {
          if (value === undefined || value === null) return true;
          if (typeof value !== 'number' && typeof value !== 'string') return false;
          if (typeof value === 'number' && (!Number.isFinite(value) || Math.abs(value) > max)) return false;
          try {
            const text = typeof value === 'string' ? value.trim() : String(value);
            if (!new RegExp(`^-?\\d+(?:\\.\\d{1,${scale}})?$`).test(text)) return false;
            const millimes = toMillimes(value);
            const units = Number(text.replace(/^-/, '').split('.')[0] || '0');
            if (!Number.isFinite(units) || units > max || units < min) return false;
            return Number(millimes) >= min * 1000 && Number(millimes) <= max * 1000;
          } catch (error) {
            return error instanceof MoneyError ? false : false;
          }
        },
        defaultMessage(args: ValidationArguments) {
          return `${args.property} doit être un nombre décimal valide (maximum ${scale} décimales)`;
        },
      },
    });
  };

export const MoneyField = (opts: { min?: number } = {}) =>
  applyDecorators(
    IsOptional(),
    exactDecimal('Money', 3, opts.min ?? -999_999_999_999.999, 999_999_999_999.999),
  );

/** Optional percentage 0–100 with ≤ 4 decimals. */
export const RateField = () =>
  applyDecorators(
    IsOptional(),
    exactDecimal('Rate', 4, 0, 100),
  );
