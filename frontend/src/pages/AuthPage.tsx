import React, { useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Lock, Mail, User } from 'lucide-react';
import { BrandLogo } from '../components/branding/BrandLogo.tsx';
import { useToast } from '../components/UIPrimitives.tsx';
import { useAuth } from '../contexts/AuthContext.tsx';
import { apiRequest } from '../services/api.ts';

type AuthMode = 'login' | 'register' | 'forgot';

export function AuthPage() {
  const { login, register } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const reduced = useReducedMotion();

  const [mode, setMode] = useState<AuthMode>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [forgotNotice, setForgotNotice] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setForgotNotice(null);
    setSubmitting(true);

    try {
      if (mode === 'login') {
        await login(email, password);
        pushToast('success', 'Signed in to ContractGuardAI');
        navigate('/dashboard');
      } else if (mode === 'register') {
        if (password.length < 8) {
          throw new Error('Password must be at least 8 characters.');
        }
        await register(name, email, password);
        pushToast('success', 'Account created successfully');
        navigate('/dashboard');
      } else if (mode === 'forgot') {
        const res = await apiRequest<{ message: string }>('/auth/forgot-password', {
          method: 'POST',
          body: JSON.stringify({ email }),
        });
        setForgotNotice(res.message);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen relative overflow-hidden bg-[#F5F7FC] dark:bg-[#070B1E] flex flex-col justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-80 bg-gradient-to-b from-[#246BFD]/10 via-[#19D5E8]/6 to-transparent dark:from-[#246BFD]/20 dark:via-[#7957FF]/10"
      />

      <motion.div
        initial={reduced ? false : { opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: reduced ? 0 : 0.25 }}
        className="relative sm:mx-auto sm:w-full sm:max-w-md"
      >
        <BrandLogo mode="stacked" size="xl" showTagline />
      </motion.div>

      <motion.div
        initial={reduced ? false : { opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: reduced ? 0 : 0.28, delay: reduced ? 0 : 0.05 }}
        className="relative mt-8 sm:mx-auto sm:w-full sm:max-w-md"
      >
        <div className="bg-white dark:bg-[#0F1738] border border-[#E2E8F4] dark:border-[#1E2A4A] rounded-2xl p-6 sm:p-8 shadow-lg">
          <div className="flex items-center gap-1 p-1 bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A] rounded-lg mb-6">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setErrorMsg(null);
              }}
              className={`flex-1 py-1.5 px-2.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === 'login'
                  ? 'bg-white dark:bg-[#0F1738] text-[#246BFD] dark:text-[#19D5E8] shadow-xs font-semibold'
                  : 'text-[#5A6786] dark:text-[#96A7CC]'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setErrorMsg(null);
              }}
              className={`flex-1 py-1.5 px-2.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === 'register'
                  ? 'bg-white dark:bg-[#0F1738] text-[#246BFD] dark:text-[#19D5E8] shadow-xs font-semibold'
                  : 'text-[#5A6786] dark:text-[#96A7CC]'
              }`}
            >
              Register
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <div>
                <label className="block text-xs font-medium text-[#0B1230] dark:text-[#F1F5FD] mb-1.5">
                  Full Name
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-[#5A6786] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Jordan Vance"
                    className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] focus:outline-none focus:ring-2 focus:ring-[#246BFD] dark:focus:ring-[#19D5E8]"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-[#0B1230] dark:text-[#F1F5FD] mb-1.5">
                Email
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-[#5A6786] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@company.com"
                  className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] focus:outline-none focus:ring-2 focus:ring-[#246BFD] dark:focus:ring-[#19D5E8]"
                />
              </div>
            </div>

            {mode !== 'forgot' && (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-medium text-[#0B1230] dark:text-[#F1F5FD]">
                    Password
                  </label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => {
                        setMode('forgot');
                        setErrorMsg(null);
                      }}
                      className="text-xs text-[#246BFD] dark:text-[#19D5E8] hover:underline"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#5A6786] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'login' ? 'Enter password' : 'Minimum 8 characters'}
                    className="w-full pl-9 pr-10 py-2 text-sm rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] focus:outline-none focus:ring-2 focus:ring-[#246BFD] dark:focus:ring-[#19D5E8]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#5A6786] hover:text-[#0B1230] dark:hover:text-white"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            {errorMsg && (
              <div className="p-3 rounded-lg border border-[#E5484D]/40 bg-[#E5484D]/10 text-xs text-[#E5484D] dark:text-[#F87171]">
                {errorMsg}
              </div>
            )}

            {forgotNotice && (
              <div className="p-3 rounded-lg border border-[#13C7A5]/40 bg-[#13C7A5]/10 text-xs text-[#0E9F83] dark:text-[#2DD4BF]">
                {forgotNotice}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 text-sm font-semibold rounded-lg bg-gradient-to-r from-[#246BFD] to-[#19D5E8] hover:brightness-105 disabled:opacity-60 text-white shadow-xs transition-all"
            >
              {submitting
                ? 'Please wait...'
                : mode === 'register'
                  ? 'Create Account'
                  : mode === 'forgot'
                    ? 'Submit Reset Inquiry'
                    : 'Sign In'}
            </button>

            {mode === 'forgot' && (
              <button
                type="button"
                onClick={() => setMode('login')}
                className="w-full text-center text-xs text-[#5A6786] hover:text-[#0B1230] dark:hover:text-white mt-2"
              >
                Back to Sign In
              </button>
            )}
          </form>
        </div>
      </motion.div>
    </div>
  );
}
