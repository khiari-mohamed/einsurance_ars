import { AlertCircle, X } from 'lucide-react';

interface Props {
  errors: string[];
  onDismiss?: () => void;
  className?: string;
}

/** Inline error list (replaces alert()). Renders nothing when there is no error. */
export default function BordereauErrorBanner({ errors, onDismiss, className = '' }: Props) {
  if (errors.length === 0) return null;
  return (
    <div role="alert" className={`flex items-start gap-3 rounded-2xl border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive ${className}`}>
      <AlertCircle size={18} className="mt-0.5 flex-shrink-0" />
      <div className="flex-1 min-w-0">
        {errors.length === 1 ? (
          <p>{errors[0]}</p>
        ) : (
          <ul className="list-disc space-y-0.5 pl-4">{errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
        )}
      </div>
      {onDismiss && (
        <button type="button" onClick={onDismiss} aria-label="Fermer" className="flex-shrink-0 opacity-70 hover:opacity-100">
          <X size={16} />
        </button>
      )}
    </div>
  );
}
