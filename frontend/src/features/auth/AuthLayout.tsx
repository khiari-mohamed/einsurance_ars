import { useState } from 'react';
import type { ReactNode } from 'react';
import { Shield, Lock, Headphones } from 'lucide-react';

interface AuthLayoutProps {
  children: ReactNode;
  title: string;
  subtitle: string;
}

export default function AuthLayout({ children, title, subtitle }: AuthLayoutProps) {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-background p-0 lg:p-4 gap-0 lg:gap-4">
      {/* ── Left panel ─────────────────────────────────────────────── */}
      <div className="anim-fade hidden lg:flex lg:w-[46%] xl:w-[44%] relative overflow-hidden rounded-[2rem] border border-border shadow-card">
        {/* Fallback tone shown when the image fails (on-premise / no internet) */}
        {imgFailed ? (
          <div className="absolute inset-0 bg-gradient-to-br from-[#181A17] via-[#222a1f] to-[#3b4c34]" />
        ) : (
          <img
            src="https://images.pexels.com/photos/3184465/pexels-photo-3184465.jpeg?auto=compress&cs=tinysrgb&w=1200"
            alt="Modern corporate building"
            onError={() => setImgFailed(true)}
            className="absolute inset-0 h-full w-full object-cover"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-br from-[#181A17]/95 via-[#1f261c]/90 to-[#4a6340]/80" />
        {/* Hatched laurel accent, echoes the active chart bar */}
        <div
          aria-hidden
          className="pointer-events-none absolute -bottom-24 -right-24 h-72 w-72 rounded-full opacity-30"
          style={{
            backgroundColor: '#5e7a52',
            backgroundImage: 'repeating-linear-gradient(135deg, #78966b 0 2px, transparent 2px 9px)',
          }}
        />

        <div className="relative z-10 flex w-full flex-col justify-between p-10 xl:p-14">
          {/* Logo */}
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#FCF9F0]">
              <img src="/Image1.png" alt="ARS Tunisie" className="h-7 w-7 object-contain" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-[-0.02em] text-white">ARS Tunisie</h1>
              <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#DCE5D5]/80">
                Plateforme de Réassurance
              </p>
            </div>
          </div>

          {/* Hero copy */}
          <div className="flex flex-1 flex-col justify-center max-w-md py-12">
            <h2 className="mb-4 text-3xl font-bold leading-tight tracking-[-0.02em] text-white xl:text-4xl">
              Votre portail de
              <br />
              <span className="text-[#DCE5D5]">réassurance intelligent</span>
            </h2>
            <p className="mb-10 text-base leading-relaxed text-[#cfd3c4]">
              Gérez vos opérations, vos accès et vos workflows dans une interface claire,
              premium et conçue pour les usages professionnels d'ARS Tunisie.
            </p>

            <div className="stagger space-y-4">
              <FeatureItem
                icon={<Shield className="h-5 w-5" />}
                title="Protection des données"
                description="Accès sécurisés, gestion des rôles et confidentialité renforcée."
              />
              <FeatureItem
                icon={<Lock className="h-5 w-5" />}
                title="Sécurité renforcée"
                description="Authentification fiable et maîtrise des accès sensibles."
              />
              <FeatureItem
                icon={<Headphones className="h-5 w-5" />}
                title="Support dédié"
                description="Une plateforme pensée pour accompagner les équipes métier au quotidien."
              />
            </div>
          </div>

          <p className="text-xs tabular-nums text-[#9aa08f]">
            © {new Date().getFullYear()} ARS Tunisie. Tous droits réservés.
          </p>
        </div>
      </div>

      {/* ── Right panel ────────────────────────────────────────────── */}
      <div className="flex flex-1 items-center justify-center bg-background p-4 sm:p-6 md:p-8 lg:p-12">
        <div className="w-full max-w-[460px]">
          {/* Mobile logo */}
          <div className="mb-8 text-center lg:hidden">
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full border border-border bg-card shadow-card">
              <img src="/Image1.png" alt="ARS Tunisie" className="h-8 w-8 object-contain" />
            </div>
            <h1 className="text-xl font-bold tracking-[-0.02em] text-foreground">ARS Tunisie</h1>
            <p className="mt-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
              Plateforme de Réassurance
            </p>
          </div>

          {/* Card */}
          <div className="anim-rise rounded-[2rem] border border-border bg-card p-6 shadow-card sm:p-9">
            <div className="mb-7">
              <h2 className="text-2xl font-bold tracking-[-0.02em] text-foreground sm:text-[28px]">{title}</h2>
              <p className="mt-1.5 text-sm leading-6 text-muted-foreground">{subtitle}</p>
            </div>
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}

function FeatureItem({
  icon,
  title,
  description,
}: {
  icon: ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div className="group flex items-start gap-3.5">
      <div className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/10 text-[#DCE5D5] backdrop-blur-sm transition-all duration-200 group-hover:scale-105 group-hover:bg-white/15">
        {icon}
      </div>
      <div>
        <h3 className="text-sm font-semibold text-white">{title}</h3>
        <p className="mt-0.5 text-xs leading-relaxed text-[#aab09e]">{description}</p>
      </div>
    </div>
  );
}
