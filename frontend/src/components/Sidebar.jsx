import {
  LayoutDashboard,
  ArrowLeftRight,
  Landmark,
  Building2,
  AppWindow,
  RotateCcw,
  Scale,
  ShieldCheck,
  FlaskConical,
  LogOut,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export function Sidebar({ currentTab, setTab }) {
  const { logout } = useAuth();

  const navGroups = [
    {
      label: 'Operations',
      items: [
        { id: 'overview', label: 'Overview', icon: LayoutDashboard },
        { id: 'transactions', label: 'Transactions', icon: ArrowLeftRight },
        { id: 'refunds', label: 'Refunds', icon: RotateCcw },
        { id: 'reconciliation', label: 'Reconciliation', icon: Scale },
      ],
    },
    {
      label: 'Configuration',
      items: [
        { id: 'providers', label: 'Payment Accounts', icon: Landmark },
        { id: 'colleges', label: 'Colleges & Routing', icon: Building2 },
        { id: 'applications', label: 'Applications', icon: AppWindow },
      ],
    },
    {
      label: 'Developer & Security',
      items: [
        { id: 'simulation', label: 'Payment Simulator', icon: FlaskConical },
        { id: 'audit', label: 'Audit Logs', icon: ShieldCheck },
      ],
    },
  ];

  return (
    <aside className="w-60 bg-slate-950 text-slate-300 flex flex-col shrink-0 h-screen sticky top-0 border-r border-slate-800/80 z-30">
      {/* Brand Header */}
      <div className="h-14 flex items-center px-5 border-b border-slate-800/80 gap-3">
        <div className="w-7 h-7 rounded-md bg-indigo-600 flex items-center justify-center text-white font-bold text-sm tracking-tight">
          P
        </div>
        <div className="min-w-0">
          <div className="text-white font-semibold text-sm leading-tight tracking-tight truncate">
            Pydah Gateway
          </div>
          <div className="text-slate-400 text-[11px] font-medium truncate">
            Payment Orchestration
          </div>
        </div>
      </div>

      {/* Grouped Navigation */}
      <nav className="flex-1 px-3 py-4 space-y-5 overflow-y-auto">
        {navGroups.map((group) => (
          <div key={group.label}>
            <div className="px-2.5 pb-1.5 text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
              {group.label}
            </div>
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const isActive = currentTab === item.id;
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    onClick={() => setTab(item.id)}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] font-medium transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-indigo-600/15 text-indigo-300 border border-indigo-500/25'
                        : 'text-slate-400 hover:text-slate-100 hover:bg-slate-900 border border-transparent'
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActive ? 'text-indigo-400' : 'text-slate-500'
                      }`}
                      strokeWidth={1.85}
                    />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Footer Sign Out */}
      <div className="p-3 border-t border-slate-800/80 bg-slate-950 space-y-2.5">
        <button
          type="button"
          onClick={logout}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-medium bg-slate-900 hover:bg-rose-600/90 text-slate-300 hover:text-white border border-slate-800 hover:border-rose-500 transition-colors cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" strokeWidth={2} />
          <span>Sign out</span>
        </button>
        <div className="text-[11px] text-slate-500 text-center font-medium">
          PydahSoft Ecosystem v1.0
        </div>
      </div>
    </aside>
  );
}
