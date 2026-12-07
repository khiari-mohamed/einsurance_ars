import { Bell, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Badge } from '@/components/ui/badge';
import { useNotifications } from '@/hooks/useNotifications';

export default function NotificationBell() {
  const { notifications, unreadCount, markAsRead, clearAll } = useNotifications();

  // Pomodoro red = urgent only. Everything else stays in the laurel / sand family.
  const getPriorityColor = (priority: string) => {
    const colors: Record<string, string> = {
      urgent: 'text-destructive bg-destructive/15',
      high: 'text-warning bg-warning/15',
      medium: 'text-primary bg-accent',
      low: 'text-muted-foreground bg-muted',
    };
    return colors[priority] || 'text-muted-foreground bg-muted';
  };

  const formatTime = (value: Date | string) => {
    const date = new Date(value);
    return date.toLocaleString('fr-FR', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label="Notifications"
          className="relative h-12 w-12 rounded-full border border-border bg-card p-0 text-foreground shadow-card transition-all hover:-translate-y-0.5 hover:bg-card hover:shadow-pop"
        >
          <Bell size={18} className={`text-foreground ${unreadCount > 0 ? 'animate-bell-ring' : ''}`} />
          {unreadCount > 0 && (
            <Badge className="absolute -top-0.5 -right-0.5 flex animate-pop-in h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-card bg-destructive px-1 text-[10px] font-bold leading-none text-destructive-foreground hover:bg-destructive">
              {unreadCount}
            </Badge>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[380px] overflow-hidden rounded-3xl border border-border bg-popover p-0 shadow-pop" align="end">
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-accent text-accent-foreground">
              <Bell size={16} />
            </div>
            <div>
              <h3 className="text-sm font-bold tracking-tight text-foreground">Notifications</h3>
              <p className="text-xs text-muted-foreground">{unreadCount > 0 ? `${unreadCount} non lue(s)` : 'À jour'}</p>
            </div>
          </div>
          {notifications.length > 0 && (
            <Button variant="ghost" size="sm" className="h-8 px-3 text-xs text-muted-foreground hover:text-foreground" onClick={clearAll}>
              Tout effacer
            </Button>
          )}
        </div>

        <div className="max-h-[420px] overflow-y-auto">
          {notifications.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 p-10 text-center">
              <div className="rounded-full bg-muted p-3 text-muted-foreground">
                <Sparkles size={18} />
              </div>
              <p className="text-sm font-semibold text-foreground">Aucune notification</p>
              <p className="text-xs text-muted-foreground">Vous serez informé ici dès qu’un nouvel événement arrive.</p>
            </div>
          ) : (
            notifications.map((notif) => (
              <div
                key={notif.id}
                className={`cursor-pointer border-b border-border/70 px-5 py-4 transition-colors hover:bg-secondary ${
                  !notif.read ? 'bg-accent/40' : 'bg-transparent'
                }`}
                onClick={() => markAsRead(notif.id)}
              >
                <div className="flex items-start gap-3">
                  <div className={`mt-0.5 rounded-full p-2 ${getPriorityColor(notif.priority)}`}>
                    <Bell size={14} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-semibold text-foreground">{notif.title}</p>
                      {!notif.read && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" />}
                    </div>
                    <p className="mt-1 text-sm leading-5 text-muted-foreground">{notif.message}</p>
                    <p className="mt-2 text-xs tabular-nums text-muted-foreground/80">{formatTime(notif.timestamp)}</p>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
