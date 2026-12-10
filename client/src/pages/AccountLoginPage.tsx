import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Lock, Printer, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle, Input } from '@/components/ui/Primitives';
import { useAuth } from '@/hooks/useAuth';
import { ThemeToggle } from '@/hooks/useTheme';
import { useToast } from '@/hooks/useToast';

export function AccountLoginPage() {
  const { user, signIn, register, signOut } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { toast } = useToast();

  const redirectTo = searchParams.get('redirect') || '/pricing';
  const [mode, setMode] = useState<'signin' | 'signup'>(
    searchParams.get('mode') === 'signup' ? 'signup' : 'signin'
  );
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [whatsappOptIn, setWhatsappOptIn] = useState(false);
  const [formError, setFormError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setLoading(true);
    try {
      if (mode === 'signup') {
        await register(
          name,
          email,
          password,
          whatsappNumber.trim() || undefined,
          whatsappOptIn
        );
        toast({ title: 'Account created', description: 'You are now signed in.', tone: 'success' });
      } else {
        await signIn(email, password);
        toast({ title: 'Signed in', tone: 'success' });
      }
      navigate(redirectTo);
    } catch (err) {
      const msg = (err as Error).message || 'Authentication failed';
      setFormError(msg);
      toast({ title: 'Authentication failed', description: msg, tone: 'error' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-[var(--color-bg)] p-4 text-[var(--color-text-primary)]">
      <div className="absolute left-4 top-4">
        <Link to="/pricing">
          <Button variant="ghost" size="sm">
            <ArrowLeft className="h-4 w-4" /> Back to Pricing
          </Button>
        </Link>
      </div>
      <div className="absolute right-4 top-4">
        <ThemeToggle />
      </div>

      <Card className="w-full max-w-md overflow-hidden">
        <div className="h-1.5 w-full bg-gradient-to-r from-[#2563EB] to-[#0EA5E9]" />
        <CardHeader className="space-y-2 pb-4 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-[12px] bg-[var(--color-primary)] text-white shadow-sm">
            <Printer className="h-6 w-6" />
          </div>
          <CardTitle className="text-2xl font-semibold">
            {mode === 'signup' ? 'Create Express Print Account' : 'Sign In to Express Print'}
          </CardTitle>
          <p className="text-sm text-[var(--color-text-secondary)]">
            Manage your subscription plans, receipts, and Pro Studio features
          </p>
        </CardHeader>

        <CardContent className="space-y-4">
          {user && (
            <div className="space-y-2 rounded-[12px] border border-[var(--color-border)] bg-[var(--color-primary-soft)] p-3.5 text-xs">
              <p className="font-semibold">
                Signed in as {user.name} ({user.email})
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => navigate(redirectTo)}>
                  Continue
                </Button>
                <Button size="sm" variant="secondary" onClick={() => void signOut()}>
                  Log Out
                </Button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 rounded-[10px] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => {
                setMode('signin');
                setFormError('');
              }}
              className={`rounded-[8px] py-2 transition ${
                mode === 'signin'
                  ? 'bg-[var(--color-surface)] text-[var(--color-primary)] shadow-sm'
                  : 'text-[var(--color-text-secondary)]'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setFormError('');
              }}
              className={`rounded-[8px] py-2 transition ${
                mode === 'signup'
                  ? 'bg-[var(--color-surface)] text-[var(--color-primary)] shadow-sm'
                  : 'text-[var(--color-text-secondary)]'
              }`}
            >
              Create Account
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'signup' && (
              <div>
                <label className="mb-1.5 block text-xs font-semibold">Full Name</label>
                <Input
                  type="text"
                  required
                  minLength={2}
                  placeholder="e.g. Rahul Sharma"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
            )}
            <div>
              <label className="mb-1.5 block text-xs font-semibold">Email Address</label>
              <Input
                type="email"
                required
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold">Password</label>
              <Input
                type="password"
                required
                minLength={8}
                placeholder={mode === 'signup' ? 'Minimum 8 characters' : 'Enter password'}
                value={password}
                error={formError || undefined}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>

            {mode === 'signup' && (
              <div className="space-y-2 rounded-[10px] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-3">
                <label className="block text-xs font-semibold">
                  WhatsApp Number (Optional — for 30-day reprint alerts)
                </label>
                <Input
                  type="tel"
                  placeholder="e.g. +919876543210"
                  value={whatsappNumber}
                  onChange={(e) => setWhatsappNumber(e.target.value)}
                />
                <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--color-text-secondary)]">
                  <input
                    type="checkbox"
                    checked={whatsappOptIn}
                    onChange={(e) => setWhatsappOptIn(e.target.checked)}
                    className="h-4 w-4 rounded accent-[var(--color-primary)]"
                  />
                  <span>Save WhatsApp number for manual 30-day reprint updates</span>
                </label>
              </div>
            )}

            <Button type="submit" className="w-full" size="lg" disabled={loading}>
              {mode === 'signup' ? <UserPlus className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
              {loading ? 'Please wait...' : mode === 'signup' ? 'Create Account & Continue' : 'Sign In'}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
