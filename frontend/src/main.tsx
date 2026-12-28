import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { testingReloadUrl } from './features/testing/search';
import { makeRouter } from './app/router';
import { makeQueryClient } from './app/session';
import './app/styles/tokens.css';
import './app/styles/app.css';
import { ToastProvider } from './shared/state/toast';

const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
const href = location.pathname + location.search + location.hash;
const initial = testingReloadUrl(href, navigation?.type);
if (initial !== href) history.replaceState(history.state, '', initial);

const queryClient = makeQueryClient(() => router, { defaultOptions: { queries: { staleTime: 15_000, retry: 1, refetchOnWindowFocus: true } } });
const router = makeRouter(queryClient);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);
