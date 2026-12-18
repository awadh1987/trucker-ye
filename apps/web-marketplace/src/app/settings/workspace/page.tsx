'use client';

import React from 'react';
import { AppShell } from '../../../components/AppShell';
import { WorkspaceWebhooksDomainsPanel } from '../../../components/WorkspaceWebhooksDomainsPanel';
import { useTrucker } from '../../../context/TruckerContext';

export default function WorkspaceSettingsPage() {
  const { locale, setLocale, currency, setCurrency, fxRates, theme, setTheme, user, t } = useTrucker();
  return (
    <AppShell
      locale={locale}
      setLocale={setLocale}
      currency={currency}
      setCurrency={setCurrency}
      fxRates={fxRates}
      theme={theme}
      setTheme={setTheme}
      user={user}
      t={t}
    >
      <WorkspaceWebhooksDomainsPanel />
    </AppShell>
  );
}
