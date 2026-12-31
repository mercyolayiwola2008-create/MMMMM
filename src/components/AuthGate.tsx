import { Lock, LogOut, ShieldCheck } from 'lucide-react';
import { PrimaryButton, SecondaryButton } from './ui';

export function SignInView({
  loading,
  error,
  onSignIn,
}: {
  loading: boolean;
  error: string | null;
  onSignIn: () => void;
}) {
  return (
    <div className="min-h-screen bg-[#FFE5D4] flex items-center justify-center p-6">
      <div className="soft-card max-w-4xl w-full overflow-hidden grid grid-cols-1 md:grid-cols-2">
        <div className="bg-[#FFF4EC] p-8 md:p-12 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-3 mb-10">
              <div className="w-10 h-10 rounded-xl bg-[#F4A27A] flex items-center justify-center text-[#1A1614] font-extrabold text-lg">
                M
              </div>
              <span className="text-xl font-bold tracking-tight text-[#1A1614]">M.Pharm Store</span>
            </div>
            <h1 className="text-3xl font-bold text-[#1A1614] leading-tight mb-4" style={{ textWrap: 'balance' }}>
              Pharmacy operations made clear and calm.
            </h1>
            <p className="text-sm text-[#63534B] leading-relaxed mb-8">
              Manage inventory batches, point-of-sale receipts, expiry alerts, stockout predictions, pricing approvals, and daily profit in one standalone store workspace.
            </p>
          </div>
          <div className="space-y-3 text-xs text-[#63534B]">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="w-4 h-4 text-[#C4663A] shrink-0" />
              <span>Owner sees all financial reports, costs, imports, and settings.</span>
            </div>
            <div className="flex items-center gap-2.5">
              <Lock className="w-4 h-4 text-[#C4663A] shrink-0" />
              <span>Staff can sell and check stock while cost and profit stay isolated.</span>
            </div>
          </div>
        </div>

        <div className="p-8 md:p-12 flex flex-col justify-center bg-white">
          <h2 className="text-2xl font-bold text-[#1A1614] mb-2">Sign in to your store</h2>
          <p className="text-sm text-[#63534B] mb-8">
            Use your Google account. New staff members must be added by the store owner first.
          </p>

          {error && (
            <div className="mb-5 p-3.5 rounded-xl bg-[#FEECEC] text-[#B91C1C] text-xs font-medium leading-relaxed">
              {error}
            </div>
          )}

          <PrimaryButton
            type="button"
            onClick={onSignIn}
            disabled={loading}
            className="w-full py-3 text-sm"
          >
            {loading ? 'Signing in…' : 'Continue with Google'}
          </PrimaryButton>

          <p className="text-xs text-[#8A766C] mt-6 leading-relaxed">
            M.Pharm Store · Standalone workspace · Currency: Nigerian Naira (₦)
          </p>
        </div>
      </div>
    </div>
  );
}

export function AccessPendingView({
  email,
  onSignOut,
  onRetry,
}: {
  email: string;
  onSignOut: () => void;
  onRetry: () => void;
}) {
  return (
    <div className="min-h-screen bg-[#FFE5D4] flex items-center justify-center p-6">
      <div className="soft-card max-w-md w-full p-8 text-center">
        <div className="w-12 h-12 rounded-2xl bg-[#FEF6E7] text-[#B45309] flex items-center justify-center mx-auto mb-4">
          <Lock className="w-6 h-6" />
        </div>
        <h1 className="text-xl font-bold text-[#1A1614] mb-2">Access pending approval</h1>
        <p className="text-sm text-[#63534B] leading-relaxed mb-2">
          You signed in as <span className="font-semibold text-[#1A1614]">{email}</span>.
        </p>
        <p className="text-sm text-[#63534B] leading-relaxed mb-6">
          Ask the M.Pharm Store owner to add this email under Settings → Team Access, then try again.
        </p>
        <div className="flex items-center justify-center gap-3">
          <PrimaryButton type="button" onClick={onRetry}>
            Check access again
          </PrimaryButton>
          <SecondaryButton type="button" onClick={onSignOut}>
            <LogOut className="w-4 h-4" />
            Sign out
          </SecondaryButton>
        </div>
      </div>
    </div>
  );
}
