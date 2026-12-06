import { useEffect, useState } from 'react';
import { Card } from '../../components/ui/card';
import { Button } from '../../components/ui/button';
import BordereauErrorBanner from './BordereauErrorBanner';
import { REASON_MAX_LENGTH, REASON_MIN_LENGTH } from '../../types/bordereau.types';

interface Props {
  open: boolean;
  title: string;
  description?: string;
  label?: string;
  confirmLabel: string;
  danger?: boolean;
  pending?: boolean;
  errors?: string[];
  onConfirm: (reason: string) => void;
  onCancel: () => void;
}

/** Asks for a mandatory reason (5–1000 characters — same bounds as the server DTO). */
export default function BordereauReasonDialog({
  open, title, description, label = 'Motif', confirmLabel, danger = false, pending = false, errors = [], onConfirm, onCancel,
}: Props) {
  const [reason, setReason] = useState('');
  useEffect(() => { if (open) setReason(''); }, [open]);
  if (!open) return null;

  const trimmed = reason.trim();
  const valid = trimmed.length >= REASON_MIN_LENGTH && trimmed.length <= REASON_MAX_LENGTH;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label={title}>
      <Card className="w-full max-w-md p-6">
        <h3 className="mb-1 text-lg font-semibold">{title}</h3>
        {description && <p className="mb-4 text-sm text-muted-foreground">{description}</p>}
        <form
          className="space-y-4"
          onSubmit={(e) => { e.preventDefault(); if (valid && !pending) onConfirm(trimmed); }}
        >
          <div>
            <label className="mb-2 block text-sm font-medium" htmlFor="bordereau-reason">{label} <span className="text-destructive">*</span></label>
            <textarea
              id="bordereau-reason"
              autoFocus
              value={reason}
              maxLength={REASON_MAX_LENGTH}
              onChange={(e) => setReason(e.target.value)}
              rows={4}
              className="w-full rounded-2xl border border-border bg-background p-2 text-sm"
            />
            <p className={`mt-1 text-xs ${trimmed.length > 0 && !valid ? 'text-destructive' : 'text-muted-foreground'}`}>
              {REASON_MIN_LENGTH} caractères minimum ({trimmed.length}/{REASON_MAX_LENGTH})
            </p>
          </div>
          <BordereauErrorBanner errors={errors} />
          <div className="flex gap-2">
            <Button
              type="submit"
              variant="outline"
              className={`flex-1 ${danger ? 'border-destructive/40 text-destructive hover:bg-destructive/10' : ''}`}
              disabled={!valid || pending}
            >
              {pending ? 'En cours…' : confirmLabel}
            </Button>
            <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>Annuler</Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
