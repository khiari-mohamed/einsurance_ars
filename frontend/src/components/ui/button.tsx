import * as React from 'react';
import { cn } from '../../lib/utils';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'default' | 'outline' | 'ghost' | 'destructive';
  size?: 'default' | 'sm' | 'lg';
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'default', size = 'default', ...props }, ref) => {
    return (
      <button
        ref={ref}
        className={cn(
          'inline-flex items-center justify-center gap-2 rounded-full text-sm font-semibold ring-offset-background transition-all duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50',
          {
            'bg-primary text-primary-foreground border border-primary-border hover:bg-primary/90 hover:-translate-y-px': variant === 'default',
            'border border-border bg-card hover:bg-secondary text-foreground hover:-translate-y-px': variant === 'outline',
            'hover:bg-secondary text-foreground': variant === 'ghost',
            'bg-destructive text-destructive-foreground border border-destructive-border hover:bg-destructive/90 hover:-translate-y-px': variant === 'destructive',
            'h-10 px-5 py-2': size === 'default',
            'h-9 px-4': size === 'sm',
            'h-12 px-8': size === 'lg',
          },
          className
        )}
        {...props}
      />
    );
  }
);

Button.displayName = 'Button';
