import { applyDecorators } from '@nestjs/common';
import { IsNumber, IsOptional, Max, Min } from 'class-validator';
import { Transform } from 'class-transformer';

/** Trim strings; leave anything else untouched so validators can reject it. */
export const Trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

/** Optional monetary amount: finite, ≤ 3 decimals, |x| ≤ 999 999 999 999.999. */
export const MoneyField = (opts: { min?: number } = {}) =>
  applyDecorators(
    IsOptional(),
    IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 3 }),
    Min(opts.min ?? -999_999_999_999.999),
    Max(999_999_999_999.999),
  );

/** Optional percentage 0–100 with ≤ 4 decimals. */
export const RateField = () =>
  applyDecorators(
    IsOptional(),
    IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 4 }),
    Min(0),
    Max(100),
  );
