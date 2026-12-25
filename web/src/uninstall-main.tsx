import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { LifecycleShell } from './components/LifecycleShell';
import { LifecyclePage } from './pages/LifecyclePage';
import { startBetterQuestTelemetry } from './lib/atomize0-init';
import './styles.css';

startBetterQuestTelemetry();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LifecycleShell>
      <LifecyclePage kind="uninstall" />
    </LifecycleShell>
  </StrictMode>,
);
