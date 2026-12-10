import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Lock, LogOut, Printer } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle, Input } from '@/components/ui/Primitives';
import { useAuth } from '@/hooks/useAuth';
import { ThemeToggle } from '@/hooks/useTheme';
import { useToast } from '@/hooks/useToast';

export function AdminLogin() {
  const { user, signIn, signOut } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [formError, setFormError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setLoading(true);
    try {
      await signIn(email, password);
      toast({ title: 'Welcome back', tone: 'success' });
      navigate('/admin');
    } catch (err) {
      const msg = (err as Error).message;
      setFormError(msg);
      toast({
        title: 'Sign in failed',
        description: msg,
        tone: 'error',
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-[var(--color-bg)] p-4 text-[var(--color-text-primary)]">
      <div className="absolute right-4 top-4">
        <ThemeToggle />
      </div>

      <Card className="w-full max-w-md overflow-hidden">
        <div className="h-1.5 w-full bg-gradient-to-r from-[#2563EB] to-[#0EA5E9]" />
        <CardHeader className="space-y-2 pb-4 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-[12px] bg-[var(--color-primary)] text-white shadow-sm">
            <Printer className="h-6 w-6" />
          </div>
          <CardTitle className="text-2xl font-semibold">Express Print Sign In</CardTitle>
          <p className="text-sm text-[var(--color-text-secondary)]">
            Authorized shop admins & staff only
          </p>
        </CardHeader>
        <CardContent>
          {user && ['super_admin', 'admin', 'staff'].includes(user.role) && (
            <div className="mb-5 space-y-3 rounded-[12px] border border-[var(--color-border)] bg-[var(--color-primary-soft)] p-3.5 text-xs">
              <p className="font-semibold text-[var(--color-text-primary)]">
                Signed in as {user.name} ({user.email})
              </p>
              <div className="flex flex-wrap gap-2">
                <Link to="/admin" className="flex-1">
                  <Button type="button" size="sm" className="w-full">
                    Open Admin Panel <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                </Link>
                <Button type="button" variant="secondary" size="sm" onClick={() => void signOut()}>
                  <LogOut className="h-3.5 w-3.5" /> Log Out
                </Button>
              </div>
            </div>
          )}
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[var(--color-text-primary)]">
                Email Address
              </label>
              <Input
                type="email"
                required
                placeholder="superadmin@yourdomain.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[var(--color-text-primary)]">
                Password
              </label>
              <Input
                type="password"
                required
                placeholder="Enter your password"
                value={password}
                error={formError || undefined}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <Button type="submit" className="w-full" size="lg" disabled={loading}>
              <Lock className="h-4 w-4" />
              {loading ? 'Signing In...' : 'Sign In to Admin Panel'}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
