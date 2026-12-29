import { useEffect } from 'react';
import { Toaster } from 'sonner';
import { SafetyBanner } from './components/layout/SafetyBanner';
import { Sidebar } from './components/layout/Sidebar';
import { TopBar } from './components/layout/TopBar';
import { useAppStore } from './store/useAppStore';
import { CaptionTesterView } from './views/CaptionTesterView';
import { DropCockpitView } from './views/DropCockpitView';
import { SettingsAlertsView } from './views/SettingsAlertsView';
import { ShopsRulesView } from './views/ShopsRulesView';

export function App() {
  const activeView = useAppStore((s) => s.activeView);
  const theme = useAppStore((s) => s.theme);
  const bootstrap = useAppStore((s) => s.bootstrap);
  const connectRealtime = useAppStore((s) => s.connectRealtime);

  useEffect(() => {
    void bootstrap();
    const disconnect = connectRealtime();
    return () => disconnect();
  }, [bootstrap, connectRealtime]);

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Fixed 240px Porcelain Studio Navigation Sidebar */}
      <Sidebar />

      {/* Main Studio Workspace */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <TopBar />
        <SafetyBanner />

        <main className="min-h-0 flex-1 overflow-hidden">
          {activeView === 'cockpit' ? <DropCockpitView /> : null}
          {activeView === 'shops' ? <ShopsRulesView /> : null}
          {activeView === 'tester' ? <CaptionTesterView /> : null}
          {activeView === 'settings' ? <SettingsAlertsView /> : null}
        </main>
      </div>

      <Toaster
        theme={theme}
        position="bottom-right"
        visibleToasts={2}
        richColors
        closeButton
        toastOptions={{
          style: {
            fontFamily: 'var(--font-sans)',
            borderRadius: '8px',
          },
        }}
      />
    </div>
  );
}

export default App;
