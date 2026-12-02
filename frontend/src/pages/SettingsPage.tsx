import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { KeyRound, Save, Sliders } from 'lucide-react';
import { SelectionMode } from '../../../shared/types.ts';
import { PageHeader, useToast } from '../components/UIPrimitives.tsx';
import { useAuth } from '../contexts/AuthContext.tsx';
import { ThemeMode, useTheme } from '../contexts/ThemeContext.tsx';
import { apiRequest } from '../services/api.ts';

export function SettingsPage() {
  const { user, setUser } = useAuth();
  const { setTheme } = useTheme();
  const { pushToast } = useToast();

  const [name, setName] = useState(user?.name || '');
  const [themePreference, setThemePreference] = useState<ThemeMode>(user?.themePreference || 'system');
  const [notificationsEnabled, setNotificationsEnabled] = useState(
    user?.notificationsEnabled ?? true
  );
  const [defaultAiMode, setDefaultAiMode] = useState<SelectionMode>(user?.defaultAiMode || 'auto');
  const [monthlyBudgetUsd, setMonthlyBudgetUsd] = useState<number>(user?.monthlyBudgetUsd ?? 50);
  const [systemMonthlyBudgetUsd, setSystemMonthlyBudgetUsd] = useState<number>(50);
  const [fallbackEnabled, setFallbackEnabled] = useState<boolean>(true);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [saving, setSaving] = useState(false);

  const { data: settingsData } = useQuery({
    queryKey: ['settings'],
    queryFn: () =>
      apiRequest<{
        systemConfig: { monthlyBudgetUsd: number; fallbackEnabled: boolean };
        promptRegistryCount: number;
      }>('/settings'),
  });

  useEffect(() => {
    if (settingsData?.systemConfig) {
      setSystemMonthlyBudgetUsd(settingsData.systemConfig.monthlyBudgetUsd);
      setFallbackEnabled(settingsData.systemConfig.fallbackEnabled);
    }
  }, [settingsData]);

  useEffect(() => {
    if (user) {
      setName(user.name);
      setThemePreference(user.themePreference);
      setNotificationsEnabled(user.notificationsEnabled);
      setDefaultAiMode(user.defaultAiMode);
      setMonthlyBudgetUsd(user.monthlyBudgetUsd);
    }
  }, [user]);

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiRequest<{ user: any }>('/settings', {
        method: 'PUT',
        body: JSON.stringify({
          name,
          themePreference,
          notificationsEnabled,
          defaultAiMode,
          monthlyBudgetUsd: Number(monthlyBudgetUsd),
          systemMonthlyBudgetUsd: Number(systemMonthlyBudgetUsd),
          fallbackEnabled,
        }),
      });
      setUser(res.user);
      setTheme(themePreference);
      pushToast('success', 'Settings saved');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  };

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    try {
      await apiRequest(`/users/${user.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      pushToast('success', 'Password updated');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Password update failed');
    }
  };

  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader title="Settings" />

      <form
        onSubmit={saveSettings}
        className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-6 space-y-5 shadow-xs"
      >
        <div className="flex items-center gap-2">
          <Sliders className="w-4 h-4 text-[#246BFD] dark:text-[#19D5E8]" />
          <h2 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
            Profile, Theme & AI Preferences
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-[#5A6786] dark:text-[#96A7CC] mb-1.5">
              Display Name
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] focus:outline-none focus:border-[#246BFD]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#5A6786] dark:text-[#96A7CC] mb-1.5">
              Color Theme
            </label>
            <select
              value={themePreference}
              onChange={(e) => {
                const val = e.target.value as ThemeMode;
                setThemePreference(val);
                setTheme(val);
              }}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] focus:outline-none focus:border-[#246BFD]"
            >
              <option value="light">Soft Daylight (Light)</option>
              <option value="dark">Midnight Navy (Dark)</option>
              <option value="system">System Default</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#5A6786] dark:text-[#96A7CC] mb-1.5">
              Default AI Routing Mode
            </label>
            <select
              value={defaultAiMode}
              onChange={(e) => setDefaultAiMode(e.target.value as SelectionMode)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] focus:outline-none focus:border-[#246BFD]"
            >
              <option value="auto">Automatic Routing (LOW Groq / HIGH Gemini)</option>
              <option value="manual">Manual Primary Selection (Groq or Gemini)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#5A6786] dark:text-[#96A7CC] mb-1.5">
              Monthly AI Budget Limit (USD)
            </label>
            <input
              type="number"
              step="1"
              min="0"
              value={monthlyBudgetUsd}
              onChange={(e) => setMonthlyBudgetUsd(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] font-mono tabular-nums focus:outline-none focus:border-[#246BFD]"
            />
          </div>
        </div>

        <label className="flex items-center gap-2.5 text-sm text-[#0B1230] dark:text-[#F1F5FD] cursor-pointer">
          <input
            type="checkbox"
            checked={notificationsEnabled}
            onChange={(e) => setNotificationsEnabled(e.target.checked)}
            className="accent-[#246BFD]"
          />
          <span>Enable analysis completion and review escalation notifications</span>
        </label>

        <div className="pt-4 border-t border-[#E2E8F4] dark:border-[#1E2A4A] space-y-4">
          <h3 className="text-xs font-semibold text-[#7957FF] dark:text-[#A78BFA]">
            AI Gateway &amp; Mutual Failover Controls
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
            <div>
              <label className="block text-xs font-medium text-[#5A6786] dark:text-[#96A7CC] mb-1.5">
                Workspace Monthly AI Budget Cap (USD)
              </label>
              <input
                type="number"
                step="1"
                min="0"
                value={systemMonthlyBudgetUsd}
                onChange={(e) => setSystemMonthlyBudgetUsd(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] font-mono tabular-nums focus:outline-none focus:border-[#246BFD]"
              />
            </div>
            <label className="flex items-center gap-2.5 text-sm text-[#0B1230] dark:text-[#F1F5FD] pt-4 cursor-pointer">
              <input
                type="checkbox"
                checked={fallbackEnabled}
                onChange={(e) => setFallbackEnabled(e.target.checked)}
                className="accent-[#246BFD]"
              />
              <span>Enable automatic mutual primary failover (Groq ↔ Gemini; OpenRouter remains verification-only)</span>
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#E2E8F4] dark:border-[#1E2A4A]">
          <span className="text-xs font-mono text-[#5A6786] dark:text-[#96A7CC]">
            Prompt Templates: {settingsData?.promptRegistryCount ?? 12}
          </span>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg bg-gradient-to-r from-[#246BFD] to-[#19D5E8] hover:brightness-105 disabled:opacity-50 text-white whitespace-nowrap transition-all shadow-xs"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'Saving...' : 'Save Preferences'}</span>
          </button>
        </div>
      </form>

      {/* Password Management */}
      <form
        onSubmit={changePassword}
        className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] p-6 space-y-4 shadow-xs"
      >
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-[#7957FF] dark:text-[#A78BFA]" />
          <h2 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
            Security & Password Management
          </h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-[#5A6786] dark:text-[#96A7CC] mb-1.5">
              Current Password
            </label>
            <input
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] focus:outline-none focus:border-[#246BFD]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#5A6786] dark:text-[#96A7CC] mb-1.5">
              New Password (min 8 characters)
            </label>
            <input
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] focus:outline-none focus:border-[#246BFD]"
            />
          </div>
        </div>
        <button
          type="submit"
          className="px-4 py-2 text-sm font-semibold rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] hover:bg-[#EDF1FA] dark:hover:bg-[#15204B] whitespace-nowrap transition-colors"
        >
          Update Password
        </button>
      </form>
    </div>
  );
}
