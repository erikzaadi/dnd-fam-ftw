import { lazy, Suspense, useEffect } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { Home } from './pages/Home';
import { SessionPage } from './pages/Session';
import { CharacterAssembly } from './pages/CharacterAssembly';
import { peekPostLoginPath, rememberPostLoginPath } from './lib/postLoginRedirect';
import { GetMeRollin } from './pages/GetMeRollin';
import { Login } from './pages/Login';
import { NamespacePicker } from './pages/NamespacePicker';
import { RequestInvite } from './pages/RequestInvite';
import { VerifyEmail } from './pages/VerifyEmail';
import { AuthProvider, useAuth, wasTvDevice } from './contexts/AuthContext';
import { SoundChip } from './components/SoundChip';

// Lazy: rarely opened pages (and the QR encoder) stay out of the main bundle.
const CarMode = lazy(() => import('./pages/CarMode').then(m => ({ default: m.CarMode })));
const TerminalMode = lazy(() => import('./pages/TerminalMode').then(m => ({ default: m.TerminalMode })));
const CreateSession = lazy(() => import('./pages/CreateSession').then(m => ({ default: m.CreateSession })));
const EditCampaign = lazy(() => import('./pages/EditCampaign').then(m => ({ default: m.EditCampaign })));
const Templates = lazy(() => import('./pages/Templates').then(m => ({ default: m.Templates })));
const EditTemplate = lazy(() => import('./pages/EditTemplate').then(m => ({ default: m.EditTemplate })));
const SessionRecap = lazy(() => import('./pages/SessionRecap').then(m => ({ default: m.SessionRecap })));
const Settings = lazy(() => import('./pages/Settings').then(m => ({ default: m.Settings })));
const AccessTokens = lazy(() => import('./pages/AccessTokens').then(m => ({ default: m.AccessTokens })));
const OAuthConsent = lazy(() => import('./pages/OAuthConsent').then(m => ({ default: m.OAuthConsent })));
const HowToPlay = lazy(() => import('./pages/HowToPlay').then(m => ({ default: m.HowToPlay })));
const AcceptInvite = lazy(() => import('./pages/AcceptInvite').then(m => ({ default: m.AcceptInvite })));
const LinkTv = lazy(() => import('./pages/LinkTv').then(m => ({ default: m.LinkTv })));
const NotFound = lazy(() => import('./pages/NotFound').then(m => ({ default: m.NotFound })));
const TvSignIn = lazy(() => import('./pages/TvSignIn').then(m => ({ default: m.TvSignIn })));
const SharedStory = lazy(() => import('./pages/SharedStory').then(m => ({ default: m.SharedStory })));
const SharedHero = lazy(() => import('./pages/SharedHero').then(m => ({ default: m.SharedHero })));

function PageLoading() {
  return (
    <div className="h-screen bg-slate-950 flex items-center justify-center">
      <div className="text-amber-400 text-2xl font-display font-black italic animate-pulse">🐉</div>
    </div>
  );
}

function AuthUnavailable({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="h-screen bg-slate-950 text-white flex items-center justify-center px-4">
      <div className="bg-slate-900/80 border-2 border-slate-800 rounded-[32px] p-8 max-w-sm w-full space-y-4 text-center">
        <h2 className="text-2xl font-display font-black text-amber-400 italic tracking-tighter">The realm gate is stuck</h2>
        <p className="text-slate-400 text-sm">We couldn't reach the realm's gatekeeper. Check your connection and try again.</p>
        <button
          onClick={onRetry}
          className="w-full py-3 bg-amber-500 hover:bg-amber-400 rounded-[20px] font-black uppercase italic tracking-tighter text-slate-950 transition-colors cursor-pointer"
        >
          Try again
        </button>
      </div>
    </div>
  );
}

function AuthGuard({ children }: { children: React.ReactNode }) {
  const { enabled, user, loading, unavailable, namespaceLost, refetch } = useAuth();
  const location = useLocation();
  const currentPath = `${location.pathname}${location.search}`;

  if (loading) {
    return <PageLoading />;
  }

  if (unavailable) {
    return <AuthUnavailable onRetry={() => void refetch()} />;
  }

  // A TV that was signed out (or lost its realm) pairs again; it cannot pick realms.
  if (enabled && !user && wasTvDevice()) {
    return <Navigate to="/tv" replace />;
  }

  if (enabled && !user && namespaceLost) {
    return <Navigate to="/namespace-picker" replace />;
  }

  if (enabled && !user) {
    // An assistant's sign-in (consent page) resumes after login.
    rememberPostLoginPath(currentPath);
    return <Navigate to="/login" replace />;
  }

  // The consent page clears this once it loads.
  const resume = peekPostLoginPath();
  if (resume && resume !== currentPath) {
    return <Navigate to={resume} replace />;
  }

  return <>{children}</>;
}

function AppRoutes() {
  return (
    <AuthGuard>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/access-tokens" element={<AccessTokens />} />
        <Route path="/oauth/consent" element={<OAuthConsent />} />
        <Route path="/get-me-rollin" element={<GetMeRollin />} />
        <Route path="/create-session" element={<CreateSession />} />
        <Route path="/session/:id" element={<SessionPage />} />
        <Route path="/session/:id/car" element={<CarMode />} />
        <Route path="/session/:id/terminal" element={<TerminalMode />} />
        <Route path="/session/:id/recap" element={<SessionRecap />} />
        <Route path="/session/:id/assembly" element={<CharacterAssembly />} />
        <Route path="/session/:id/edit-campaign" element={<EditCampaign />} />
        <Route path="/templates" element={<Templates />} />
        <Route path="/templates/:id/edit" element={<EditTemplate />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </AuthGuard>
  );
}

import { useAudioSettings } from './audio/useAudioSettings';
import { audioManager } from './audio/audioManager';

function App() {
  const { settings } = useAudioSettings();
  const location = useLocation();

  useEffect(() => {
    audioManager.updateSettings(settings);
  }, [settings]);

  useEffect(() => {
    const isMusicRoute =
      location.pathname === '/' ||
      location.pathname === '/create-session' ||
      location.pathname.includes('/session/');

    if (!isMusicRoute) {
      audioManager.stopMusic();
    }
  }, [location.pathname]);

  // A device that opted in resumes sound on the first tap; others wait for the sound chip.
  useEffect(() => {
    if (settings.enabled) {
      audioManager.unlockOnFirstGesture();
    }
  }, [settings.enabled]);

  return (
    <AuthProvider>
      <SoundChip />
      <Suspense fallback={<PageLoading />}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/verify-email" element={<VerifyEmail />} />
          <Route path="/namespace-picker" element={<NamespacePicker />} />
          <Route path="/request-invite" element={<RequestInvite />} />
          <Route path="/accept-invite" element={<AcceptInvite />} />
          <Route path="/link" element={<LinkTv />} />
          <Route path="/tv" element={<TvSignIn />} />
          {/* Public: the guide explains the game before anyone signs in. */}
          <Route path="/how-to-play" element={<HowToPlay />} />
          {/* Public: a shared adventure (#214) or hero (#243) is read signed out, by link. */}
          <Route path="/story/:token" element={<SharedStory />} />
          <Route path="/hero/:token" element={<SharedHero />} />
          <Route path="/*" element={<AppRoutes />} />
        </Routes>
      </Suspense>
    </AuthProvider>
  );
}

export default App;
