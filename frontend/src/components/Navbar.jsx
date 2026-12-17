import { useAuth } from '../context/AuthContext';

export function Navbar({ title }) {
  const { user } = useAuth();

  return (
    <header className="h-14 bg-white border-b border-slate-200/90 px-6 flex items-center justify-between shrink-0 sticky top-0 z-20">
      <div className="flex items-center gap-3">
        <h1 className="text-base font-semibold text-slate-900 tracking-tight">{title}</h1>
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-50 text-amber-700 border border-amber-200/80">
          <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
          TEST MODE
        </span>
      </div>

      <div className="flex items-center gap-3">
        {user && (
          <div className="flex items-center gap-2.5">
            <div className="text-right leading-tight">
              <div className="text-xs font-semibold text-slate-800 capitalize">
                {user.username}
              </div>
              <div className="text-[10px] font-medium text-slate-500 uppercase tracking-wide">
                {user.role}
              </div>
            </div>
            <div className="w-8 h-8 rounded-lg bg-slate-100 text-slate-700 font-semibold flex items-center justify-center text-xs border border-slate-200">
              {user.username.charAt(0).toUpperCase()}
            </div>
          </div>
        )}
      </div>
    </header>
  );
}
