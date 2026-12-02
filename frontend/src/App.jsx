import { lazy, Suspense } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import Layout from './components/Layout';
import Login from './pages/Login';
import Register from './pages/Register';
import Dashboard from './pages/Dashboard';
import PromptStudio from './pages/PromptStudio';
import Blueprints from './pages/Blueprints';
import AgentLibrary from './pages/AgentLibrary';
import Connections from './pages/Connections';
import AuditLog from './pages/AuditLog';

// F14: lazy-load the heavy routes so Monaco (BlueprintReview) and
// React Flow (ExecutionGraph, used by BlueprintReview/AgentDetail)
// plus the Chat panels stay out of the entry chunk.
const BlueprintReview = lazy(() => import('./pages/BlueprintReview'));
const AgentDetail = lazy(() => import('./pages/AgentDetail'));
const Chat = lazy(() => import('./pages/Chat'));

function ProtectedRoute({ children }) {
  const { token } = useAuth();
  return token ? children : <Navigate to="/login" replace />;
}

function LazyFallback() {
  return (
    <div className="nx-page">
      <p className="text-sm text-ink-muted">Loading…</p>
    </div>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route element={<ProtectedRoute><Layout /></ProtectedRoute>}>
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/studio" element={<PromptStudio />} />
        <Route path="/blueprints" element={<Blueprints />} />
        <Route
          path="/blueprints/:id"
          element={
            <Suspense fallback={<LazyFallback />}>
              <BlueprintReview />
            </Suspense>
          }
        />
        <Route path="/library" element={<AgentLibrary />} />
        <Route
          path="/library/:id"
          element={
            <Suspense fallback={<LazyFallback />}>
              <AgentDetail />
            </Suspense>
          }
        />
        <Route path="/connections" element={<Connections />} />
        <Route path="/audit-log" element={<AuditLog />} />
        <Route
          path="/chat/:agentId"
          element={
            <Suspense fallback={<LazyFallback />}>
              <Chat />
            </Suspense>
          }
        />
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
